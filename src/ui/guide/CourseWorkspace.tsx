import { useEffect, useMemo, useRef, useState } from 'react'
import { assembleCourse, chapters, firstExperiment, runExperiment } from '../../engine/courseProject'
import { assemble } from '../../engine/controlLab'
import { useCourse } from './courseProgress'
import { useLang } from '../lang'
import type { CourseChapter, CoreBlock } from '../../types/netlist'
import { CoreDie, CoreReadout } from './CoreDie'
import TraceTutor from './TraceTutor'
import CyclePractice from './CyclePractice'
import './courseWorkspace.css'

export type CoreView = { bank:number; cursor:number; block:CoreBlock }
export default function CourseWorkspace({ close, learn, open, view, setView }: {
  view:CoreView; setView(view:CoreView):void
  close(): void; learn(id: CourseChapter): void
  open(source: string, tests: string, simulate: boolean, bank: number): void
}) {
  const { course, patch } = useCourse()
  const { t, pick } = useLang()
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  const { kit, alu, memory, control } = course
  const core = useMemo(() => assembleCourse({kit,alu,memory,control,name:'',done:[]}), [kit,alu,memory,control])
  const {bank,block} = view
  const [showChecks, toggle] = useState(false)
  const personal = bank===3
  const experiment = course.experiment ?? firstExperiment
  const trial = useMemo(() => personal ? runExperiment(experiment,alu.gates,control.input) : undefined,
    [personal,experiment,alu.gates,control.input])
  const [editing, edit] = useState(false)
  const [explaining, explain] = useState(false)
  const [practicing, practice] = useState(false)
  const [draft, write] = useState(experiment.program)
  const parsed = useMemo(() => assemble(draft),[draft])
  const frames = useMemo(() => personal ? trial?.frames ?? [] : core.run?.(control.input,bank) ?? [],
    [core,control.input,bank,personal,trial])
  function changeBank(bank:number) {
    toggle(false)
    edit(false)
    setView({block,bank,cursor:0})
  }
  const cursor = Math.min(view.cursor,Math.max(0,frames.length-1))
  const seek = (cursor:number) => setView({...view,cursor})
  const frame = frames[cursor], previous = frames[cursor-1]
  const next = frames.findIndex(f => f.cycle > cursor && f.activity.blocks.includes(block))
  const editor: CourseChapter = block==='rom' ? (['control','kit','memory','control'] as const)[bank] :
    block==='alu' ? 'alu' : block==='regs'||block==='ram' ? 'memory' : 'control'
  const labels = [t('Первая программа','First program'),t('Сумматор','Adder'),t('Память','Memory'),t('Цикл','Loop')]
  const checks = [core.kitPass,core.custom,core.memPass,core.loopPass]
  const passed = checks.every(Boolean)
  const phases = [t('Выборка','Fetch'),t('Декодирование','Decode'),t('Исполнение','Execute')]
  const last = frames.length - 1
  return <dialog className="alu-course course-workspace" ref={modal} onCancel={close} aria-labelledby="course-name">
    <header>
      <h2 id="course-name">{t('Мой процессор','My processor')}</h2>
      {practicing ? <strong>{t('Тренировка','Practice')}</strong> : <>
      <input aria-label={t('Имя ядра','Core name')} data-testid="course-name" maxLength={40} value={course.name}
        onChange={e => patch({name:e.target.value})} onBlur={() => patch({name:course.name.trim() || 'Core-8'})}/>
      {personal && <label>{t('Данные','Data')} <select data-testid="core-width" value={experiment.width}
        onChange={e => patch({experiment:{...experiment,width:e.target.value==='4'?4:8}})}>
        <option value="4">4 bit</option><option value="8">8 bit</option>
      </select></label>}
      {personal && <button data-testid="rom-edit" onClick={() => edit(!editing)}>{editing ? t('Кристалл','Chip') : t('Изменить код','Edit code')}</button>}
      {!personal && frame && <button onClick={() => toggle(!showChecks)}>{showChecks ? t('Кристалл','Chip') : t('Проверки','Checks')+' '+checks.filter(Boolean).length+'/4'}</button>}
      {personal && trial?.source && !editing && <div className="row">
        <button data-testid="experiment-sim" className="primary" onClick={() => open(trial.source,trial.tests,true,0)}>{t('Симуляция','Simulate')} →</button>
        <button onClick={() => open(trial.source,trial.tests,false,0)}>Verilog · IDE</button>
      </div>}
      {!personal && passed && !core.error && <div className="row">
        <button data-testid="course-sim" className="primary" onClick={() => open(core.source,core.tests,true,bank)}>{t('Симуляция','Simulate')} →</button>
        <button data-testid="course-ide" onClick={() => open(core.source,core.tests,false,bank)}>Verilog · IDE</button>
      </div>}
      </>}
      <button onClick={close} aria-label={t('Закрыть','Close')}>×</button>
    </header>
    {practicing ? <CyclePractice frames={frames} cursor={cursor} gates={alu.gates} exit={()=>practice(false)}/> :
    <div className="alu-columns">
      {personal && (editing || !frame) ? <section className="rom-editor">
        <h3>{t('Своя программа','My program')}</h3>
        <p>{t('До 16 команд. r3 выводится на OUT. Завершите программу командой HALT.', 'Up to 16 instructions. r3 drives OUT. End with HALT.')}</p>
        <textarea data-testid="rom-source" aria-label="ROM" value={draft} maxLength={4096} spellCheck={false} rows={9} onChange={e => write(e.target.value)}/>
        {'error' in parsed && <p role="alert">{t('Строка ','Line ')}{parsed.error.line} · {pick(parsed.error)}</p>}
        {trial?.error && <p role="alert">{pick(trial.error)}</p>}
        <div className="row">
          <button data-testid="rom-apply" className="primary" disabled={'error' in parsed} onClick={() => {
            patch({experiment:{...experiment,program:draft}})
            edit(false)
            setView({bank,block:'rom',cursor:0})
          }}>{t('Загрузить в ROM','Load ROM')}</button>
          <button onClick={() => write(experiment.program)}>{t('Отменить правки','Revert changes')}</button>
          <button onClick={() => write(firstExperiment.program)}>{t('Пример 15 + 1','Example 15 + 1')}</button>
        </div>
        <small>{t('Справа показан последний запуск. Изменения сохранятся после загрузки в ROM.', 'The right side shows the last run. Load ROM to save your edits.')}</small>
        <details><summary>{t('Подсказка по командам','Instruction help')}</summary>
          <pre>{t('LI r0, 5   загрузить число 0…15\nIN r1      прочитать N\nADD r3, r0 прибавить r0 к r3 (также SUB, AND, OR, XOR)\nST r3, 2   записать в RAM[2], адрес 0…7\nLD r1, 2   прочитать RAM[2]\nloop: SUB r0, r1\nJNZ r0, loop   вернуться, если r0 ≠ 0','LI r0, 5   load a number 0…15\nIN r1      read N\nADD r3, r0 add r0 to r3 (also SUB, AND, OR, XOR)\nST r3, 2   store to RAM[2], address 0…7\nLD r1, 2   read RAM[2]\nloop: SUB r0, r1\nJNZ r0, loop   repeat if r0 ≠ 0')}</pre>
        </details>
      </section> : showChecks || !frame ? <section>
        <h3>{t('Сборка из четырёх глав','Four chapters, one core')}</h3>
        <p>{t('Восемь ячеек сумматора образуют 8-битную ALU. Все три программы используют её, четыре регистра и восемь слов RAM.', 'Eight adder cells form an 8-bit ALU. All three programs share it, four registers and eight RAM words.')}</p>
        <div className="course-parts">{chapters.map((id,i) => <button key={id} onClick={() => learn(id)} data-pass={checks[i] ?? false}>
          <b>{checks[i] ? '✓' : '0'+(i+1)}</b>{labels[i]}<span>{checks[i] ? t('Проверено','Passed') : t('Открыть','Open')} →</span>
        </button>)}</div>
        {core.error ? <><p role="alert">{t('Глава 4, строка ','Chapter 4, line ')}{core.error.line} · {pick(core.error)}</p>
          <button onClick={() => changeBank(3)}>{t('Своя программа','My program')}</button></> : <>
          {!core.custom && <p>{t('Пока используется стандартный сумматор. Проверьте таблицу истинности во второй главе.', 'Using the reference adder. Check the truth table in chapter 2.')}</p>}
          <div className="alu-task">
            {passed ? t('Семь проверок пройдены. Откройте весь процессор в рабочем пространстве.', 'Seven checks passed. Open the complete processor in the workspace.') :
              t('Проверки относятся к текущей схеме. Исправьте отмеченные части перед экспортом. Программы уже можно запускать справа.', 'Checks use the current circuit. Fix the remaining parts before export. Try each program on the right.')}
          </div>
          <details><summary>{t('Как перенесены команды?','How were programs transferred?')}</summary>
            <p>{t('Регистр r3 заменяет аккумулятор. Числа для вычислений сначала загружаются в r2. В IDE задайте bank перед сбросом и удерживайте до HALT. 0 — цикл, 1 — аккумулятор, 2 — память.', 'r3 replaces the accumulator. Constants first load into r2. Set bank before reset in the IDE and hold until HALT. 0 selects loop, 1 accumulator, 2 memory.')}</p>
            <pre>{core.programs[bank]}</pre>
          </details>
        </>}
      </section> : <section>
        <div className="row"><b>{frame.fault?'FAULT':frame.halted?'HALT':phases[frame.phase]}</b>
          <code>{frame.instruction}</code></div>
        <CoreDie frame={frame} block={block} select={block => setView({bank,cursor,block})}/>
        <small>{t('Зелёный — активен · Золотой — выбран. Нажмите на блок для разбора.', 'Green is active · Gold is selected. Click a block to inspect it.')}</small>
        <div className="row">
          <CoreReadout frame={frame} block={block}/>
          <div className="core-actions">
            {block==='alu' && ((personal ? trial?.custom : core.custom) ? <label>{t('Перенос','Carry')} <select data-testid="die-carry" value={alu.gates[4]}
              onChange={e => patch({alu:{...alu,gates:[alu.gates[0],alu.gates[1],alu.gates[2],alu.gates[3],e.target.value==='OR'?'OR':'XOR']}})}>
              <option>OR</option><option>XOR</option></select></label> : <small>{t('Стандартный сумматор','Reference adder')}</small>)}
            <button data-testid="die-next" disabled={next<0} onClick={() => seek(next)}>{t('Следующий активный такт','Next active cycle')}</button>
            {personal && block==='rom' ? <button onClick={() => edit(true)}>{t('Изменить программу','Edit program')} →</button> :
              <button data-testid="die-edit" onClick={() => learn(editor)}>{t('Открыть главу','Open chapter')} · {labels[chapters.indexOf(editor)]} →</button>}
          </div>
        </div>
      </section>}
      <section>
        {frame && <>
          <div className="row"><label>ROM <select data-testid="course-bank" value={bank} onChange={e => changeBank(+e.target.value)}>
            {[3,0,2].map((i,j) => <option value={j} key={j}>{j} · {labels[i]}</option>)}
            <option value="3">{t('Своя программа','My program')}</option>
          </select></label>
          {(bank === 0 || personal) && <label>N <select value={control.input} onChange={e => { patch({control:{...control,input:+e.target.value}}); seek(0) }}>
            {[1,2,3,4,5].map(i => <option key={i}>{i}</option>)}</select></label>}</div>
          {!editing && !showChecks && <div className="row">
            <button data-testid="trace-help" aria-expanded={explaining} onClick={()=>explain(!explaining)}>
              {explaining?t('← Регистры и память','← Registers and RAM'):t('Объяснить результат','Explain result')}</button>
            <button data-testid="cycle-practice" onClick={()=>practice(true)}>{t('Тренировка','Practice')}</button>
          </div>}
          {explaining && !editing && !showChecks ?
            <TraceTutor frames={frames} cursor={cursor} jump={(cursor,block)=>{setView({cursor,block,bank});explain(false)}}/> :
          <div className="alu-trace">
            <small>PC {frame.pc} · {frame.fault ? 'ROM ×' : frame.halted ? 'HALT' : phases[frame.phase]}</small>
            <output>{frame.phase===2 && !frame.halted && !frame.fault ? frame.action : frame.instruction ?? '—'}</output>
            <div className="mem-bank">{frame.regs.map((v,i) => <div key={i} data-changed={previous && previous.regs[i] !== v}><small>r{i}</small><b>{v}</b></div>)}</div>
            <small>RAM · 8 × {frame.width} bit</small>
            <div className="mem-bank">{frame.ram.map((v,i) => <div key={i} data-changed={previous && previous.ram[i] !== v}><small>[{i}]</small><b>{v}</b></div>)}</div>
            <output data-testid="course-out">OUT · {frame.out}</output>
          </div>}
          <label>{t('Такт','Cycle')} {cursor} / {last}<input type="range" min={0} max={last} value={cursor} onChange={e => seek(+e.target.value)}/></label>
          <div className="row"><button disabled={!cursor} onClick={() => seek(cursor-1)}>←</button>
            <button disabled={cursor===last} onClick={() => seek(cursor+1)}>{t('Такт','Clock')} →</button>
            <button disabled={cursor===last} onClick={() => seek(Math.min(last,cursor+3-frame.phase))}>{t('Команда','Instruction')} →</button>
            <button data-testid="course-end" onClick={() => seek(cursor===last ? 0 : last)}>{cursor===last ? t('Сначала','Restart') : t('До конца','End')}</button>
          </div>
          {bank === 1 && <code>{core.values?.join(' → ')} · {t('цель','goal')} 12 → 19 → 16</code>}
          {personal && experiment.program===firstExperiment.program && !editing && <p>{t('Нажмите «До конца» и поменяйте разрядность. Для 16 нужно пять бит. В четырёх останется 0.', 'Choose End and switch widths. 16 needs five bits. Four bits retain 0.')}</p>}
          {!frames[last].halted && <p role="alert">{frames[last].fault ? t('Адрес вне ROM','Outside ROM') : t('Лимит 192 такта','192-cycle limit')}</p>}
        </>}
      </section>
    </div>}
  </dialog>
}
