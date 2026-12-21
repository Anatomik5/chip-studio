import { useState } from 'react'
import { inputs, operators, stagesOf, usedSignals } from '../engine/aluRouting'
import type { AluSource, AluStage, RiscActivity, RiscRule } from '../types/netlist'
import { useLang } from './lang'
import './aluBoard.css'

export default function AluBoard({rule,activity,width,change}:{
  rule:RiscRule; activity?:RiscActivity; width:number; change(stages?:AluStage[]):void
}) {
  const {t}=useLang()
  const [source,pick]=useState<AluSource>('A')
  const stages=stagesOf(rule), used=usedSignals(stages)
  const values=[activity?.a,activity?.operandB,activity?.old,0]
  const labels=['ra',rule.operandB==='imm'?'imm':'rb',t('старое rd','old rd'),'0']
  function edit(i:number,patch:Partial<AluStage>) {
    change(stages.map((s,n)=>i===n?{...s,...patch}:s))
  }
  return <div className="alu-work">
    <strong>{rule.name} · {width} bit</strong>
    <p>{t('Выберите источник слева или выход Y. Затем нажмите на вход блока, чтобы заменить связь.','Choose a source on the left or a Y output. Then click a block input to replace its connection.')}</p>
    <div className="alu-grid">
      <svg viewBox="0 0 640 400" preserveAspectRatio="none" aria-hidden="true">
        {stages.map((s,i)=>(['left','right'] as const).map((port,j)=>{
          const id=s[port], k=inputs.indexOf(id), y=i*100+30+40*j
          const x=155+14*k
          const lane=235+12*Number(id.slice(1))
          const right=612+7*Number(id.slice(1))
          const path=k>=0?'M140 '+(50+k*100)+'H'+x+'V'+y+'H300':
            'M610 '+(Number(id.slice(1))*100-50)+'H'+right+'V'+(Number(id.slice(1))*100)+'H'+lane+'V'+y+'H300'
          return <path key={i+port} d={path} fill="none" stroke={id===source?'#ffcd79':used.has('Y'+(i+1))?'#50e5be':'#52657c'} strokeWidth={id===source?3:2}/>
        }))}
      </svg>
      {inputs.map((id,i)=><button key={id} style={{gridRow:i+1}} data-testid={'alu-src-'+id} aria-pressed={id===source} onClick={()=>pick(id)}>
        {id} · {labels[i]}<b>{values[i]??'—'}</b>
      </button>)}
      {stages.map((s,i)=>{
        const id='Y'+(i+1), last=i===stages.length-1
        return <div key={id} className="alu-unit" style={{gridRow:i+1}}>
          {(['left','right'] as const).map((port,j)=><button key={port} style={{gridRow:j+1}} disabled={source.startsWith('Y')&&Number(source.slice(1))>i}
            aria-label={id+' '+t(j?'нижний вход':'верхний вход',j?'lower input':'upper input')+' · '+s[port]}
            data-testid={'alu-'+id+'-'+port} onClick={()=>edit(i,{[port]:source})}>{s[port]}</button>)}
          <select value={s.op} aria-label={id+' '+t('операция','operation')} onChange={e=>edit(i,{op:e.target.value as AluStage['op']})}>
            {operators.map(op=><option key={op}>{op}</option>)}
          </select>
          <button data-testid={'alu-src-'+id} disabled={last} aria-pressed={source===id} onClick={()=>pick(id as AluSource)}>
            {id}{last?(rule.writeback?' → MUX':' → rd'):!used.has(id)?' ×':''}<b>{activity?.stages[i]??'—'}</b>
          </button>
        </div>
      })}
    </div>
    <div className="alu-tools">
      <button disabled={stages.length>=4} data-testid="alu-add" onClick={()=>change([...stages,{left:('Y'+stages.length) as AluSource,right:'Z',op:'+'}])}>{t('+ Блок','+ Block')}</button>
      <button disabled={stages.length===1} onClick={()=>{pick('A');change(stages.slice(0,-1))}}>{t('Убрать последний','Remove last')}</button>
      <button onClick={()=>{pick('A');change()}}>{t('Вернуть формулу','Restore formula')}</button>
    </div>
    <small>{t('Последний блок даёт результат АЛУ. × отмечает неиспользуемый блок. Для связи доступны только предыдущие выходы.','The last block produces the ALU result. × marks an unused block. Only earlier outputs can drive inputs.')}</small>
  </div>
}
