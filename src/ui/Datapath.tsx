import { useState } from 'react'
import { buildRisc, operators, withImmediate } from '../engine/riscDesign'
import type { RiscDesign, RiscOperator, RiscPath, RiscRule } from '../types/netlist'
import { useLang } from './lang'
import './datapath.css'
import AluBoard from './AluBoard'
import WritebackBoard from './WritebackBoard'
import { stagesOf } from '../engine/aluRouting'
import MicroBoard from './MicroBoard'
import { splitFormula } from '../engine/microcode'

type Run = ReturnType<typeof buildRisc>
const traces: Record<RiscPath,string> = {
  bypass:'M245 220V198H295V220', aluStore:'M555 300V360H25V270H30',
  fetch:'M175 90H225', decode:'M375 90H425', advance:'M500 50V22H100V50',
  control:'M470 130V162H275V220', compare:'M325 220V186H530V130',
  operands:'M375 239H425', result:'M425 280H375', feedback:'M350 300V325H500V300',
  immediate:'M550 130V220',
  address:'M225 235H175', store:'M225 260H175', load:'M175 285H225', output:'M250 300V345H175',
}

export default function Datapath({design,original,selected,apply,cancel,initialCycle}: {
  initialCycle?:number
  design:RiscDesign; original:Run; selected:number; cancel():void
  apply(d:RiscDesign,run:Run,index:number,cycle:number):void
}) {
  const {t,pick}=useLang()
  const [draft,setDraft]=useState(design)
  const [run,setRun]=useState(original)
  const [error,warn]=useState('')
  const frames=run.frames!, end=frames.at(-1)!
  const firstAlu=frames.find(f=>design.rules[f.activity.rule]?.action==='alu')
  const [index,choose]=useState(design.rules[selected].action==='alu'?selected:firstAlu?.activity.rule??design.rules.findIndex(r=>r.action==='alu'))
  const [cycle,seek]=useState(()=>initialCycle??frames.find(f=>f.activity.rule===index && index>=0)?.cycle??0)
  const [block,focus]=useState(index>=0?'alu':'ctrl')
  const [routing,showRouting]=useState(false)
  const f=frames[cycle], {paths,rule,a,ra,rb,old,operandB}=f.activity
  const active=(path:RiscPath)=>paths.includes(path)
  const op=draft.rules[rule], target=draft.rules[index]
  const executing=active('operands')
  const immediate=executing && op.operandB==='imm'
  const literal=immediate?f.row?.text.split(/[\s,]+/).at(-1):undefined
  const branch=active('compare')
  const address=active('address')
  const before=original.frames!.at(-1)!
  const instruction=f.valid?f.row?.text??'∅':'—'
  const jumpTo=(i:number,trace=frames)=>{
    choose(i)
    seek(trace.find(row=>row.activity.rule===i)?.cycle??0)
  }
  function update(patch:Partial<RiscRule>) {
    const next={...draft,rules:draft.rules.map((r,i)=>i===index?{...r,...patch}:r)}
    previewDesign(next,index)
  }
  function previewDesign(next:RiscDesign,selected:number) {
    const preview=buildRisc(next)
    if (!preview.frames) { warn(pick(preview.error)); return }
    warn(''); setRun(preview); setDraft(next)
    if (preview.frames[cycle]?.activity.rule!==selected) jumpTo(selected,preview.frames)
    else choose(selected)
  }
  const transfer=f.fault?t('Ошибка команды','Instruction fault'):f.halted?t('Остановка','Halted'):
    !f.valid?t('Чтение команды. Регистры сохраняют значения.','Fetching instruction. Registers hold their values.'):
    f.activity.micro.save?'T ← '+f.activity.alu+' · PC = '+f.pc:
    executing&&!f.activity.enabled?t('Условие не выполнено. Запись пропущена.','Condition false. Write skipped.'):
    f.write?'r'+f.rd+' ← '+f.result:f.store?'RAM['+f.address+'] ← '+f.data:
    active('output')?'OUT ← '+a:branch?(f.jump?t('Переход','Branch taken'):t('Без перехода','Fall through')):
    t('Запись в r0 игнорируется','Write to r0 ignored')
  const nodes=[
    ['pc','PC',String(f.pc),active('advance')||active('fetch'),t('Адрес исполняемой команды. В конвейере адрес чтения может быть уже на шаг впереди.','Execution address. Pipeline fetch can be one instruction ahead.')],
    ['rom','ROM',f.fetch===undefined?'—':'@'+f.fetch,active('fetch'),t('Память программы. Сейчас читаем','Program memory. Fetching')+' · '+(f.fetchRow?.text??'—')],
    ['ctrl',t('Управление','Control'),!f.valid?'—':op?.name??'?',f.valid,t('Декодер выбирает, куда передать данные на следующем фронте.','The decoder selects the destination for the next clock edge.')],
    ['ram','RAM',address?'['+f.address+']':'—',address,t('64 слова. Для LD и ST адрес равен ra плюс смещение, для команд АЛУ — ra. Используются младшие 6 бит.','64 words. LD and ST use base plus offset. ALU instructions use ra. Only the low 6 bits select the address.')],
    ['regs',t('Регистры','Registers'),draft.registers+' × '+draft.width,active('control'),t('Значения до фронта. Регистр r0 всегда равен нулю.','Values before the edge. Register r0 always reads zero.')],
    ['alu',t('АЛУ','ALU'),executing?String(f.activity.alu):'—',executing,t('Настройте вычисления и выберите, куда записать результат.','Configure the calculation and where to write its result.')],
  ] as const
  const current=nodes.find(n=>n[0]===block)!
  const summary=(r:typeof end)=>r.fault?t('Ошибка','Fault'):!r.halted?t('Лимит','Limit'):r.out
  return <>
    <header>
      <button onClick={cancel} data-testid="path-back">← {t('Назад без изменений','Discard and return')}</button>
      <h2>{t('Тракт данных','Datapath')}</h2>
      <span className="spring"/>
      <b>OUT · {t('Итог','Final')} {draft!==design && <>{summary(before)} → </>}<output data-testid="path-out">{summary(end)}</output></b>
      <button onClick={()=>apply(draft,run,index<0?selected:index,cycle)} data-testid="path-apply">{t('Применить','Apply')}</button>
    </header>
    <div className="dp-layout">
      <section>
        <div className="dp-line"><strong>{instruction}</strong><span>{t('Такт','Cycle')} {cycle} / {end.cycle}</span></div>
        {routing && target ? <WritebackBoard rule={target} activity={rule===index?f.activity:undefined} address={f.address} rd={f.rd} change={writeback=>update({writeback})}/> :
        block==='alu' && target?.microcode ?
          <MicroBoard steps={target.microcode} activity={rule===index?f.activity:undefined}
            change={microcode=>update({microcode})}
            available={target.microcode.map((_,i)=>frames.some(row=>row.activity.rule===index&&row.activity.micro.step===i))}
            go={i=>{
              const next=cycle-f.activity.micro.step+i
              seek(rule===index&&frames[next]?.activity.micro.step===i?next:frames.findIndex(row=>row.activity.rule===index&&row.activity.micro.step===i))
            }}/> :
        block==='alu' && target?.stages ?
          <AluBoard key={index} rule={target} width={draft.width} activity={rule===index?f.activity:undefined} change={stages=>update({stages})}/> :
        <div className="dp-chip">
          <svg viewBox="0 0 600 370" aria-hidden="true">
            <defs>{['idle','live','drop'].map(id=><marker key={id} id={'dp-'+id} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L8 4L0 8Z" className={id}/></marker>)}</defs>
            {(Object.keys(traces) as RiscPath[]).map(id=>{
              const state=!active(id)?'idle':f.flush&&(id==='fetch'||id==='decode')?'drop':'live'
              return <path key={id} data-trace={id} className={state} d={traces[id]} markerEnd={'url(#dp-'+state+')'}/>
            })}
            <text x="390" y="346">rd</text>
            {immediate && <text x="558" y="180">imm</text>}
          </svg>
          {nodes.map(([id,label,value,on])=><button key={id} data-on={on} data-testid={'path-'+id} aria-pressed={id===block} onClick={()=>{
            focus(id); if(id==='alu' && executing) choose(rule)
          }}><span>{label}</span><b>{value}</b></button>)}
          <code>OUT · {f.out}</code>
        </div>}
        <div className="dp-line">
          <button disabled={!cycle} onClick={()=>seek(cycle-1)} aria-label={t('Назад на такт','Previous cycle')}>←</button>
          <input type="range" min="0" max={end.cycle} value={cycle} aria-label={t('Такт','Cycle')} onChange={e=>seek(+e.target.value)}/>
          <button data-testid="path-step" disabled={cycle===end.cycle} onClick={()=>seek(cycle+1)}>{t('Такт','Step')} →</button>
        </div>
        <strong data-testid="path-transfer">{!f.halted && t('На фронте · ','On edge · ')}{transfer}</strong>
        {executing && !op.microcode && !op.stages && <code>r{ra} = {a} · {immediate?'imm':'r'+rb} = {operandB}{op.combine && ' · r'+f.rd+' = '+old} → ({a} {op.operator} {operandB}) {op.combine && op.combine+' '+old} = {f.activity.alu}</code>}
        {executing && (op.microcode??stagesOf(op)).some(s=>s.op==='<<'||s.op==='>>') && <small>{t('Сдвиг использует младшие биты счётчика','Shift count uses low bits')} · {draft.width===32?5:4}</small>}
        {branch && <code>{a} {op.action==='beq'?'==':'!='} {f.data}</code>}
        {f.flush && <p>{t('Конвейер отбросит команду','Pipeline will discard')} · {f.fetchRow?.text??'∅'}</p>}
      </section>
      <aside>
        {routing || (block==='alu' && (target?.stages||target?.microcode)) ? <button onClick={()=>{showRouting(false);focus('ctrl')}}>← {t('Обзор процессора','CPU overview')}</button> :
          <><small>{t('Выберите блок на схеме','Select a block on the diagram')}</small>
          <h2>{current[1]}</h2><p>{current[4]}</p></>}
        {block==='regs' && <div className="arch-regs">{f.regs.map((v,i)=><code key={i} data-changed={f.write&&i===f.rd}>r{i} · {v}</code>)}</div>}
        {!routing && target && !target.stages && (block==='ctrl'||(block==='alu'&&!target.microcode)) &&
          <button data-testid="micro-edit" onClick={()=>{focus('alu');if(!target.microcode) update({microcode:splitFormula(target)})}}>
            {t('Микропрограмма','Microprogram')} · {target.name} →
          </button>}
        {target && ['alu','ctrl','ram','regs'].includes(block) && <button data-testid="wb-edit" onClick={()=>{
          focus('alu')
          if(!routing && executing) choose(rule)
          showRouting(!routing)
        }}>{routing?t('К вычислениям АЛУ','Back to ALU'):t('Настроить запись','Configure writeback')+' · '+(executing?op.name:target.name)}</button>}
        {block==='alu' && target && <>
          <label>{t('Настроить команду','Edit instruction')}<select value={index} onChange={e=>jumpTo(+e.target.value)}>
            {draft.rules.map((r,i)=>r.action==='alu' && <option key={i} value={i}>{r.name}</option>)}
          </select></label>
          {rule!==index && (frames.some(row=>row.activity.rule===index)?<button onClick={()=>jumpTo(index)}>{t('К команде','Go to')} {target.name}</button>:<p>{t('В истории нет этой команды.','Instruction absent from this trace.')}</p>)}
          {routing ? <><p>{t('Условие проверяет выход АЛУ до выбора данных. Настройка действует на все вызовы команды.','The condition checks the ALU output before data selection. This applies to every use of the instruction.')}</p>
            {rule===index && <div className="arch-regs">{f.regs.map((v,i)=><code key={i} data-changed={f.write&&i===f.rd}>r{i} · {v}</code>)}</div>}</> : <>
          {target.microcode?<><p>{t('A и B — входы команды, D — старое значение rd, Z — ноль. T хранит промежуточный результат предыдущего такта.','A and B are inputs, D is the previous rd, Z is zero. T holds the previous step’s result.')}</p>
            {rule===index && <code className="arch-formula">A = {a} · B = {operandB} · D = {old}</code>}
            <p>{t('Тактов программы','Program cycles')} · {before.cycle} → {end.cycle}</p>
            <p>{t('Нажмите µ, чтобы перейти к нужному такту. Запись в регистр или память разрешена только в конце команды.','Click µ to visit a step. Only the final step can write a register or memory.')}</p>
          </>:<>
          {rule===index && executing && f.row && <form className="dp-input" key={f.row.line+instruction} onSubmit={e=>{
            e.preventDefault()
            const next=withImmediate(draft,f.row!.line,String(new FormData(e.currentTarget).get('literal')))
            if (!next) return warn(t('Проверьте число и лимит в 32 команды.','Check the number and the limit of 32 instructions.'))
            previewDesign(next,immediate?index:next.rules.length-1)
          }}>
            <label>{immediate?t('Число в команде','Immediate value'):t('Заменить вход B числом','Use a number for input B')}
              <input type="number" name="literal" data-testid="path-number" required min="-2048" max="2047" step="1" defaultValue={literal??5}/>
            </label>
            <button data-testid="path-immediate">{immediate?t('Обновить','Update'):t('Создать вариант','Create variant')}</button>
            <small>{t('От −2048 до 2047. Изменится только строка ','−2048 to 2047. Only this line changes · ')}{f.row.line}{immediate?t('. На шине показано беззнаковое значение.','. The bus displays unsigned values.'):'.'}</small>
          </form>}
          {target.stages ? <div className="arch-formula">{target.stages.map((s,i)=><div key={i}>Y{i+1} ← {s.left} {s.op} {s.right}</div>)}</div> : <>
          <button data-testid="alu-edit" onClick={()=>update({stages:stagesOf(target)})}>{t('Соединить блоки АЛУ','Wire ALU blocks')} →</button>
          <label>{t('Операция АЛУ','ALU operation')}<select value={target.operator} onChange={e=>update({operator:e.target.value as RiscOperator})}>
            {operators.map(o=><option key={o}>{o}</option>)}
          </select></label>
          <label>{t('Обратная связь от rd','Feedback from rd')}<select data-testid="path-feedback" value={target.combine??''} onChange={e=>update({combine:(e.target.value||undefined) as RiscRule['combine']})}>
            <option value="">{t('Отключена','Disconnected')}</option>
            {operators.map(o=><option key={o} value={o}>{o} rd</option>)}
          </select></label>
          <code className="arch-formula">{target.writeback?'ALU':'rd'} ← (ra {target.operator} {target.operandB??'rb'}) {target.combine && target.combine+' rd'}</code>
          </>}
          </>}
          </>}
          <small>{t('Каждая правка пересобирает Verilog и запускает программу с начала.','Each edit rebuilds Verilog and reruns the program from the start.')}</small>
        </>}
        {block==='alu'&&!target && <p>{t('Сначала добавьте команду вычисления в конструкторе.','Add an arithmetic instruction in the designer first.')}</p>}
        {error && <p role="alert">{error}</p>}
      </aside>
    </div>
  </>
}
