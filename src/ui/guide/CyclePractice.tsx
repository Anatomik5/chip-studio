import { useEffect, useState } from 'react'
import { lesson, mastered, practiceExample, readRound, recordAttempt, resumeExercise, skills, type Round } from '../../agent/cycleCoach'
import type { CoreTrace } from '../../agent/coreTutor'
import type { CoreBlock, AdderDesign } from '../../types/netlist'
import { CoreDie, CoreReadout } from './CoreDie'
import { useLang } from '../lang'

export default function CyclePractice({frames,cursor,gates,exit}:{
  frames:CoreTrace; cursor:number; gates:AdderDesign; exit():void
}){
  const {t,lang}=useLang()
  const key='chip-practice-v1-'+frames[0].width
  const [round,save]=useState<Round>(()=>{
    try {return readRound(JSON.parse(localStorage.getItem(key)??'null'))}
    catch {return readRound(null)}
  })
  const [temporary,warn]=useState(false)
  useEffect(()=>{
    try {localStorage.setItem(key,JSON.stringify(round));warn(false)}
    catch {warn(true)}
  },[round,key])
  const {history,pending}=round
  const passed=mastered(history)
  const finished=passed.length===skills.length
  const [task,setTask]=useState(()=>resumeExercise(round,frames,cursor,gates))
  const [input,type]=useState('')
  const [hint,assist]=useState(pending?.assisted??false)
  const [misses,miss]=useState(0)
  const [done,finish]=useState(false)
  const [selected,select]=useState<CoreBlock>()
  const [focus,show]=useState<number>()
  const [review,reviewing]=useState(history.some(h=>h.skill===task.skill && h.assisted))
  const q=lesson(task,lang)
  const {cycle,skill}=task
  const tick=focus??(done?cycle:hint?q.clue:cycle-1)
  const frame=task.frames[tick]
  const block=selected??(tick===cycle+1 && skill!=='JNZ'?'regs':q.block)
  const next=pending?.skill
  function help(){
    assist(true);select(undefined)
    save({...round,pending:{skill,index:pending?.index??0,assisted:true,originalCycle:task.original?cycle:undefined}})
  }
  function complete(reveal:boolean){
    if(reveal)type('')
    save(recordAttempt(round,{skill,assisted:hint||reveal}))
    finish(true);show(undefined);select(undefined)
  }
  function advance(){
    if(finished){
      const start={skill:'ADD' as const,index:round.number*2,assisted:false}
      save({number:round.number+1,history:[],pending:start})
      setTask(practiceExample(start.skill,start.index,frame.width,gates))
      reviewing(false)
    }else if(pending){
      setTask(practiceExample(pending.skill,pending.index,frame.width,gates))
      reviewing(history.some(h=>h.skill===pending.skill&&h.assisted))
    }
    type('');assist(false);miss(0);finish(false);select(undefined);show(undefined)
  }
  const names={ADD:t('Сложение','Addition'),SUB:t('Вычитание','Subtraction'),LD:t('Чтение памяти','Memory read'),JNZ:t('Переход','Branch')}
  const progress=<div className="skill-progress" data-testid="cycle-progress">{skills.map(s=>
    <span key={s} data-pass={passed.includes(s)} aria-current={!finished&&s===skill?'step':undefined}
      title={names[s]}>{passed.includes(s)?'✓ ':history.some(h=>h.skill===s)?'↻ ':''}{s}</span>)}</div>
  const notice=temporary&&<small role="alert">{t('Хранилище недоступно. После выхода прогресс не сохранится.','Storage unavailable. Progress will be lost on exit.')}</small>
  if(finished&&!done)return <div className="round-summary">
    <h3>{t('Раунд завершён','Round complete')} · {round.number} · {frames[0].width} bit</h3>
    {progress}
    <p>{t('Вы самостоятельно решили задачу по каждой теме.','You solved a problem in every topic without help.')}</p>
    {notice}
    <div className="row"><button onClick={exit} data-testid="practice-return">{t('К программе','Return to program')}</button>
      <button className="primary" data-testid="cycle-next" onClick={advance}>{t('Новый раунд','New round')}</button></div>
  </div>
  return <div className="alu-columns cycle-practice">
    <section>
      <div className="row"><strong>{task.original?t('Ваша программа','Your program'):t('Учебный пример','Practice example')}</strong>
        <code>{frame.width} bit · {t('Такт ','Cycle ')}{tick}</code></div>
      <CoreDie frame={frame} block={block} select={select}/>
      <CoreReadout frame={frame} block={block}/>
    </section>
    <section>
      <div className="row"><strong data-testid="round-score">{t('Раунд','Round')} {round.number} · {passed.length} / 4</strong>
        <button onClick={exit} data-testid="practice-return">{t('К программе','Return to program')}</button></div>
      {progress}{notice}
      <small>{finished?t('Все четыре темы решены самостоятельно.','All four topics solved unassisted.'):review?t('Повторение после подсказки','Review after a hint'):t('Решите по задаче без подсказок в каждой теме.','Solve one problem per topic without hints.')}</small>
      <div className="alu-trace"><output>{task.frames[cycle].instruction}</output>
        <span>{q.context}</span>
        {skill==='LD' && <span>RAM · {task.frames[cycle-1].ram.map((v,i)=>'['+i+'] '+v).join(' · ')}</span>}
      </div>
      <h3>{q.question}</h3>
      {!done ? <>
        <form className="row" onSubmit={e=>{
          e.preventDefault()
          if(!/^\d+$/.test(input))return
          if(Number(input)===q.value) complete(false)
          else {help();miss(misses+1);type('')}
        }}>
          <input data-testid="cycle-guess" inputMode="numeric" autoComplete="off" maxLength={3}
            aria-label={q.question} placeholder={t('Число','Number')} value={input} onChange={e=>type(e.target.value)}/>
          <button className="primary" data-testid="cycle-check" disabled={!/^\d+$/.test(input)}>{t('Проверить','Check')}</button>
        </form>
        {hint ? <div role="status" className="alu-task">
          {misses>0 && <strong>{t('Попробуйте ещё раз. ','Try again. ')}</strong>}{q.hint}
          <p>{t('На карте показан такт ','The map shows cycle ')}{tick}.</p>
        </div> : <button onClick={help}>{t('Подсказка','Hint')}</button>}
        {hint && <button onClick={()=>complete(true)}>{t('Показать решение','Show solution')}</button>}
      </> : <>
        <div className="alu-task" role="status">
          <strong>{input!==''?t('Верно','Correct'):t('Решение','Solution')} · {t('Проверено симулятором','Verified by simulator')}</strong>
          <p>{q.explanation}</p><code>{q.proof}</code>
        </div>
        <div className="row">{[cycle,cycle+1].map(i=><button key={i} aria-pressed={tick===i} onClick={()=>{show(i);select(undefined)}}>
          {t('Такт ','Cycle ')}{i} · {i===cycle?t('исполнение','execute'):t('результат','result')}</button>)}</div>
        <button className="primary" data-testid="cycle-next" onClick={advance}>{finished?t('Новый раунд','New round'):
          (next===skill?t('Похожая задача','Similar problem'):t('Следующая задача','Next problem'))+' · '+next} →</button>
      </>}
    </section>
  </div>
}
