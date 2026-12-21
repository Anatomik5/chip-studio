import {useEffect,useRef,useState} from 'react'
import {compileMiniC,memoryC,starterC} from '../engine/miniC'
import type {MiniPrediction,RiscDesign} from '../types/netlist'
import CodeEditor from './CodeEditor'
import MiniDebugger from './MiniDebugger'
import {useLang} from './lang'
import './miniLab.css'

type Build=ReturnType<typeof compileMiniC>
function Practice({questions,index,advance,exit}:{
  questions:MiniPrediction[];index:number;advance:(index:number)=>void;exit:()=>void
}){
  const {t}=useLang()
  const [answer,setAnswer]=useState('')
  const [checked,check]=useState(false)
  const [hint,reveal]=useState(false)
  const q=questions[index]
  const correct=Number(answer)===q.after
  const last=index===questions.length-1
  return <form className="mini-practice" onSubmit={e=>{
    e.preventDefault()
    if(checked)advance(index+1)
    else if(/^\d+$/.test(answer))check(true)
  }}>
    <div className="mini-nav">
      <strong>{t('Прогноз','Prediction')} {index+1}/{questions.length}</strong>
      <button type="button" onClick={exit}>{t('Выйти','Exit')}</button>
    </div>
    <code>{q.target} · {q.before} → {checked?q.after:'?'}</code>
    {!checked?<>
      <label>{t('Какое число будет после такта?','What value will the next cycle show?')}
        <input autoFocus data-testid="mini-answer" inputMode="numeric" placeholder={t('Целое число ≥ 0','Whole number ≥ 0')}
          value={answer} maxLength={10} onChange={e=>setAnswer(e.target.value.trim())}/>
      </label>
      {hint&&<p role="status">{q.evidence}</p>}
      <div className="mini-nav">
        <button type="button" onClick={()=>reveal(true)} disabled={hint}>{t('Подсказка','Hint')}</button>
        <button type="submit" className="primary" disabled={!/^\d+$/.test(answer)}>{t('Проверить','Check')}</button>
      </div>
    </>:<>
      <div role="status" data-testid="mini-feedback">
        <b>{correct?t('Верно!','Correct!'):t('Ваш ответ','Your answer')+' · '+answer}</b>
        <p>{q.evidence} → {q.after}</p>
        <p>{t('Такт','Cycle')} {q.cycle+1} · {q.target} = {q.after}</p>
      </div>
      <button className="primary" type="submit" data-testid="mini-continue">{last?t('К результату','See result'):t('Дальше','Next')} →</button>
    </>}
  </form>
}
export default function MiniLab({design,close,apply}:{
  design:RiscDesign;close():void
  apply(next:RiscDesign,run:NonNullable<Build['run']>,cycle:number,inspect:boolean):void
}){
  const {t,pick}=useLang()
  const [source,edit]=useState(design.miniSource??starterC)
  const [alternate,swap]=useState(memoryC)
  const [example,showExample]=useState(false)
  const [result,set]=useState<Build|undefined>(()=>compileMiniC(design,source))
  const [cycle,seek]=useState(0)
  const [debug,openDebug]=useState(false)
  const [points,breakAt]=useState<number[]>([])
  const [miss,notify]=useState<number>()
  function toggle(n:number){
    openDebug(true)
    if(!result?.stops?.some(s=>s.line===n)){notify(n);return}
    notify(undefined)
    breakAt(old=>old.includes(n)?old.filter(x=>x!==n):[...old,n])
  }
  const [index,practice]=useState<number>()
  const questions=result?.predictions??[]
  function advance(i:number){
    if(i===questions.length){practice(undefined);seek(questions[i-1].cycle+1)}
    else{practice(i);seek(questions[i].cycle)}
  }
  const active=useRef<HTMLButtonElement>(null)
  const frames=result?.run?.frames,frame=frames?.[cycle],end=frames?.at(-1)
  const pc=frame?.valid?frame.pc:undefined
  const stack=result?.stacks?.[cycle]??[]
  const calls=result?.stacks?.flatMap((s,i,all)=>i&&s.length>all[i-1].length?[i]:[])??[]
  const line=result?.error?result.line:pc===undefined?undefined:result?.sourceLines?.[pc]
  const debugging=debug&&index===undefined
  const marks=new Map<number,string>()
  if(debugging)for(const n of points)marks.set(n,'mini-break')
  if(line)marks.set(line,(marks.get(line)??'')+' '+(result?.error?'line-error':'line-ran'))
  useEffect(()=>{active.current?.scrollIntoView({block:'nearest'})},[pc,result])
  function build(text:string){
    practice(undefined);set(compileMiniC(design,text));seek(0)
  }
  function commit(inspect:boolean){
    if(result?.run)apply({...design,miniSource:source,program:result.program},result.run,cycle,inspect)
  }
  const transfer=!frame?'':frame.fault?t('Ошибка команды','Fault'):frame.halted?t('Остановка','Halted'):
    !frame.valid?t('Выборка','Fetch'):frame.store?'RAM['+frame.address+'] ← '+frame.data:frame.write?'r'+frame.rd+' ← '+frame.result:
    frame.activity.paths.includes('output')?'OUT ← '+frame.activity.a:
    frame.jump?'PC → '+(frames?.[cycle+1]?.pc??'…'):t('Дальше','Fall through')
  return <>
    <header>
      <button data-testid="mini-back" onClick={close}>← {t('Без изменений','Discard')}</button>
      <h2>Mini C · {design.name}</h2><span className="spring"/>
      <button data-testid="mini-build" onClick={()=>build(source)}>{t('Собрать','Compile')}</button>
      <button data-testid="mini-apply" disabled={!frame} onClick={()=>commit(false)}>{t('Применить','Apply')}</button>
      <button data-testid="mini-path" disabled={!frame} onClick={()=>commit(true)}>{t('Применить и открыть тракт','Apply and inspect datapath')} →</button>
    </header>
    <div className="mini-lab">
      <section>
        <div className="mini-nav"><h3>01 · Mini C</h3>
          <button data-testid="mini-memory" onClick={()=>{
            breakAt([]);notify(undefined);swap(source);edit(alternate);showExample(!example);build(alternate)
          }}>{example?t('К своему коду','My code'):t('Пример со стеком','Stack example')}</button>
        </div>
        <p>{t('Напишите программу и нажмите «Собрать». Только «Применить» заменяет ассемблер проекта.','Write code and compile it. Only Apply replaces project assembly.')}</p>
        <CodeEditor plain label="Mini C" value={source} onChange={s=>{breakAt([]);notify(undefined);practice(undefined);edit(s);set(undefined);seek(0)}}
          onGutter={n=>{if(result?.run&&index===undefined)toggle(n)}} marks={marks}
          reveal={line?{line,nonce:cycle}:undefined}/>
        {result?.error&&<p role="alert" data-testid="mini-error">#{line} · {pick(result.error)}</p>}
        <details><summary>{t('Синтаксис и ограничения','Syntax and limits')}</summary>
          <p>{t('Массивы занимают RAM с адреса 0. Стек вызовов растёт с адреса 63 вниз. Индексы начинаются с 0 и проверяются на записанных тактах.','Arrays start at RAM address 0. Calls use RAM from address 63 down. Indices start at 0 and are checked on traced cycles.')}</p>
          <p>{t('Функции пишутся в начале программы. Внутри — один return с выражением из параметров, чисел и вызовов ранее объявленных функций.','Define functions first. Use one return expression with parameters, numbers and calls to earlier functions.')}</p>
          <p>{t('int объявляет переменную вне блоков. Регистр хранит беззнаковое слово. Числа от −2048 до 2047. Для if и while нужны скобки и сравнение == или !=.','Declare int variables outside blocks. Registers hold unsigned words. Literals range from −2048 to 2047. Use braces and == or != for if and while.')}</p>
          <pre>{'int x = 3;\nif (x == 3) {\n  out(x + 1);\n} else { out(0); }'}</pre>
          <p>{t('Операции зависят от набора команд. При переполнении остаются младшие биты.','Operators depend on your ISA. Overflow keeps the low bits.')} + − * &amp; | ^ &lt;&lt; &gt;&gt;</p>
        </details>
      </section>
      <section>
        <h3>02 · {t('Ассемблер','Assembly')} · {result?.run?.rows.length??0}/64</h3>
        {result?.run?<div className="mini-words">{result.run.rows.map((row,i)=>{
          const at=frames!.findIndex(f=>f.valid&&f.pc===i)
          return <button key={i} ref={i===pc?active:undefined} disabled={at<0||index!==undefined} aria-pressed={i===pc} data-testid={'mini-pc-'+i}
            onClick={()=>{const next=frames!.findIndex(f=>f.valid&&f.pc===i&&f.cycle>cycle);seek(next<0?at:next)}}>
            <span>{i}</span><b>{row.text}</b><small>{row.hex}</small>
          </button>
        })}</div>:<p>{t('Здесь появятся команды вашего ядра.','Your core’s instructions will appear here.')}</p>}
        <small>{t('Адрес · команда · машинный код. Нажмите на команду, чтобы перейти к её исполнению.','Address · instruction · machine word. Click an instruction to visit its execution.')}</small>
      </section>
      <section>
        <div className="mini-nav"><h3>03 · {t('Исполнение','Execution')}</h3>
          {frame&&index===undefined&&<button data-testid="mini-debug" aria-pressed={debug} onClick={()=>openDebug(!debug)}>{t('Отладка','Debug')}</button>}
        </div>
        {frame&&end&&<>
          <div className="mini-state">
            <span>{t('Такт','Cycle')} {cycle} / {end.cycle} · PC {frame.pc}</span>
            <b data-testid="mini-transfer">{index===undefined?transfer:frame.row?.text}</b>
            <span>OUT · {frame.out}</span>
          </div>
          {index!==undefined?<Practice key={index} questions={questions} index={index} advance={advance} exit={()=>practice(undefined)}/>:<>
          <input type="range" min={0} max={end.cycle} value={cycle} aria-label={t('Такт','Cycle')} onChange={e=>seek(+e.target.value)}/>
          <div className="mini-nav">
            <button disabled={!cycle} onClick={()=>seek(0)}>↤</button>
            <button disabled={!cycle} onClick={()=>seek(cycle-1)}>←</button>
            <button data-testid="mini-next" disabled={cycle===end.cycle} onClick={()=>seek(cycle+1)}>{t('Такт','Step')} →</button>
            <button data-testid="mini-end" onClick={()=>seek(end.cycle)}>{t('В конец','End')}</button>
          </div>
          {!debug&&!!questions.length&&<button data-testid="mini-predict" onClick={()=>advance(0)}>{t('Предскажи результат','Predict the result')} →</button>}
          <div hidden={!debug}>
            {miss&&<p role="status">#{miss} · {t('Строка не исполнялась в этой трассе.','Line not executed in this trace.')}</p>}
            <MiniDebugger frames={frames!} stops={result!.stops!} points={points} toggle={toggle} cycle={cycle} seek={seek}/>
          </div>
          <strong data-testid="mini-out">{end.fault?t('Ошибка','Fault'):!end.halted?t('Лимит · 256 тактов','Limit · 256 cycles'):t('Итог','Final')+' OUT · '+end.out}</strong>
          </>}
          {result?.sp!==undefined&&<>
            <div className="mini-nav"><p>{t('Стек','Stack')} · SP r{result.sp} = {frame.regs[result.sp]}</p>
              {index===undefined&&!!calls.length&&<button data-testid="mini-call" onClick={()=>seek(calls.find(i=>i>cycle)??calls[0])}>{t('К вызову','Next call')} →</button>}
            </div>
            <div data-testid="mini-stack">{stack.length?stack.map(s=>
              <code className="mini-var" key={s.returnId}>{s.name}({s.args.join(', ')})<b>RAM[{s.base}]</b></code>
            ):<small>{t('Нет активных вызовов','No active calls')}</small>}</div>
          </>}
          {result?.arrays?.map(a=><div key={a.name}>
            <p>{a.name} · RAM[{a.base}…{a.base+a.size-1}]</p>
            <div className="mini-array" data-testid={'mini-array-'+a.name}>{frame.ram?.slice(a.base,a.base+a.size).map((value,i)=>
              <code key={i} data-write={frame.store&&frame.address===a.base+i}>[{i}] <b>{value}</b></code>)}</div>
          </div>)}
          {!stack.length&&!!result?.variables?.length&&<>
            <p>{t('Переменные до фронта','Variables before edge')}</p>
            {result.variables.map(([name,r])=><code className="mini-var" key={name}>{name} · r{r}<b>{frame.regs[r]}</b></code>)}
          </>}
          {index===undefined&&design.expectedOut!==undefined&&<p>{t('Ожидаемый OUT','Expected OUT')} · {design.expectedOut}</p>}
        </>}
      </section>
    </div>
  </>
}
