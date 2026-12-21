import { useComplete, useCourse } from './courseProgress'
import { useEffect, useMemo, useRef, useState } from 'react'
import { argCount, commands, memoryCore, sample, storageBench } from '../../engine/memoryLab'
import type { AdderDesign, MemoryInstruction } from '../../types/netlist'
import { useLang } from '../lang'
import './aluChapter.css'
import './memoryChapter.css'


function Bank({ name, words, selected, previous, select }: {
  name: string; words: number[]; selected?: number; previous?: number[]; select?(index: number): void
}) {
  return <div className="mem-bank">{words.map((word, i) => {
    const label = name === 'Q' ? name : name === 'r' ? name + i : '[' + i + ']'
    const content = <><small>{label}</small><b>{word}</b></>
    return select ? <button key={i} data-testid={'cell-' + i} aria-pressed={i === selected} onClick={() => select(i)}>{content}</button>
      : <div key={i} data-changed={previous && previous[i] !== word}>{content}</div>
  })}</div>
}

function Storage({ stage, next }: { stage: number; next(): void }) {
  const { t } = useLang()
  const [bench] = useState(() => storageBench(stage))
  const [state, set] = useState(() => bench.inspect(0,0,false,false))
  const [log, record] = useState<typeof state[]>([])
  const { address, data, enabled, q } = state
  const prefix = stage === 1 ? 'r' : 'RAM'
  function change(addr = address, d = data, en = enabled, edge = false) {
    const reading = bench.inspect(addr,d,en,edge)
    set(reading)
    if (edge) record(old => [...old.slice(-3), reading])
  }
  const theory = [
    t('D — вход одного бита, Q — сохранённый бит. При EN = 1 нарастающий фронт копирует D в Q. При EN = 0 триггер удерживает Q.', 'D is a one-bit input. Q is the stored bit. With EN = 1 a rising edge copies D to Q. With EN = 0 the flip-flop holds Q.'),
    t('Четыре бита с общим разрешением записи образуют регистр. Здесь четыре регистра. Два бита адреса выбирают один из них для чтения и записи.', 'Four bits sharing a write enable form one register. Two address bits select one of four registers for reading and writing.'),
    t('Три бита адреса выбирают одно из восьми слов. Декодер направляет разрешение записи в выбранную ячейку. В этой памяти чтение происходит сразу, запись — по фронту.', 'Three address bits select one of eight words. The decoder routes write enable to one word. Here reads are immediate and writes occur on rising edges.'),
  ]
  const tasks = [
    t('Установите D = 1, включите EN и дайте такт. Затем выключите EN, верните D в 0 и дайте ещё один такт. Сохранится ли единица?', 'Set D to 1, enable EN and clock once. Turn EN off, set D to 0 and clock again. Does Q stay high?'),
    t('Запишите 9 в r2. Выключите EN и проверьте Q. Остальные регистры должны остаться нулевыми.', 'Write 9 to r2. Turn EN off and check Q. Leave all other registers at zero.'),
    t('Запишите 12 по адресу 101₂. Выключите EN и прочитайте эту ячейку. Все остальные слова должны быть нулевыми.', 'Write 12 to address 101₂. Turn EN off and read it. Leave all other words at zero.'),
  ]
  return <>
    <section>
      <p>{theory[stage]}</p>
      <div className="alu-task">{tasks[stage]}</div>
      {stage > 0 && <p>{t('Выберите ячейку справа или измените биты адреса.', 'Select a cell or toggle address bits.')}</p>}
      <div className="mem-inputs">
        {stage > 0 && <div>ADDR {address.toString(2).padStart(bench.addr,'0').split('').map((bit,i) =>
          <button key={i} aria-label={'ADDR ' + (bench.addr-1-i)} aria-pressed={bit === '1'} onClick={() => change(address ^ (1 << (bench.addr-1-i)))}>{bit}</button>)}</div>}
        <label>D <select data-testid="mem-d" value={data} onChange={e => change(address,+e.target.value)}>
          {Array.from({ length: 2 ** bench.bits }, (_,i) => <option key={i}>{i}</option>)}</select></label>
        <button data-testid="mem-en" aria-pressed={enabled} onClick={() => change(address,data,!enabled)}>EN · {Number(enabled)}</button>
      </div>
      <button className="primary" data-testid="mem-clock" onClick={() => change(address,data,enabled,true)}>↑ {t('Дать такт', 'Clock edge')} · {state.cycle}</button>
      {state.passed ? <button data-testid="mem-next" onClick={next}>{t('Готово · дальше', 'Passed · next')} →</button> :
        <p role="status">{stage > 0 && state.cells.some((v,i) => i !== bench.index && v !== 0) ?
          t('Лишняя запись. Запишите туда 0 или начните этап заново.', 'Unexpected write. Write zero there or restart the stage.') :
          enabled ? t('На следующем фронте запишется D.', 'The next rising edge writes D.') : t('Запись выключена. Q показывает сохранённое значение.', 'Write disabled. Q shows the stored value.')}</p>}
    </section>
    <section>
      <div className="alu-trace">
        <small>{stage === 0 ? 'D → Q' : prefix + ' · ' + bench.depth + ' × 4 bit'}</small>
        <Bank name={stage ? prefix : 'Q'} words={state.cells} selected={address} select={stage ? i => change(i) : undefined}/>
        <output data-testid="mem-q">Q = {q} · {q.toString(2).padStart(bench.bits,'0')}₂</output>
      </div>
      <h3>{t('После каждого фронта', 'After each edge')}</h3>
      <table><thead><tr>{['↑', ...(stage ? ['ADDR'] : []),'D','EN','Q'].map(k => <th key={k}>{k}</th>)}</tr></thead>
        <tbody>{log.map(r => <tr key={r.cycle}><td>{r.cycle}</td>{stage > 0 && <td>{r.address}</td>}<td>{r.data}</td><td>{Number(r.enabled)}</td><td>{r.q}</td></tr>)}</tbody></table>
      {!log.length && <p>{t('Здесь появятся последние четыре такта.', 'The last four edges will appear here.')}</p>}
    </section>
  </>
}

function Program({ gates, program, edit, open, next }: {
  next(): void
  gates?: AdderDesign; program: MemoryInstruction[]; edit(rows: MemoryInstruction[]): void
  open(source: string, tests: string): void
}) {
  const { t } = useLang()
  const [cursor, seek] = useState(0)
  const core = useMemo(() => memoryCore(program,gates), [program,gates])
  const frame = core.frames[cursor], prev = core.frames[cursor-1]
  const error = core.checks.findIndex((pass,i) => i < cursor && !pass)
  const goals = ['LI r0 ← 5','LI r1 ← 7','ADD r0 ← r0 + r1','ST r0 → RAM[5]','LD RAM[5] → r3']
  useComplete('memory', frame.halted && error < 0)
  function change(index: number, patch: Partial<MemoryInstruction>) {
    const row = { ...program[index], ...patch }
    if (row.arg >= argCount(row.op)) row.arg = 0
    seek(0)
    edit(program.map((item,i) => index === i ? row : item))
  }
  return <>
    <section>
      <h3>{t('Почему на выходе нет 12?', 'Why is 12 missing from OUT?')}</h3>
      <p>{t('Загрузите 5 и 7, сложите их в r0, сохраните сумму в RAM[5] и прочитайте её в r3. Найдите ошибку в программе. Изменение команды начинает запуск заново.', 'Load 5 and 7, add into r0, store in RAM[5] and load into r3. Find the bug. Edits restart execution.')}</p>
      <div className="mem-code">{program.map(({op,reg,arg},i) => <div key={i} data-next={frame.pc === i}>
        <span>{i}</span>
        <select aria-label={'OP ' + i} value={op} onChange={e => change(i,{ op:e.target.value as MemoryInstruction['op'] })}>{commands.map(cmd => <option key={cmd}>{cmd}</option>)}</select>
        <select aria-label={'REG ' + i} value={reg} onChange={e => change(i,{ reg:+e.target.value })}>{[0,1,2,3].map(n => <option key={n} value={n}>r{n}</option>)}</select>
        <select aria-label={'ARG ' + i} data-testid={'mem-arg-' + i} value={arg} onChange={e => change(i,{ arg:+e.target.value })}>
          {Array.from({ length: argCount(op) }, (_,n) => <option key={n} value={n}>{op === 'LI' ? n : op === 'ST' || op === 'LD' ? 'RAM['+n+']' : 'r'+n}</option>)}</select>
        <b>{i < cursor ? core.checks[i] ? '✓' : '×' : ''}</b>
      </div>)}</div>
      <div className="row">
        <button disabled={!cursor} onClick={() => seek(cursor-1)}>← {t('Назад', 'Back')}</button>
        <button data-testid="mem-step" disabled={frame.halted} onClick={() => seek(cursor+1)}>{t('Такт', 'Step')} →</button>
        <button className="primary" data-testid="mem-run" onClick={() => seek(frame.halted ? 0 : program.length)}>{frame.halted ? t('Сначала', 'Restart') : t('До конца', 'Finish run')}</button>
      </div>
      <p>{core.custom ? t('Подключена ваша ALU из главы 2.', 'Using your chapter 2 ALU.') : t('Используется готовая ALU. Соберите свою в главе 2.', 'Using the reference ALU. Build your own in chapter 2.')}</p>
      <details><summary>{t('Как читать команды', 'Reading instructions')}</summary>
        {t('LI записывает число. ST копирует регистр в память, LD — обратно. ALU читает два регистра и заменяет первый результатом. Здесь r0 доступен для записи. Вычисления ограничены четырьмя битами.', 'LI writes a number. ST copies a register to RAM and LD reads it back. ALU operations replace the first register with the result. r0 is writable here. Results use four bits.')}</details>
    </section>
    <section>
      <div className="alu-trace">
        <small>PC {frame.pc} · {frame.path}{!frame.halted && ' · ' + frame.value}</small>
        <Bank name="r" words={frame.regs} previous={prev?.regs}/>
        <small>RAM · 8 × 4 bit</small>
        <Bank name="RAM" words={frame.ram} previous={prev?.ram}/>
        <output data-testid="mem-out">OUT · r3 = {frame.out}</output>
      </div>
      {prev && <code>↑ {cursor} · {prev.path} · {prev.value}</code>}
      {error >= 0 ? <div className="alu-task" role="status">{t('Первое расхождение на такте ', 'First mismatch at cycle ')}{error+1}
        <code>{core.frames[error].path} · {core.frames[error].value}</code>
        <b>{t('Цель', 'Goal')} · {goals[error]}</b>
        <button onClick={() => seek(error)}>{t('К моменту перед записью', 'Inspect before the edge')}</button></div>
        : frame.halted && <><p role="status">{t('Все пять команд прошли проверку. Сумма вернулась из памяти в r3.', 'All five checks passed. The sum returned from RAM into r3.')}</p>
          <button className="primary" data-testid="mem-open" onClick={() => open(core.source,core.tests)}>{t('Открыть ядро и тест в IDE', 'Open core and test in IDE')} →</button>
          <button data-testid="mem-control" onClick={next}>{t('Глава 4 · Управление', 'Chapter 4 · Control')} →</button></>}
    </section>
  </>
}

export default function MemoryChapter({ gates, close, open, next }: {
  next(): void
  gates?: AdderDesign; close(): void; open(source: string, tests: string): void
}) {
  const { t } = useLang()
  const { course, patch } = useCourse()
  const modal = useRef<HTMLDialogElement>(null)
  const [{stage,program}, save] = useState(course.memory)
  const [generation, reset] = useState(0)
  const titles = [t('D-триггер', 'D flip-flop'), t('Регистры', 'Registers'), 'RAM', t('Программа', 'Program')]
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  useEffect(() => patch({memory:{stage,program}}), [patch,stage,program])
  return <dialog ref={modal} className="alu-course memory-course" aria-labelledby="mem-title" onCancel={close}>
    <header><h2 id="mem-title">{t('Глава 3 · Память и регистры', 'Chapter 3 · Memory and registers')}</h2>
      <button onClick={() => { reset(generation+1); if (stage === 3) save({stage,program:sample}) }}>{t('Заново', 'Restart stage')}</button>
      <button onClick={close} aria-label={t('Закрыть','Close')}>×</button></header>
    <nav>{titles.map((title,i) => <button key={i} disabled={i>stage} aria-current={i === stage ? 'step' : undefined} onClick={() => save({stage:i,program})}>{i+1} · {title}</button>)}</nav>
    <div className="alu-columns" key={stage + '-' + generation}>
      {stage < 3 ? <Storage stage={stage} next={() => save({stage:stage+1,program})}/> :
        <Program gates={gates} program={program} edit={rows => save({stage,program:rows})} open={open} next={next}/>}
    </div>
  </dialog>
}
