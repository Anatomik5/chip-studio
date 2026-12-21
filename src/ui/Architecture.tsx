import { useEffect, useRef, useState } from 'react'
import { buildRisc, executionModes, instructionFormat, operators, seed, validShape, type compareRisc } from '../engine/riscDesign'
import ComparisonWorker from './compareRisc.worker?worker&inline'
import type { RiscDesign, RiscAction, RiscOperator, RiscRule } from '../types/netlist'
import type { Studio } from './useStudio'
import CodeEditor from './CodeEditor'
import { useLang } from './lang'
import './architecture.css'
import Datapath from './Datapath'
import PipelineLab from './PipelineLab'
import PerformanceLab from './PerformanceLab'
import MiniLab from './MiniLab'
import { WritebackSummary } from './WritebackBoard'

const key = 'chip-architecture-1'
function restore(): RiscDesign {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (validShape(saved)) return saved
  } catch { /* start with the example */ }
  return seed
}

export default function Architecture({ close, studio, enterIde, save, initial,exercise }: {
  exercise?:boolean
  initial?: RiscDesign
  close(): void; studio: Studio; enterIde(): void; save(name: string, text: string): Promise<void>
}) {
  const { t, pick } = useLang()
  const modal = useRef<HTMLDialogElement>(null)
  const [design, change] = useState(() => initial ?? restore())
  const [selected, select] = useState(() => design.expectedOut!==undefined ? design.rules.length-1 : initial ? 0 : Math.min(3, design.rules.length - 1))
  const [built, setBuilt] = useState<ReturnType<typeof buildRisc>>()
  const [cursor, seek] = useState(0)
  const [routing, route] = useState(false)
  const [pipeline, showPipeline] = useState(false)
  const [performance,showPerformance]=useState(false)
  const [mini,showMini]=useState(false)
  const [pathCycle,setPathCycle]=useState<number>()
  const [notice, say] = useState('')
  const [comparison, compare] = useState<ReturnType<typeof compareRisc> | 'busy'>()
  const worker = useRef<Worker>()
  useEffect(() => () => worker.current?.terminate(), [])
  const mode = design.execution ?? 'single'
  const modes = {
    single: t('Один такт', 'Single cycle'),
    serial: t('Два такта', 'Two cycles'),
    pipeline: t('Конвейер', 'Pipeline'),
  }
  const hints = {
    single: t('Чтение и выполнение одной команды за такт.', 'Fetch and execute one instruction in a cycle.'),
    serial: t('Сначала читаем команду, на следующем такте выполняем её.', 'Fetch first, then execute on the next cycle.'),
    pipeline: t('Пока одна команда выполняется, ядро читает следующую. При переходе лишняя команда отбрасывается.', 'Fetch the next instruction during execution. Taken branches discard the sequential fetch.'),
  }
  function compareCores() {
    compare('busy')
    const instance = new ComparisonWorker()
    worker.current = instance
    instance.onmessage = ({ data }: MessageEvent<ReturnType<typeof compareRisc>>) => {
      if (worker.current === instance) compare(data)
      instance.terminate()
    }
    instance.onerror = () => {
      if (worker.current === instance) { compare(undefined); say(t('Не удалось сравнить ядра.', 'Could not compare cores.')) }
      instance.terminate()
    }
    instance.postMessage(design)
  }
  const { rules, program, width, registers, name } = design
  const rule = rules[selected], frame = built?.frames?.[cursor], previous = built?.frames?.[cursor - 1]
  const end = (built?.frames?.length ?? 1) - 1
  const actions: Record<RiscAction, string> = {
    alu: t('Вычисление', 'Arithmetic / logic'), imm: t('Константа', 'Immediate'),
    load: t('Чтение памяти', 'Load'), store: t('Запись в память', 'Store'),
    beq: t('Переход при равенстве', 'Branch if equal'), bne: t('Переход при неравенстве', 'Branch if unequal'),
    out: t('Вывод', 'Output'), halt: t('Остановка', 'Halt'),
  }
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  useEffect(() => { if (!initial) try { localStorage.setItem(key, JSON.stringify(design)) } catch { /* session only */ } }, [design, initial])
  function edit(patch: Partial<RiscDesign>) {
    worker.current?.terminate(); worker.current = undefined; compare(undefined)
    setBuilt(undefined); seek(0); say('')
    change({ ...design, ...patch })
  }
  function update(patch: Partial<RiscRule>) {
    edit({ rules: rules.map((r, i) => i === selected ? { ...r, ...patch } : r) })
  }
  function add() {
    let opcode = 1
    while (rules.some(r => r.opcode === opcode)) opcode++
    let n = 1
    while (rules.some(r => r.name.toUpperCase() === 'OP' + n)) n++
    edit({ rules: [...rules, { name: 'OP' + n, opcode, action: 'alu', operator: '^' }] })
    select(rules.length)
  }
  function run(step: boolean) {
    const next = built ?? buildRisc(design)
    setBuilt(next)
    const limit = (next.frames?.length ?? 1) - 1
    seek(step ? cursor >= limit ? 0 : cursor + 1 : limit)
  }
  const title = t('Своя архитектура', 'Custom architecture')
  const file = (name.trim() || 'core').replace(/[^a-z0-9_-]/gi, '_')
  return <dialog className="arch" ref={modal} aria-label={title} onCancel={e => {
    if (routing || pipeline || performance || mini) { e.preventDefault(); route(false); setPathCycle(undefined); showMini(false); showPipeline(false); showPerformance(false) } else close()
  }}>
    {mini ? <MiniLab design={design} close={()=>showMini(false)} apply={(next,result,cycle,inspect)=>{
      edit(next);setBuilt(result);seek(cycle);showMini(false)
      const current=result.frames[cycle].activity.rule
      if(current>=0)select(current)
      if(inspect){setPathCycle(cycle);route(true)}
    }}/> : performance ? <PerformanceLab design={design} close={()=>showPerformance(false)}/> :
    pipeline && built?.frames ? <PipelineLab design={design} hex={built.hex} rows={built.rows}
      close={()=>showPipeline(false)} open={(source,tests)=>{enterIde();studio.open({title:name+' · IF–WB',source,tests})}}/> :
    routing && built?.frames ? <Datapath design={design} original={built} selected={selected} initialCycle={pathCycle} cancel={() => {route(false);setPathCycle(undefined)}}
      apply={(draft,result,index,cycle) => {
        edit(draft); setBuilt(result); select(index); seek(cycle); route(false);setPathCycle(undefined)
      }}/> : <>
    <header><h2>{exercise?t('Учебная копия','Practice copy'):title}</h2>
      {exercise && <button data-testid="lab-return" onClick={close}>← {t('К заданию','Back to exercise')}</button>}
      <input aria-label={t('Название ядра', 'Core name')} value={name} maxLength={40} onChange={e => change({ ...design, name: e.target.value })}/>
      <span className="spring"/>
      <button data-testid="isa-performance" onClick={()=>{
        const run=built??buildRisc(design)
        setBuilt(run)
        if(run.frames) showPerformance(true)
      }}>{t('Производительность','Performance')}</button>
      <button data-testid="isa-five" onClick={()=>{
        const run=built??buildRisc(design)
        setBuilt(run)
        if(run.frames) showPipeline(true)
      }}>{t('5 стадий','5 stages')}</button>
      <button data-testid="isa-datapath" onClick={() => {
        const run = built ?? buildRisc(design)
        setBuilt(run)
        if (run.frames) route(true)
      }}>{t('Тракт данных','Datapath')}</button>
      <button data-testid="isa-save" onClick={() => void save(file + '.isa.json', JSON.stringify(design, null, 2))}>{t('Сохранить', 'Save')}</button>
      <label className="arch-import">{t('Загрузить', 'Load')}<input type="file" accept=".json" onChange={async e => {
        const input = e.currentTarget, f = input.files?.[0]
        if (!f) return
        input.value = ''
        try {
          if (f.size > 200000) throw Error()
          const value = JSON.parse(await f.text())
          if (!validShape(value)) throw Error()
          select(0); edit({ ...value, execution: value.execution ?? 'single' })
        } catch { say(t('Не удалось прочитать архитектуру .isa.json', 'Cannot read .isa.json architecture')) }
      }}/></label>
      <button aria-label={t('Закрыть', 'Close')} onClick={close}>×</button>
    </header>
    <div className="arch-grid">
      <section>
        <h3>01 · {t('Ядро', 'Core')}</h3>
        <div className="row">
          <label>{t('Данные', 'Data')}<select value={width} onChange={e => edit({ width: +e.target.value as 16 | 32 })}>
            <option value="16">16 bit</option><option value="32">32 bit</option>
          </select></label>
          <label>{t('Регистры', 'Registers')}<select value={registers} onChange={e => edit({ registers: +e.target.value as 4 | 8 | 16 })}>
            {[4, 8, 16].map(n => <option key={n}>{n}</option>)}
          </select></label>
        </div>
        <label>{t('Микроархитектура', 'Microarchitecture')}
          <select data-testid="isa-mode" value={mode} onChange={e => edit({ execution: e.target.value as RiscDesign['execution'] })}>
            {executionModes.map(id => <option key={id} value={id}>{modes[id]}</option>)}
          </select>
        </label>
        <p>{hints[mode]}</p>
        <h3>{t('Набор команд', 'Instruction set')}</h3>
        <div className="arch-rules">{rules.map((r, i) => <button key={i} data-testid={'isa-rule-' + i} aria-pressed={i === selected} onClick={() => select(i)}>
          <code>{r.opcode}</code> <b>{r.name || '—'}</b>
        </button>)}</div>
        <button disabled={rules.length >= 32} data-testid="isa-add" onClick={add}>{t('+ Команда', '+ Instruction')}</button>
      </section>
      <section>
        <h3>02 · {t('Что делает команда', 'Instruction behavior')}</h3>
        <div className="row">
          <label>{t('Имя', 'Name')}<input data-testid="isa-name" value={rule.name} maxLength={16} onChange={e => update({ name: e.target.value.toUpperCase() })}/></label>
          <label>{t('Код', 'Opcode')}<input data-testid="isa-opcode" type="number" min={1} max={255} value={rule.opcode || ''} onChange={e => update({ opcode: Math.trunc(+e.target.value) })}/></label>
        </div>
        <select aria-label={t('Действие', 'Action')} value={rule.action} onChange={e => update({ action: e.target.value as RiscAction, microcode:undefined, stages:undefined, writeback:undefined, operandB:undefined, operator: rule.operator ?? '+' })}>
          {Object.entries(actions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        {rule.stages || rule.microcode ? <div className="arch-formula">
          {(rule.microcode??rule.stages!).map((s,i)=><div key={i}>{rule.microcode?'µ':'Y'}{i+1} · {s.left} {s.op} {s.right}</div>)}
          <button onClick={()=>{const result=built??buildRisc(design);setBuilt(result);if(result.frames) route(true)}}>{t('Изменить связи','Edit wiring')}</button>
        </div> : rule.action === 'alu' && <div className="arch-formula">
          <span>{rule.writeback?'ALU':'rd'} ← (ra</span>
          <select aria-label={t('Операция', 'Operation')} value={rule.operator} onChange={e => update({ operator: e.target.value as RiscOperator })}>
            {operators.map(op => <option key={op}>{op}</option>)}
          </select>
          <select aria-label={t('Второй вход АЛУ','ALU input B')} data-testid="isa-input-b" value={rule.operandB??'rb'} onChange={e=>update({operandB:e.target.value as RiscRule['operandB']})}>
            <option value="rb">{t('rb · регистр','rb · register')}</option>
            <option value="imm">{t('imm · число','imm · number')}</option>
          </select><span>)</span>
          <select data-testid="isa-combine" aria-label={t('Старое значение rd', 'Previous rd')} value={rule.combine ?? ''} onChange={e => update({ combine: (e.target.value || undefined) as RiscOperator | undefined })}>
            <option value="">{t('Без rd', 'No rd')}</option>
            {operators.map(op => <option key={op} value={op}>{op} rd</option>)}
          </select>
        </div>}
        {rule.writeback && <WritebackSummary rule={rule}/>}
        <code>{rule.name} {instructionFormat(rule)}</code>
        <p>{rule.operandB==='imm'?t('В каждой строке с этой командой укажите число от −2048 до 2047 вместо второго входного регистра. Например, ','Use a number from −2048 to 2047 instead of the second input register on every use. Example, ')+rule.name+' r3, r1, 5':
          t('ra и rb — входы, rd — регистр результата. Код команды занимает первые 8 бит машинного слова.', 'ra and rb are inputs. rd holds the result. The opcode occupies the top 8 bits of the word.')}</p>
        <button className="link" disabled={rules.length < 2} onClick={() => { edit({ rules: rules.filter((_, i) => i !== selected) }); select(0) }}>{t('Удалить команду', 'Remove instruction')}</button>
        <div className="dp-line"><h3>03 · {t('Программа', 'Program')}</h3>
          <button data-testid="isa-mini" onClick={()=>showMini(true)}>Mini C →</button></div>
        <CodeEditor plain label="assembly" value={program} onChange={text => edit({ program: text })}
          marks={new Map(built?.line ? [[built.line, 'line-error']] : frame?.row ? [[frame.row.line, 'line-ran']] : [])}/>
        <details><summary>{t('Как писать программу', 'Assembly guide')}</summary>
          <p>{t('Регистр r0 всегда равен нулю. HALT останавливает ядро при декодировании и не входит в число выполненных команд.', 'r0 always reads zero. HALT stops at decode and does not count as a retired instruction.')}</p>
          <p>{t('Числа от −2048 до 2047. Метка — loop: в начале строки. Память содержит 64 слова, адрес равен ra + смещение по модулю 64. ST пишет rb, LD читает в rd. Завершите программу командой остановки.', 'Use −2048 to 2047. Define labels like loop: before an instruction. RAM has 64 words at (ra + offset) modulo 64. ST stores rb, LD loads rd. End with a halt.')}</p>
          {rules.map((r, i) => <div key={i}><code>{r.name} {instructionFormat(r)}</code></div>)}
        </details>
      </section>
      <section>
        <h3>04 · {t('Проверка ядра', 'Test core')}</h3>
        {design.expectedOut!==undefined&&<div className="row">
          <p data-testid="isa-target">{t('Ожидаемый OUT','Expected OUT')} · {design.expectedOut}
            {frame?.halted&&!frame.fault&&(frame.out===design.expectedOut?' ✓':' ×')}</p>
          <button onClick={()=>edit({expectedOut:undefined})}>{t('Снять условие','Clear target')}</button>
        </div>}
        {exercise ? <p>{t('Запустите программу из задания. Измените одну команду и сравните результаты. Чтобы оставить копию, сохраните её перед выходом.','Run the exercise program. Change one instruction and compare results. Save this copy before leaving to keep it.')}</p> :
          initial && <p>{t('Ваш регистр теперь r1. LI помещает второе число в r2 перед вычислением. Нажмите «Сравнить» и найдите 16 в OUT. Для сохранения изменений нажмите «Сохранить».', 'Your accumulator is now r1. LI loads the second number into r2 before arithmetic. Compare the cores and look for 16 in OUT. Use Save to keep changes.')}</p>}
        <div className="row">
          <button className="primary" data-testid="isa-run" onClick={() => run(false)}>{t('Запустить', 'Run')}</button>
          <button data-testid="isa-step" onClick={() => run(true)}>{frame && cursor === end ? t('Сначала', 'Restart') : t('Такт', 'Step')}</button>
          <button data-testid="isa-compare" disabled={comparison === 'busy'} onClick={() => {
            const result = built ?? buildRisc(design)
            setBuilt(result)
            if (result.frames) compareCores()
          }}>{comparison === 'busy' ? '…' : t('Сравнить', 'Compare')}</button>
        </div>
        {comparison && comparison !== 'busy' && <div className="isa-compare" data-testid="isa-comparison">
          <table><thead><tr><th>{t('Ядро', 'Core')}</th><th>{t('Такты', 'Cycles')}</th><th>{t('Сбросы', 'Flushes')}</th><th>OUT</th></tr></thead>
            <tbody>{comparison.results.map(row => <tr key={row.execution} data-current={row.execution === mode}>
              <td>{modes[row.execution]}</td><td>{row.cycles}</td><td>{row.discarded}</td>
              <td>{row.status === 'fault' ? t('Ошибка', 'Fault') : row.status === 'limit' ? t('Лимит', 'Limit') : row.out}</td>
            </tr>)}</tbody></table>
          <p>{comparison.match === undefined ? t('Не все ядра завершили программу.', 'Some runs did not finish.')
            : comparison.match ? t('Итог совпал · регистры, память и выход.', 'Final registers, memory and output match.')
            : t('Состояния ядер различаются.', 'Final states differ.')}</p>
          <small>{t('Сравниваем такты. Для оценки времени нужна частота каждого ядра.', 'Elapsed time also depends on each core’s clock frequency.')}</small>
        </div>}
        {notice && <p role="alert">{notice}</p>}
        {built?.error && <p role="alert">{built.line && '#' + built.line + ' · '}{pick(built.error)}</p>}
        {!built && <p>{program === seed.program && rules.some(r => r.name === 'MIX')
          ? t('Запустите пример. Затем у MIX замените «+ rd» на «− rd» и сравните результат. Вы меняете само устройство процессора.', 'Run the example. Change MIX from + rd to − rd and compare the output. This changes the hardware.')
          : t('Запустите программу или выполните один такт. История сохраняет до 256 тактов.', 'Run the program or step a clock. The trace holds up to 256 cycles.')}</p>}
        {frame && <>
          <div className="lab-board">
            <small>{frame.fault ? t('Ошибка команды', 'Instruction fault') : frame.halted ? t('Готово', 'Halted') : cursor === end ? t('Лимит тактов', 'Cycle limit') : t('Выполнение', 'Executing')}</small>
            <div className="lab-out">OUT <output data-testid="isa-out">{frame.out}</output></div>
            <div>PC {frame.pc} · {t('Выполнено', 'Retired')} {frame.retired}</div>
            <div className="isa-stage" data-testid="isa-fetch">
              <span>{t('Чтение', 'Fetch')}</span><b data-flush={frame.flush}>{frame.fetch === undefined ? '—' : frame.fetchRow?.text ?? '∅'}</b>
            </div>
            <div className="isa-stage" data-testid="isa-execute">
              <span>{t('Исполнение', 'Execute')}</span><b>{frame.valid ? frame.row?.text ?? '∅' : '—'}</b>
            </div>
            {frame.flush && <div className="isa-flush">{t('Переход · прочитанная команда будет отброшена.', 'Taken branch · fetched instruction will be discarded.')}</div>}
            {rules[frame.activity.rule]?.microcode && <code>µ{frame.activity.micro.step+1} · S = {frame.activity.micro.pulse.toString(2).padStart(4,'0')}</code>}
            <div>{frame.activity.micro.save?'T ← '+frame.activity.alu:frame.write ? 'r' + frame.rd + ' ← ' + frame.result : frame.store ? 'RAM[' + frame.address + '] ← ' + frame.data : frame.activity.paths.includes('operands')&&!frame.activity.enabled?t('Запись пропущена','Write skipped'):''}</div>
          </div>
          <label>{t('Такт', 'Cycle')} {cursor} / {end}
            <input type="range" min={0} max={end} value={cursor} onChange={e => seek(+e.target.value)}/>
          </label>
          {built?.frames?.some(f => f.flush) && <button data-testid="isa-flush" onClick={() => {
            const frames = built.frames!
            const next = frames.findIndex(f => f.flush && f.cycle > cursor)
            seek(next < 0 ? frames.findIndex(f => f.flush) : next)
          }}>{t('Показать сброс конвейера', 'Show pipeline flush')}</button>}
          <div className="arch-regs">{frame.regs.map((v, i) => <code key={i} data-changed={previous && previous.regs[i] !== v}>r{i} · {v}</code>)}</div>
          <details><summary>{t('Машинный код', 'Machine code')}</summary>
            {built?.rows?.map((row, i) => <button className="arch-word" key={i} aria-pressed={i === frame.pc} onClick={() => {
              const index = built.frames?.findIndex(f => f.pc === i) ?? -1
              if (index >= 0) seek(index)
            }}>{row.hex} · {row.text}</button>)}
          </details>
          <button data-testid="isa-open" onClick={() => {
            if (!built?.source) return
            enterIde(); studio.open({ title: name || title, source: built.source, tests: built.tests ?? '' })
          }}>{t('Открыть Verilog в IDE', 'Open Verilog in IDE')} →</button>
        </>}
      </section>
    </div>
    </>}
  </dialog>
}
