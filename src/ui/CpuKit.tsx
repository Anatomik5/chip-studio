import { useEffect, useMemo, useRef, useState } from 'react'
import { buildKit, operations, sockets, starterKit, validKit } from '../engine/cpuKit'
import type { KitDesign, KitBlock, KitInstruction, RiscDesign } from '../types/netlist'
import { useCourse } from './guide/courseProgress'
import { CoreChapter } from './guide/CoreChapter'
import { firstCore } from '../engine/firstCore'
import type { Studio } from './useStudio'
import { useLang } from './lang'
import './cpuKit.css'

const key = 'chip-kit-1'
function restore(): KitDesign {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (validKit(saved)) return saved
  } catch { /* no local draft */ }
  return starterKit
}

export default function CpuKit({ studio, close, enterIde, transfer, nextChapter }: { studio: Studio; close(): void; enterIde(): void; transfer?(core: RiscDesign): void; nextChapter?(): void }) {
  const { t, pick } = useLang()
  const modal = useRef<HTMLDialogElement>(null)
  const { course, patch } = useCourse()
  const [initial] = useState(() => transfer ? course.kit : { design: restore(), stage: 0, cursor: 0 })
  const [stage, setStage] = useState(initial.stage)
  const [design, change] = useState(initial.design)
  const [cursor, seek] = useState(initial.cursor)
  const [playing, play] = useState(false)
  const locked = playing || (!!transfer && stage !== 3)
  const [hint, say] = useState('')
  const [selected, select] = useState<KitBlock>()
  const { blocks, width, program } = design
  const { compiled, frames, source, tests } = useMemo(() => buildKit(design), [design])
  const current = frames?.[cursor], last = frames?.[cursor - 1]
  const has = (id: KitBlock) => blocks.includes(id)
  const names = { pc: t('Счётчик', 'Counter'), rom: t('Программа', 'Program'), alu: t('Вычислитель', 'Calculator'), acc: t('Регистр', 'Register') }
  const clues = {
    pc: t('Выбирает номер следующей команды.', 'Selects the next instruction.'),
    rom: t('Хранит команды и выдаёт одну по её номеру.', 'Stores instructions and returns the selected one.'),
    alu: t('Выполняет действие над числами.', 'Performs the arithmetic or logic operation.'),
    acc: t('Запоминает результат для следующей команды.', 'Keeps the result for the next instruction.'),
  }
  const labels = { load: t('Записать', 'Load'), add: t('Прибавить', 'Add'), sub: t('Вычесть', 'Subtract'), xor: t('Исключающее ИЛИ', 'Exclusive OR') }
  const title = t('Мой первый процессор', 'My first CPU')
  const expected = sockets.find(id => !has(id))
  const finished = !!current?.halted
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  useEffect(() => { try {
    if (transfer) patch({kit:{ design, stage, cursor }})
    else localStorage.setItem(key, JSON.stringify(design))
  } catch { /* session only */ } }, [design, stage, cursor, !!transfer, patch])
  useEffect(() => {
    if (!playing || !current || finished) return
    const id = setTimeout(() => {
      seek(cursor + 1)
      if (frames?.[cursor + 1]?.halted) play(false)
    }, 1000)
    return () => clearTimeout(id)
  }, [playing, current, finished, cursor, frames])
  useEffect(() => {
    const pause = () => { if (document.hidden) play(false) }
    document.addEventListener('visibilitychange', pause)
    return () => document.removeEventListener('visibilitychange', pause)
  }, [])
  function edit(patch: Partial<KitDesign>) {
    play(false); seek(0); select(undefined); say('')
    change({ ...design, ...patch })
  }
  function place(socket: KitBlock, block = selected) {
    if (!block) return say(t('Сначала выберите блок', 'First choose') + ' «' + names[socket] + '».')
    if (block !== socket) return say(t('Найдите место для блока', 'Find the socket for') + ' «' + names[block] + '». ' + clues[block])
    if (!has(block)) edit({ blocks: [...blocks, block] })
  }
  function update(i: number, patch: Partial<KitInstruction>) {
    edit({ program: program.map((cmd, j) => i === j ? { ...cmd, ...patch } : cmd) })
  }
  const step = last && program[last.pc]
  const symbol = { load: '', add: '+', sub: '−', xor: 'XOR' }
  const equation = last && step && current && (step.op === 'load' ? labels.load + ' ' + current.out :
    last.out + ' ' + symbol[step.op] + ' ' + step.value + ' → ' + current.out)
  const next = current && program[current.pc]
  const values = { pc: current?.pc, rom: next ? labels[next.op] + ' ' + next.value : current && 'STOP', alu: finished ? '—' : current?.result, acc: current?.out }
  const captions = { pc: t('Адрес', 'Address'), rom: t('Команда', 'Instruction'), alu: t('Следующее число', 'Next value'), acc: t('Сейчас хранит', 'Stored value') }
  return <dialog ref={modal} className="kit" aria-label={title} onCancel={close}>
    <header><h2>{title}</h2><button aria-label={t('Закрыть', 'Close')} onClick={close}>×</button></header>
    <div className="kit-layout">
      <section>
        <div className="kit-title"><h3>{t('Соберите схему', 'Build the circuit')} · {blocks.length}/4</h3>
          <select aria-label={t('Разрядность', 'Width')} data-testid="kit-width" disabled={playing || (!!transfer && stage !== 2)} value={width} onChange={e => edit({ width: +e.target.value as 4 | 8 })}>
            {[4, 8].map(n => <option value={n} key={n}>{n} {t('бит', 'bit')}</option>)}
          </select>
        </div>
        {transfer && <CoreChapter stage={stage} frames={frames} design={design} cursor={cursor} playing={playing}
          advance={(n, draft) => { setStage(n); edit(draft) }} transfer={transfer} nextChapter={nextChapter} />}
        {expected && <div className="kit-tray">{sockets.filter(id => !has(id)).map(id => <button key={id}
          draggable aria-pressed={selected === id} data-testid={'part-' + id}
          onDragStart={e => { e.dataTransfer.setData('text/plain', id); select(id); say('') }}
          onClick={() => { select(id); say('') }}>{names[id]}</button>)}</div>}
        <p role="status">{hint || (expected ? selected ? clues[selected] + ' ' + t('Нажмите на подсвеченное место.', 'Click the highlighted socket.')
          : t('Перетащите блок на плату или выберите его и нажмите на нужное место.', 'Drag a block onto the board or select it and click its socket.')
          : t('Все блоки соединены. Нажмите на блок, чтобы узнать его роль.', 'All blocks connected. Click a block to see its job.'))}</p>
        <div className="kit-board">
          {sockets.map((id, i) => <button key={id} data-testid={'socket-' + id} className={'socket ' + id}
            data-filled={has(id)} data-target={selected === id}
            onClick={() => has(id) ? say(names[id] + ' · ' + clues[id]) : place(id)}
            onDragOver={e => e.preventDefault()} onDrop={e => {
              e.preventDefault()
              const block = sockets.find(b => b === e.dataTransfer.getData('text/plain'))
              if (block && !has(id)) place(id, block)
            }}>
            <small>{current ? captions[id] : has(id) ? id.toUpperCase() : '0' + (i + 1)}</small>
            <b>{names[id]}</b>
            <strong>{has(id) ? values[id] ?? '✓' : '+'}</strong>
          </button>)}
          <span className="kit-wire address" data-connected={has('pc') && has('rom')}>→</span>
          <span className="kit-wire command" data-connected={has('rom') && has('alu')}>↓</span>
          <span className="kit-wire feedback" data-connected={has('alu') && has('acc')}>⇄</span>
        </div>
        <div className="kit-title">
          <span>{t('Регистр хранит числа от 0 до', 'Register range from 0 to')} {width === 4 ? 15 : 255}</span>
          {transfer && stage > 0 ? <button disabled={playing} onClick={() => { setStage(0); edit(firstCore) }}>{t('Заново с первого этапа', 'Restart lab')}</button>
            : <button disabled={!blocks.length || playing} onClick={() => edit({ blocks: blocks.slice(0, -1) })}>{t('Убрать последний блок', 'Undo placement')}</button>}
        </div>
      </section>
      <section>
        <h3>{t('Программа', 'Program')}</h3>
        <p>{t('Одна команда за такт. Выберите действие и число.', 'One instruction per clock. Pick an action and a number.')}</p>
        <div className="kit-list">{program.map((cmd, i) => <div key={i} data-next={!finished && current?.pc === i}>
          <span>{i}</span>
          <select data-testid={'operation-' + i} aria-label={t('Команда ', 'Instruction ') + i} disabled={locked} value={cmd.op} onChange={e => update(i, { op: e.target.value as KitInstruction['op'] })}>
            {operations.map(op => <option key={op} value={op}>{labels[op]}</option>)}
          </select>
          <select aria-label={t('Число ', 'Operand ') + i} data-testid={'operand-' + i} disabled={locked} value={cmd.value} onChange={e => update(i, { value: +e.target.value })}>
            {Array.from({ length: 16 }, (_, n) => <option key={n}>{n}</option>)}
          </select>
          {!transfer && <button aria-label={t('Удалить команду ', 'Remove instruction ') + i} disabled={playing || program.length === 1} onClick={() => edit({ program: program.filter((_, n) => n !== i) })}>×</button>}
        </div>)}</div>
        {!transfer && <button disabled={playing || program.length >= 8} onClick={() => edit({ program: [...program, { op: 'add', value: 1 }] })}>{t('+ Команда', '+ Instruction')}</button>}
        <div className="kit-result" role="status">
          <small>{finished ? t('Готово', 'Complete') : t('Такт', 'Cycle')} · {cursor}/{program.length}</small>
          <output data-testid="kit-result">{equation || (current ? t('Готов к запуску', 'Ready to run') : t('Соберите четыре блока', 'Place all four blocks'))}</output>
          {last?.wrapped && <p>{t('Число вышло за границы регистра. Сохранились только младшие биты.', 'The result exceeded the register range. Only the low bits were kept.')}</p>}
          {!compiled.ok && compiled.diagnostics[0] && <p>{pick(compiled.diagnostics[0].message)}</p>}
        </div>
        {(!transfer || stage > 0) && <div className="row">
          <button className="primary" data-testid="kit-run" disabled={!current} onClick={() => { if (finished) seek(0); play(!playing) }}>
            {playing ? t('Пауза', 'Pause') : finished ? t('Повторить', 'Replay') : t('Запустить', 'Run')}</button>
          <button data-testid="kit-step" disabled={!current || finished || playing} onClick={() => seek(cursor + 1)}>{t('Шаг', 'Step')} →</button>
          <button disabled={!cursor && !playing} onClick={() => { play(false); seek(0) }}>{t('Сначала', 'Restart')}</button>
        </div>}
        {current && !finished && transfer && stage > 0 && <div className="chapter">
          <small>{t('Команда в памяти', 'Instruction in memory')} · PC {current.pc}</small>
          <code><b>{current.instr.toString(2).padStart(6, '0').slice(0, 2)}</b> {current.instr.toString(2).padStart(6, '0').slice(2)}</code>
          <p>{t('Первые два бита выбирают действие, остальные четыре задают число.', 'The first two bits select the operation. The other four encode the number.')}</p>
        </div>}
        {frames && tests && (!transfer || stage === 3) && <button data-testid="kit-open" disabled={playing} onClick={() => {
          enterIde()
          studio.open({ title, source, tests })
        }}>{t('Открыть схему и код в IDE', 'Open circuit and code in IDE')} →</button>}
      </section>
    </div>
  </dialog>
}
