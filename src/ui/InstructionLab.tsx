import {useEffect,useRef,useState} from 'react'
import {previewProgram,readDraft,ruleError,type checkInstruction} from '../engine/instructionLab'
import {operators,executionModes} from '../engine/riscDesign'
import type {InstructionDraft,RiscDesign} from '../types/netlist'
import {useLang} from './lang'
import LabWorker from './compareRisc.worker?worker&inline'
import './instructionLab.css'

const key='chip-instruction-lab-1'
function restore(){
  try{return readDraft(JSON.parse(localStorage.getItem(key)??'null'))}
  catch{return readDraft(null)}
}

export default function InstructionLab({close,open}:{close():void;open(design:RiscDesign):void}){
  const {t,pick}=useLang()
  const modal=useRef<HTMLDialogElement>(null)
  const worker=useRef<Worker>()
  const [d,change]=useState(restore)
  const [stage,go]=useState(0)
  const [result,display]=useState<ReturnType<typeof checkInstruction>>()
  const [busy,wait]=useState(false)
  const [temporary,warn]=useState(false)
  useEffect(()=>{
    if(!modal.current?.open)modal.current?.showModal()
    return ()=>worker.current?.terminate()
  },[])
  useEffect(()=>{
    try{localStorage.setItem(key,JSON.stringify(d));warn(false)}catch{warn(true)}
  },[d])
  function edit(patch:Partial<InstructionDraft>){
    worker.current?.terminate()
    worker.current=undefined
    change({...d,...patch});display(undefined);wait(false)
  }
  function check(){
    const instance=new LabWorker()
    worker.current=instance
    wait(true);display(undefined)
    function stop(){
      instance.terminate()
      worker.current=undefined
      wait(false)
    }
    instance.onmessage=e=>{if(worker.current===instance){display(e.data);stop()}}
    instance.onerror=()=>{if(worker.current===instance){
      display({error:{ru:'Не удалось запустить симуляцию.',en:'Simulation failed to start.'}});stop()
    }}
    instance.postMessage({draft:d})
  }
  const steps=[t('Ядро','Core'),t('Команда','Instruction'),t('Программа','Program')]
  const modeNames={single:t('Один такт','Single cycle'),serial:t('Два такта','Two cycles'),pipeline:t('Конвейер','Pipeline')}
  const error=ruleError(d)
  const formula='rd ← (ra '+d.operator+' rb)'+(d.combine?' '+d.combine+' rd':'')
  return <dialog ref={modal} className="instruction-lab alu-course" onCancel={close} aria-labelledby="instruction-title">
    <header><h2 id="instruction-title">{t('Создайте свою команду','Create an instruction')}</h2>
      <button onClick={close} aria-label={t('Закрыть','Close')}>×</button></header>
    <nav>{steps.map((s,i)=><button key={i} onClick={()=>go(i)} aria-current={stage===i?'step':undefined} disabled={i===2&&!!error}>{i+1} · {s}</button>)}</nav>
    <div className="alu-columns">
      <section>
        {stage===0?<><h3>{t('С чего начать?','Where to start')}</h3>
          <p>{t('Добавьте в процессор команду MAC. Она умножит два числа и прибавит результат к содержимому регистра. Можно придумать и свою операцию.',
            'Add a MAC instruction to multiply two numbers and add the product to a register. Or invent your own operation.')}</p>
          <div className="row">
            <label>{t('Данные','Data')}<select value={d.width} onChange={e=>edit({width:e.target.value==='16'?16:32})}>
              <option value="16">16 bit</option><option value="32">32 bit</option></select></label>
            <label>{t('Регистры','Registers')}<select value={d.registers} onChange={e=>edit({registers:+e.target.value as InstructionDraft['registers']})}>
              {[4,8,16].map(n=><option key={n}>{n}</option>)}</select></label>
          </div>
          <label>{t('Исполнение','Execution')}<select data-testid="lab-mode" value={d.execution} onChange={e=>edit({execution:e.target.value as InstructionDraft['execution']})}>
            {executionModes.map(m=><option key={m} value={m}>{modeNames[m]}</option>)}</select></label>
          <p>{t('Регистры хранят числа между тактами. r0 всегда равен нулю. Выбранный режим определяет порядок чтения и исполнения команд.',
            'Registers hold values between cycles. r0 always reads zero. The execution mode controls how instructions are fetched and executed.')}</p>
        </>:stage===1?<><h3>{t('Задайте поведение','Define the operation')}</h3>
          <div className="row"><label>{t('Имя','Name')}<input data-testid="lab-name" maxLength={16} value={d.mnemonic} onChange={e=>edit({mnemonic:e.target.value.toUpperCase()})}/></label>
            <label>{t('Код','Opcode')}<input data-testid="lab-opcode" maxLength={3} inputMode="numeric" value={d.opcode} onChange={e=>edit({opcode:e.target.value})}/></label></div>
          <p>{t('Код занимает первые 8 бит команды. Уже заняты','The opcode occupies the first 8 bits. Reserved codes')} 1, 2, 3, 5, 6, 7, 8, 255.</p>
          {error&&<p role="alert">{pick(error)}</p>}
          <label>{t('Операция над ra и rb','Combine ra and rb')}<select value={d.operator} onChange={e=>edit({operator:e.target.value as InstructionDraft['operator']})}>
            {operators.map(op=><option key={op}>{op}</option>)}</select></label>
          <label>{t('Как использовать старое значение rd?','Use the previous rd value?')}<select data-testid="lab-combine" value={d.combine} onChange={e=>edit({combine:e.target.value as InstructionDraft['combine']})}>
            <option value="">{t('Заменить','Replace')}</option>{operators.map(op=><option key={op} value={op}>{op} rd</option>)}</select></label>
          {d.program!==undefined&&<p>{t('Вы уже меняли программу. После переименования обновите в ней имя команды.','You edited the program. If you rename the instruction, update its uses too.')}</p>}
        </>:<>
          <h3>{t('Проверьте свою гипотезу','Check your prediction')}</h3>
          <p>{t('LI загружает число. OUT выводит значение регистра. HALT останавливает ядро. Измените числа или напишите свой пример.',
            'LI loads a number. OUT displays a register. HALT stops the core. Change the numbers or write an example.')}</p>
          <textarea aria-label={steps[2]} data-testid="lab-code" rows={7} maxLength={32768} spellCheck={false} value={d.program??previewProgram(d)} onChange={e=>edit({program:e.target.value})}/>
          <label>{t('Ожидаемый OUT без знака','Expected unsigned OUT')}<input data-testid="lab-target" inputMode="numeric" maxLength={10} value={d.expected} onChange={e=>edit({expected:e.target.value})}/></label>
          <details><summary>{t('Доступные команды','Available instructions')}</summary><code>LI · ADD · SUB · {d.mnemonic} · ST · LD · BNE · OUT · HALT</code></details>
        </>}
        {stage<2?<button data-testid="lab-next" className="primary" disabled={stage===1&&!!error} onClick={()=>go(stage+1)}>{steps[stage+1]} →</button>:
          <button data-testid="lab-check" className="primary" disabled={busy} onClick={check}>{busy?t('Симуляция…','Simulating…'):t('Проверить три режима','Test all three modes')}</button>}
        {temporary&&<p role="alert">{t('Черновик не сохранён.','Draft not saved.')}</p>}
      </section>
      <section>
        <div className="alu-trace"><small>{d.width} bit · {d.registers} REG · {modeNames[d.execution]}</small>
          <output>{d.mnemonic||'…'} rd, ra, rb</output><b>{formula}</b>
          <small>{t('ra и rb — входы. Результат попадёт в rd.','ra and rb are inputs. The result goes to rd.')}</small></div>
        {!result&&stage<2&&<><h3>{t('Пример вызова','Example call')}</h3>
          <pre>{previewProgram(d)}</pre>
          <p>{t('В этом примере ra — это r1, rb — r2, а rd — r3.','Here ra is r1, rb is r2 and rd is r3.')}</p></>}
        {!result&&stage===2&&<p>{t('Для стандартного MAC ожидаем 3 × 4 + 2 = 14. Укажите свой ответ перед проверкой.','The default MAC gives 3 × 4 + 2 = 14. Set your prediction before testing.')}</p>}
        {result?.error&&<p role="alert">{result.line&&'#'+result.line+' · '}{pick(result.error)}</p>}
        {result?.design&&<div className="isa-compare" data-testid="lab-report">
          <h3 role="status">{result.pass?t('Все проверки пройдены','All checks passed'):t('Проверьте результат','Check the result')}</h3>
          <p>{t('Ожидалось','Expected')} {d.expected} · OUT {result.end.out}</p>
          <table><thead><tr><th>{t('Режим','Mode')}</th><th>{t('Такты','Cycles')}</th><th>OUT</th></tr></thead>
          <tbody>{result.comparison.results.map(r=><tr key={r.execution} data-current={d.execution===r.execution}>
            <td>{modeNames[r.execution]}</td><td>{r.cycles}</td><td>{r.status==='halt'?r.out:r.status}</td></tr>)}</tbody></table>
          <p>{result.comparison.match?t('Регистры, память и выход совпали.','Registers, memory and output match.'):t('Нет совпадения всех завершённых запусков.','Not all runs completed with matching states.')}</p>
          <code>{t('Такт ','Cycle ')}{result.hit.cycle} · {result.hit.row?.text}<br/>0x{result.hit.row?.hex} · r{result.hit.rd} ← {result.hit.result}</code>
          <button data-testid="lab-open" onClick={()=>open(result.design)}>{t('Разобрать в конструкторе','Inspect in designer')} →</button>
        </div>}
      </section>
    </div>
  </dialog>
}
