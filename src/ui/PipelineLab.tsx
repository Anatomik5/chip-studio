import {useEffect,useMemo,useState} from 'react'
import {cacheExample,policies,replacementExample} from '../engine/cache'
import {buildRisc} from '../engine/riscDesign'
import {branchExample} from '../engine/branchExample'
import BranchPanel from './BranchPanel'
import ComparisonWorker from './compareRisc.worker?worker&inline'
import type {fiveStage} from '../engine/fiveStage'
import type {CacheConfig,PipelineCycle,RiscDesign} from '../types/netlist'
import {useLang} from './lang'
import './pipelineLab.css'

type Run=ReturnType<typeof fiveStage>
const names=['IF','ID','EX','MEM','WB']
const waits=(c:PipelineCycle)=>c.stall.length>0
const startAccess=(c:PipelineCycle)=>c.access?.elapsed===1
const eviction=(c:PipelineCycle)=>startAccess(c)&&!!c.access?.sets?.some(s=>s.evicted!==undefined)
const firstEvent=(r:Run,config?:CacheConfig,branches=false)=>{
  if(branches) return Math.max(0,r.cycles.findIndex(c=>c.branch))
  const index=config?.ways===2?r.cycles.findIndex(eviction):-1
  return index>=0?index:Math.max(0,r.cycles.findIndex(config?startAccess:waits))
}
const defaults={lines:4,l1:1,l2:3,ram:8}

export default function PipelineLab({design,hex,rows,close,open}:{
  design:RiscDesign;hex:string;rows:{text:string}[];close():void;open(source:string,tests:string):void
}){
  const {t}=useLang()
  const [results,set]=useState<Run[][]|string>()
  const [policy,selectPolicy]=useState(0)
  const [mode,pick]=useState(0)
  const [cursor,seek]=useState(0)
  const [config,configure]=useState<CacheConfig>()
  const [branches,showBranches]=useState(false)
  const [loop,showLoop]=useState(false)
  const [demo,example]=useState<'conflict'|'policy'|false>(false)
  const model=loop?branchExample:demo==='policy'?replacementExample:demo?cacheExample:design
  const sample=useMemo(()=>demo||loop?buildRisc(model):undefined,[demo,loop,model])
  const activeRows=sample?.rows??rows
  function change(next?:CacheConfig,sampleMode:typeof demo=false){
    selectPolicy(0)
    set(undefined);seek(0);pick(0);configure(next);example(sampleMode)
  }
  function predictionView(enabled:boolean,useLoop=false){
    set(undefined);seek(0);pick(0);selectPolicy(enabled?1:0)
    if(enabled&&config?.ways===2) configure({...config,policy:policies[policy]})
    showBranches(enabled);showLoop(useLoop)
  }
  useEffect(()=>{
    const worker=new ComparisonWorker()
    worker.onmessage=({data})=>{
      if(Array.isArray(data)) seek(firstEvent(data[branches?1:0][0],config,branches))
      set(data);worker.terminate()
    }
    worker.onerror=()=>{set('Worker error');worker.terminate()}
    worker.postMessage({pipeline:model,hex:sample?.hex??hex,cache:config,branches})
    return ()=>{worker.onmessage=null;worker.onerror=null;worker.terminate()}
  },[model,hex,config,sample,branches])
  const runs=Array.isArray(results)?results[policy]:undefined
  const run=runs?.[mode], cycles=run?.cycles??[], frame=cycles[cursor]
  const labels=[t('Выборка','Fetch'),t('Декодирование','Decode'),t('Исполнение','Execute'),t('Память','Memory'),t('Запись','Writeback')]
  const code=(pc:number|null)=>pc===null?'—':activeRows[pc]?.text??'∅'
  const first=Math.max(0,Math.min(cursor-3,cycles.length-7))
  const events:[string,(c:PipelineCycle)=>boolean][]=[
    [t('Ожидание','Stall'),waits],[t('Пересылка','Bypass'),c=>!!c.bypass.length],
    [t('Переход','Branch'),c=>c.flush],[t('Микрошаг','Microstep'),c=>c.hold]]
  return <>
    <header><button onClick={close} data-testid="five-back">← {t('К ядру','Back')}</button>
      <h2>{t('Конвейер · 5 стадий','Five-stage pipeline')}</h2><span className="spring"/>
      <button data-testid="branch-toggle" aria-pressed={branches} onClick={()=>predictionView(!branches)}>
        {branches?t('К конвейеру','Back to pipeline'):t('Прогноз переходов','Branch prediction')}</button>
      {!branches&&<button data-testid="cache-toggle" aria-pressed={!!config} onClick={()=>change(config?undefined:defaults)}>
        {config?t('Вернуть память за 1 такт','Restore one-cycle memory'):t('Кеш L1 / L2','L1 / L2 cache')}</button>}
      {run&&<button onClick={()=>open(run.source,run.tests)}>{t('Открыть Verilog в IDE','Open Verilog in IDE')} →</button>}
    </header>
    <div className="pl-view">
      {branches&&<div className="pl-nav">
        <strong>{model.name}</strong>
        <button data-testid="branch-loop" onClick={()=>predictionView(true,!loop)}>{loop?t('Вернуться к программе','Return to program'):t('Пример · 8 повторений','Example · 8 iterations')}</button>
        {config&&<small>L1 / L2 · {config.lines} / {config.lines*4} · {config.ways===2?config.policy:'1-way'}</small>}
      </div>}
      {!branches&&config&&<div className="pl-cache">
        <div className="pl-nav">
          <strong>{model.name}</strong>
          <button data-testid="cache-demo" onClick={()=>change({...defaults},demo?false:'conflict')}>{demo?t('К моей программе','My program'):t('Пример с L2','Try an L2 example')}</button>
          {demo!=='policy'&&<button data-testid="cache-policy-demo" onClick={()=>change({...defaults,ways:2},'policy')}>{t('Пример LRU / FIFO','Try LRU / FIFO')}</button>}
          <label>{t('Каналы','Ways')} <select data-testid="cache-ways" value={config.ways??1} onChange={e=>change({...config,ways:+e.target.value as 1|2},demo)}>
            <option value="1">1</option><option value="2">2</option>
          </select></label>
          <label>{t('Строки L1 / L2','L1 / L2 lines')} <select data-testid="cache-lines" value={config.lines} onChange={e=>change({...config,lines:+e.target.value},demo)}>
            {[2,4,8].map(n=><option key={n} value={n}>{n} / {n*4}</option>)}
          </select></label>
          {(['l1','l2','ram'] as const).map(key=><label key={key}>{key.toUpperCase()} <select data-testid={'cache-'+key} value={config[key]} onChange={e=>change({...config,[key]:+e.target.value},demo)}>
            {({l1:[1,2],l2:[2,3,4,6],ram:[6,8,12,16,32,64]})[key].map(n=><option key={n} value={n}>{n}</option>)}
          </select></label>)}
        </div>
        <small>{t('Задержки в тактах за весь доступ. Одна строка — одно слово. Запись обновляет оба кеша и RAM.','Total cycles per access. One word per line. Stores update both caches and RAM.')}</small>
        {demo==='conflict'&&config.ways!==2&&<small>{t('Адреса 0 и 4 делят одну строку при 4 строках L1. Увеличьте L1 до 8 и сравните попадания.','Addresses 0 and 4 share a line in a four-line L1. Increase L1 to eight and compare hits.')}</small>}
        {config.ways===2&&Array.isArray(results)&&<>
          <div className="pl-policy">
            {results.map((pair,i)=>{
              const r=pair[mode]
              return <button key={i} data-testid={'policy-'+i} aria-pressed={policy===i} onClick={()=>{selectPolicy(i);seek(firstEvent(r,config))}}>
                <b>{policies[i]}</b> · {r.done?r.cycles.length:r.fault?t('Ошибка','Fault'):t('Лимит','Limit')} {r.done&&t('такт.','cycles')}
                <small>L1 / L2 / RAM　{r.stats.hits.join(' / ')}</small>
              </button>
            })}
          </div>
          <small>{[t('LRU вытесняет строку, к которой дольше всего не обращались.','LRU replaces the least recently accessed line.'),
            t('FIFO вытесняет строку, которую загрузили первой. Чтение не меняет очередь.','FIFO replaces the oldest fill. Reads do not reorder the queue.'),
            t('Random выбирает канал псевдослучайно. Начальное значение фиксировано для повторяемости.','Random uses a fixed seed for repeatable pseudo-random choices.')][policy]}
            {demo==='policy'&&config.lines===4&&t(' Порядок адресов 0 → 2 → 0 → 4 → 0. Сравните, какой адрес вытеснит 4.',' Access order 0 → 2 → 0 → 4 → 0. Compare which address 4 replaces.')}</small>
          <div className="pl-nav">
            <button disabled={!cycles.some(eviction)} data-testid="cache-evict" onClick={()=>{
              const next=cycles.findIndex((c,i)=>i>cursor&&eviction(c))
              seek(next<0?cycles.findIndex(eviction):next)
            }}>{t('К вытеснению','Next eviction')} →</button>
            {frame?.access?.sets?.map(s=><span className="pl-set" key={s.level} data-testid={'set-'+s.level}>
              {s.level} · {t('набор','set')} {s.index}
              {s.tags.map((tag,i)=><code key={i} data-chosen={i===s.way}>{tag??'—'}{s.way===i&&tag!==frame.access!.address?' → '+frame.access!.address:''}</code>)}
            </span>)}
          </div>
        </>}
        {run&&<div className="pl-nav" data-testid="cache-stats">
          {['L1','L2','RAM'].map((level,i)=><button key={level} data-testid={'cache-hit-'+level} disabled={!run.stats.hits[i]} onClick={()=>{
            const match=(c:PipelineCycle)=>startAccess(c)&&!c.access?.store&&c.access?.level===level
            const next=cycles.findIndex((c,n)=>n>cursor&&match(c))
            seek(next<0?cycles.findIndex(match):next)
          }}>{level} · {run.stats.hits[i]}</button>)}
          <span>{t('Чтения по уровням · записей','Reads by level · stores')} {run.stats.writes}</span>
          <strong>{t('Ожидание памяти','Memory stalls')} · {run.stats.wait}</strong>
        </div>}
      </div>}
      {!runs && <p role="status">{typeof results==='string'?results:!branches&&config?.ways===2?t('Сравниваем три стратегии…','Comparing three policies…'):t('Запускаем оба ядра…','Running both cores…')}</p>}
      {runs&&run&&frame&&<>
        <div className="pl-modes">
          {runs.map((r,i)=><button key={i} data-testid={'five-mode-'+i} aria-pressed={i===mode} onClick={()=>{
            pick(i);seek(firstEvent(r,config,branches))
          }}>{i?t('Без пересылки','No forwarding'):t('С пересылкой','Forwarding')}
            <b>{t('Такты','Cycles')} · {r.cycles.length}　{t('Ожидание данных регистра','Register stalls')} · {r.cycles.filter(waits).length}</b>
          </button>)}
          <strong data-testid="five-out">{run.done?'OUT · '+run.out:run.fault?t('Ошибка команды','Fault'):t('Лимит тактов','Cycle limit')}</strong>
        </div>
        {branches&&Array.isArray(results)&&<BranchPanel runs={results.map(pair=>pair[mode])} selected={policy} frame={frame} seek={seek}
          select={i=>{selectPolicy(i);seek(firstEvent(results[i][mode],config,true))}}/>}
        <div className="pl-nav">
          <button onClick={()=>seek(0)} disabled={!cursor}>↤</button>
          <button onClick={()=>seek(cursor-1)} disabled={!cursor}>←</button>
          <strong>{t('Такт','Cycle')} {cursor+1} / {cycles.length}</strong>
          <input type="range" min={0} max={cycles.length-1} aria-label={t('Такт','Cycle')} value={cursor} onChange={e=>seek(+e.target.value)}/>
          <button data-testid="five-next" disabled={cursor===cycles.length-1} onClick={()=>seek(cursor+1)}>{t('Такт','Step')} →</button>
        </div>
        <div className="pl-scroll">
          <div className="pl-table">
            <div className="pl-head"><span>№</span>{names.map((name,i)=><span key={name}><b>{name}</b>{labels[i]}</span>)}</div>
            {cycles.slice(first,first+7).map(c=><button key={c.cycle} aria-pressed={c===frame} onClick={()=>seek(c.cycle-1)}>
              <b>{c.cycle}</b>{c.pcs.map((pc,i)=><span key={i}
                data-event={i===3&&c.access?c.memory?'pass':'wait':i<2&&(c.flush||c.stop)?'drop':i<2&&(waits(c)||c.hold)?'wait':i===2&&c.bypass.length?'pass':''}>
                {code(pc)}{i===2&&(c.hold||c.micro>0)?' µ'+(c.micro+1):''}
                {i===3&&c.access&&' · '+c.access.level+' '+c.access.elapsed+'/'+c.access.latency}
              </span>)}
            </button>)}
          </div>
        </div>
        <div className="pl-info" data-testid="five-info" aria-live="polite">
          {frame.access&&<p>{frame.access.store?t('Запись в RAM','RAM store'):frame.access.level==='L1'?t('Попадание L1','L1 hit'):frame.access.level==='L2'?t('Промах L1 → попадание L2','L1 miss → L2 hit'):t('Промах L1 и L2 → RAM','L1 and L2 miss → RAM')} [{frame.access.address}] · {frame.access.elapsed}/{frame.access.latency}
            {!frame.memory&&t(' · IF, ID и EX ждут',' · IF, ID and EX wait')}</p>}
          {waits(frame)&&<p>{code(frame.pcs[1])} · {t('ждёт','needs')} {frame.stall.map(r=>'r'+r).join(', ')}.
            {' '}{mode?t('Декодер ждёт записи в регистр.','Decode waits for register writeback.'):t('Данные загрузки появятся после MEM. На следующем такте EX будет пустой.','Load data is ready after MEM. EX will be empty next cycle.')}</p>}
          {frame.bypass.map(b=><p key={b.register}>{b.from} → EX · r{b.register} = {b.value} · {t('значение передано напрямую','forwarded directly')}</p>)}
          {frame.flush&&<p>{t('Ошибка прогноза. Команды IF и ID отброшены.','Misprediction. IF and ID are discarded.')}</p>}
          {frame.stop&&<p>{t('Выборка остановлена. Старшие команды завершают работу.','Fetch stopped. Older instructions finish.')}</p>}
          {frame.hold&&<p>{t('Микрооперация удерживает EX, IF и ID ждут.','Microcode holds EX. IF and ID wait.')}</p>}
          {frame.write&&<p>WB · r{frame.write.register} ← {frame.write.value}</p>}
          {frame.memory&&<p>MEM · {frame.access?.level??'RAM'}[{frame.memory.address}] {frame.memory.store?'←':'→'} {frame.memory.value}</p>}
          <span>OUT · {frame.out} · {t('до фронта','before edge')}</span>
        </div>
        <div className="pl-nav">{t('Перейти к событию','Jump to event')}
          {events.map(([label,match],i)=><button key={i} data-testid={'five-event-'+i} disabled={!cycles.some(match)} onClick={()=>{
            const next=cycles.findIndex((c,n)=>n>cursor&&match(c))
            seek(next<0?cycles.findIndex(match):next)
          }}>{label}</button>)}
        </div>
        <small>{t('Каждая строка — один такт. Слева направо команда проходит пять стадий. При пересылке результат попадает в EX до записи в регистр. Прочерк означает пустую стадию, ∅ — адрес за пределами программы.','Each row is one clock. Instructions move left to right. Forwarding supplies EX before register writeback. A dash means idle and ∅ is outside the program.')}</small>
      </>}
    </div>
  </>
}
