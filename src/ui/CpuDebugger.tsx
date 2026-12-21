import { useEffect, useMemo, useRef, useState } from 'react'
import { continueCpu, cpuSnapshot, tinyRom } from '../engine/cpuDebug'
import { formatSignal, type ClockCycleState } from '../types/netlist'
import { useLang } from './lang'
import type { Studio } from './useStudio'
import './cpuDebugger.css'

export default function CpuDebugger({ studio, jump, pause }: {
  studio: Studio; jump(index: number): void; pause(): void
}) {
  const { t } = useLang()
  const { frame, previous, cursor, frames, breakpoints, toggleBreakpoint, breakpoint } = studio
  const net = studio.compiled.netlist!
  const rom = useMemo(() => tinyRom(net), [net])
  const [memory, setMemory] = useState(false)
  const [decimal, setDecimal] = useState(false)
  const [limit, setLimit] = useState<ClockCycleState>()
  const current = useRef<HTMLButtonElement>(null)
  const state = frame!.state
  const { pc, tiny, program, registers, ram, halted, reset } = cpuSnapshot(net, state, previous?.state)
  const listing = tiny ? rom : program
  const end = cursor === frames.length - 1
  const stopped = end && (studio.fixed || halted || reset)
  const addr = (n: number) => tiny ? String(n).padStart(3, '0') : '0x' + n.toString(16).padStart(3, '0')
  useEffect(() => {
    const row = current.current, pane = row?.parentElement
    if (row && pane && (row.offsetTop < pane.scrollTop || row.offsetTop + row.offsetHeight > pane.scrollTop + pane.clientHeight))
      pane.scrollTop = row.offsetTop - pane.clientHeight / 2
  }, [pc])
  const run = () => {
    pause()
    const result = continueCpu(net, frames.map(f => f.state), cursor, breakpoints, studio.fixed)
    if (result.added.length) studio.appendClocks(result.added)
    else jump(result.cursor)
    setLimit(result.cursor - cursor === 256 ? result.added.at(-1) ?? frames[result.cursor]?.state : undefined)
  }
  const values = memory && ram.length ? ram : registers
  const display = (v: bigint, width: number) => decimal ? String(v) : formatSignal(v, width)
  return <section className="cpu-debug">
    <div className="cpu-controls">
      <strong>PC {addr(pc)}</strong>
      <button disabled={!cursor} onClick={() => jump(cursor - 1)}>← {t('Назад', 'Back')}</button>
      <button data-testid="cpu-step" disabled={stopped} onClick={() => {
        pause()
        if (!end) jump(cursor + 1)
        else studio.stepClock()
      }}>{t('Шаг', 'Step')} →</button>
      <button className="primary" data-testid="cpu-go" disabled={stopped} onClick={run}>▶ {t('Продолжить', 'Continue')}</button>
      <button disabled={!breakpoints.size} onClick={() => toggleBreakpoint()}>{t('Снять точки', 'Clear stops')} ({breakpoints.size})</button>
      <span role="status">{reset ? t('Включён reset', 'Reset active') : halted ? 'HALT' :
        breakpoint ? t('Точка останова', 'Breakpoint') : studio.fixed && end ? t('Конец записи', 'End of trace') :
        limit === state ? t('Лимит 256 шагов', '256-step limit') : t('Нажмите на команду для остановки перед ней', 'Click an instruction to break before it')}</span>
    </div>
    <div className="cpu-columns">
      <div className="cpu-list" aria-label={t('Инструкции', 'Instructions')}>
        {!listing.length && <p>{t('Память команд не распознана', 'Unrecognized instruction memory')}</p>}
        {listing.map(row => <button key={row.address} ref={row.address === pc ? current : undefined}
          aria-current={row.address === pc ? 'step' : undefined} aria-pressed={breakpoints.has(row.address)}
          data-pc={row.address} onClick={() => { pause(); toggleBreakpoint(row.address) }}>
          <i>{breakpoints.has(row.address) ? '●' : '○'}</i><span>{addr(row.address)}</span>
          <small>{row.word.toString(16).toUpperCase().padStart(tiny ? 4 : 8, '0')}</small>
          <b>{row.command}</b>
        </button>)}
      </div>
      <div className="cpu-data">
        <div>
          <button aria-pressed={!memory} onClick={() => setMemory(false)}>{t('Регистры', 'Registers')}</button>
          {!!ram.length && <button aria-pressed={memory} onClick={() => setMemory(true)}>RAM</button>}
          <button onClick={() => setDecimal(!decimal)} title={t('Сменить формат', 'Switch radix')}>{decimal ? 'DEC' : 'HEX'}</button>
        </div>
        <dl>{values.map(v => <div key={v.label} data-changed={v.changed}
          title={v.changed ? display(v.previous!, v.width) + ' → ' + display(v.value, v.width) : v.label}>
          <dt>{v.label}</dt><dd>{display(v.value, v.width)}</dd>
        </div>)}</dl>
      </div>
    </div>
  </section>
}
