import {useEffect,useState} from 'react'
import type {BenchmarkCore,BenchmarkRow,CacheConfig,RiscDesign} from '../types/netlist'
import {profiles,defaultMemory} from '../engine/performance'
import {replacementExample} from '../engine/cache'
import {branchExample} from '../engine/branchExample'
import ComparisonWorker from './compareRisc.worker?worker&inline'
import {useLang} from './lang'
import './performance.css'

const parts=['instructions','registers','memory','branches','micro','other'] as const
const colors=['#4f93cf','#edae4d','#ac86e0','#ee796e','#62d5c2','#8999ab']
const signed=(n:number)=>n>0?'+'+n:String(n)

export default function PerformanceLab({design,close}:{design:RiscDesign;close():void}){
  const {t}=useLang()
  const [sample,choose]=useState(0)
  const model=[design,branchExample,replacementExample][sample]
  const [memory,configure]=useState<CacheConfig>(defaultMemory)
  const [rows,setRows]=useState<BenchmarkRow[]>([])
  const [error,warn]=useState('')
  const [base,setBase]=useState<BenchmarkCore>('plain')
  const [selected,select]=useState<BenchmarkCore>('forward')
  const names:Record<BenchmarkCore,string>={
    single:t('Один такт','Single cycle'),serial:t('Два такта','Two cycles'),pipeline:t('Две стадии','Two stages'),
    plain:t('5 · без пересылки','5 · no forwarding'),forward:t('5 · пересылка','5 · forwarding'),
    predict:t('5 · прогноз','5 · prediction'),direct:t('5 · прямой кеш','5 · direct cache'),
    LRU:'5 · LRU',FIFO:'5 · FIFO',Random:'5 · Random'
  }
  const labels=[t('Команды','Instructions'),t('Регистры','Registers'),t('Память','Memory'),t('Переходы','Branches'),t('Микрошаги','Microsteps'),t('Прочее','Other')]
  const status={ok:'✓',limit:t('Лимит','Limit'),fault:t('Сбой','Fault'),unexpected:t('Цель OUT','OUT target'),mismatch:t('Расхождение','Mismatch'),unverified:t('Нет эталона','No reference')}
  const examples=[t('Моя программа','My program'),t('Цикл · 1…8','Loop · 1…8'),t('Конфликт кеша','Cache conflict')]
  useEffect(()=>{
    const worker=new ComparisonWorker()
    setRows([]);warn('')
    worker.onmessage=({data}:MessageEvent<BenchmarkRow|string>)=>{
      if(typeof data==='string'){warn(data);worker.terminate();return}
      setRows(prev=>[...prev,data])
      if(data.core===profiles.at(-1)) worker.terminate()
    }
    worker.onerror=()=>{warn(t('Ошибка симуляции','Simulation failed'));worker.terminate()}
    worker.postMessage({benchmark:model,memory})
    return ()=>{worker.onmessage=null;worker.onerror=null;worker.terminate()}
  },[model,memory])
  const a=rows.find(r=>r.core===base),b=rows.find(r=>r.core===selected)
  const max=Math.max(1,...rows.map(r=>r.cycles))
  const valid=a?.status==='ok'&&b?.status==='ok'
  const delta=valid?b.cycles-a.cycles:0
  return <>
    <header>
      <button data-testid="perf-back" onClick={close}>← {t('К ядру','Back')}</button>
      <h2>{t('Производительность','Performance')}</h2>
      <span className="spring"/>
      <select aria-label={t('Программа','Program')} data-testid="perf-workload" value={sample} onChange={e=>{
        const i=+e.target.value
        choose(i);setBase(i===1?'forward':i===2?'FIFO':'plain');select(i===1?'predict':i===2?'LRU':'forward')
      }}>{examples.map((title,i)=><option key={i} value={i}>{title}</option>)}</select>
      <span role="status" data-testid="perf-progress">{rows.length} / {profiles.length}</span>
    </header>
    <div className="perf">
      <div className="perf-controls">
        <label>{t('База','Baseline')} <select data-testid="perf-base" value={base} onChange={e=>setBase(e.target.value as BenchmarkCore)}>
          {profiles.map(id=><option key={id} value={id}>{names[id]}</option>)}
        </select></label>
        <span>{t('Кеш · строки L1 / L2','Cache · L1 / L2 lines')}</span>
        <select aria-label="L1 / L2" data-testid="perf-lines" value={memory.lines} onChange={e=>configure({...memory,lines:+e.target.value})}>
          {[2,4,8].map(n=><option key={n} value={n}>{n} / {n*4}</option>)}
        </select>
        <label>{t('Такты RAM','RAM cycles')} <select value={memory.ram} onChange={e=>configure({...memory,ram:+e.target.value})}>
          {[6,8,12,16,32,64].map(n=><option key={n}>{n}</option>)}
        </select></label>
      </div>
      {error&&<p role="alert">{error}</p>}
      <div className="perf-summary" data-testid="perf-summary">
        <b>{names[base]} → {names[selected]}</b>
        {valid?<><strong>{a.cycles} → {b.cycles} {t('такт.','cycles')} ({signed(delta)})</strong>
          <span>{parts.map((key,i)=>a.costs[key]!==b.costs[key]&&<span key={key}>{labels[i]} {signed(b.costs[key]-a.costs[key])}　</span>)}
          {parts.every(key=>a.costs[key]===b.costs[key])&&t('Одинаковые затраты','Same cost breakdown')}</span></>:
          <span>{a&&b?t('Сравнение требует двух проверенных результатов.','Two verified results are required.'):t('Симуляция…','Simulating…')}</span>}
      </div>
      <div className="perf-key">{labels.map((label,i)=><span key={label}><i style={{background:colors[i]}}/>{label}</span>)}</div>
      <div className="perf-scroll">
        <table>
          <thead><tr>{[t('Ядро','Core'),t('Такты','Cycles'),t('Распределение тактов','Cycle breakdown'),t('Команды','Retired'),'CPI','IPC','OUT',t('Проверка','Check')].map(title=><th key={title}>{title}</th>)}</tr></thead>
          <tbody>{rows.map(r=><tr key={r.core} data-active={selected===r.core} onClick={()=>select(r.core)}>
            <td><button data-testid={'perf-'+r.core} aria-pressed={selected===r.core}>{names[r.core]}{base===r.core?' ●':''}</button></td>
            <td>{r.cycles}</td>
            <td><div className="perf-bar">{parts.map((key,i)=><i key={key} title={labels[i]+' · '+r.costs[key]} style={{background:colors[i],width:100*r.costs[key]/max+'%'}}/>)}</div></td>
            <td>{r.retired}</td><td>{r.cpi?.toFixed(2)??'—'}</td><td>{r.ipc?.toFixed(2)??'—'}</td>
            <td>{r.out}</td><td data-ok={r.status==='ok'}>{status[r.status]}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {b&&<div className="perf-key"><b>{names[selected]}</b>{parts.map((key,i)=><span key={key}>{labels[i]} · {b.costs[key]}</span>)}</div>}
      <small>{t('Выберите строку для сравнения с базой ●. CPI — тактов на команду, IPC — команд за такт. HALT не учитывается. Для оценки времени нужна частота каждого ядра.','Select a row to compare with the baseline ●. CPI is cycles per instruction, IPC is instructions per cycle. HALT is excluded. Elapsed time depends on each clock rate.')}</small>
      <details><summary>{t('Что именно сравнивается?','What is being compared?')}</summary>
        <p>{t('Первые три строки — простые ядра. Затем идут пять стадий без пересылки, с пересылкой и с добавлением двухбитного прогноза. У всех этих вариантов память за один такт. Последние четыре добавляют кеши с задержками L1 в 1 такт и L2 в 3 такта. LRU, FIFO и Random используют два канала.','The first three are simple cores. Five-stage rows add forwarding and then two-bit prediction. These use single-cycle memory. The final four add L1 and L2 with one and three cycles of latency. LRU, FIFO and Random use two ways.')}</p>
        <p>{t('Проверяются число команд, регистры, RAM и OUT относительно первого ядра. Прочее включает выборку, заполнение и завершение конвейера. Лимиты трассы — 256 и 1500 тактов.','Retired count, registers, RAM and OUT are checked against the first core. Other includes fetch, fill and drain. Trace limits are 256 and 1500 cycles.')}</p>
        <pre>{model.program}</pre>
      </details>
    </div>
  </>
}
