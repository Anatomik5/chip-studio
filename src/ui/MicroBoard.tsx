import type {MicroStep,RiscActivity} from '../types/netlist'
import {microInputs} from '../engine/microcode'
import {operators} from '../engine/aluRouting'
import {useLang} from './lang'
import './microBoard.css'

export default function MicroBoard({steps,activity,change,go,available}:{
  steps:MicroStep[]; activity?:RiscActivity; change(steps?:MicroStep[]):void
  go(i:number):void; available:boolean[]
}) {
  const {t}=useLang()
  const u=activity?.micro
  function edit(i:number,patch:Partial<MicroStep>) {
    change(steps.map((s,n)=>n===i?{...s,...patch}:s))
  }
  return <div className="micro-board">
    <strong>{t('Микропрограмма','Microprogram')} · {steps.length} {t('такта исполнения','execution cycles')}</strong>
    <p>{t('Каждая строка занимает один такт. Первые шаги сохраняют результат в T. Последний передаёт его на блок записи.','One row per clock. Earlier steps save the result to T. The last sends it to the writeback unit.')}</p>
    <div className="micro-state" data-testid="micro-state">
      <div><span>{t('Шаг','Step')}</span><b>{u?u.step+1:'—'}</b></div>
      <div><span>T</span><b>{u?.temp??'—'}</b></div>
      <div><span>{t('АЛУ','ALU')}</span><b>{activity?.alu??'—'}</b></div>
      <div><span>PC</span><b>{!u?'—':u.hold?t('Удержать','Hold'):'+1'}</b></div>
      <div><span>S3…S0</span><b>{u?u.pulse.toString(2).padStart(4,'0'):'—'}</b></div>
    </div>
    {steps.map((s,i)=>{
      const input=(key:'left'|'right')=><select aria-label={'µ'+(i+1)+' '+key} value={s[key]} onChange={e=>edit(i,{[key]:e.target.value})}>
        {microInputs.filter(id=>i>0||id!=='T').map(id=><option key={id}>{id}</option>)}
      </select>
      return <div className="micro-row" key={i} data-active={u?.step===i}>
        <button disabled={!available[i]} aria-label={t('Перейти к шагу ','Go to step ')+(i+1)} onClick={()=>go(i)}>µ{i+1}</button>
        {input('left')}
        <select data-testid={'micro-op-'+i} aria-label={'µ'+(i+1)+' '+t('операция','operation')} value={s.op} onChange={e=>edit(i,{op:e.target.value as MicroStep['op']})}>
          {operators.map(op=><option key={op}>{op}</option>)}
        </select>
        {input('right')}
        <b>→ {i===steps.length-1?'MUX':'T'}</b>
        <div className="micro-pins">{[3,2,1,0].map(bit=><button key={bit} data-testid={'micro-pin-'+i+'-'+bit}
          aria-label={'µ'+(i+1)+' S'+bit} aria-pressed={!!(s.pulse & (1<<bit))} onClick={()=>edit(i,{pulse:s.pulse^(1<<bit)})}>S{bit}</button>)}</div>
      </div>
    })}
    <div className="alu-tools">
      <button disabled={steps.length===4} onClick={()=>change([...steps,{left:'T',op:'+',right:'Z',pulse:0}])}>{t('+ Такт','+ Cycle')}</button>
      <button disabled={steps.length===2} onClick={()=>change(steps.slice(0,-1))}>{t('Убрать последний','Remove last')}</button>
      <button onClick={()=>change()}>{t('Вернуть исходную формулу','Restore original formula')}</button>
    </div>
    <small>{t('S3…S0 — дополнительные выходы micro_signals в Verilog. Нажмите на сигнал, чтобы установить его на этом такте. Внутреннюю запись они не меняют.','S3…S0 drive the extra Verilog output micro_signals. Click a bit to set it for this cycle. These pins do not change internal writes.')}</small>
  </div>
}
