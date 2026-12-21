import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { readSignal } from '../engine/simulator'
import { toVcd } from '../engine/debug'
import { formatSignal, type NamedSignal, type Netlist } from '../types/netlist'
import { useLang } from './lang'
import type { Frame } from './useStudio'

const HEIGHT = 30
const zoomLevels = [22, 46, 80, 128]
type Props = {
  netlist: Netlist; frames: Frame[]; cursor: number; onCursor(index: number): void
  onVcd(text: string): void; onInspect(signal: NamedSignal): void; active: boolean
}

export default function Waveforms({ netlist, frames, cursor, onCursor, onVcd, onInspect, active }: Props) {
  const { t } = useLang(), [extra, setExtra] = useState<string[]>([]), [hidden, setHidden] = useState<string[]>([])
  const all = useMemo(() => Object.values(netlist.signals).filter(s => s.kind !== 'memory' && s.name !== netlist.clock), [netlist])
  const standard = useMemo(() => all.filter(s => !s.aliasOf && (s.kind === 'register' || (s.path === '' && s.kind !== 'wire'))).slice(0, 14).map(s => s.name), [all])
  const shown = [...new Set([...standard, ...extra])].filter(n => !hidden.includes(n) && netlist.signals[n]), others = all.filter(s => !shown.includes(s.name))
  const [zoom, setZoom] = useState(1), [base, setBase] = useState('hex')
  const [anchor, setAnchor] = useState<Frame>(), [left, setLeft] = useState(0)
  const scroll = useRef<HTMLDivElement>(null)
  const index = anchor ? frames.indexOf(anchor) : -1, pinned = index >= 0
  const COLUMN = zoomLevels[zoom], position = cursor * COLUMN
  // Render only the part near the viewport, while keeping the full scroll range.
  const offset = Math.max(0, Math.min(frames.length - 1, Math.floor(left / COLUMN) - 24))
  const visible = frames.slice(offset, offset + 400)
  const height = (shown.length + Number(!!netlist.clock)) * HEIGHT + 22
  const current = frames[cursor].state
  useLayoutEffect(() => {
    const el = scroll.current
    if (!active || !el) return
    if (position < el.scrollLeft || position + COLUMN > el.scrollLeft + el.clientWidth)
      el.scrollLeft = Math.max(0, position - el.clientWidth / 2)
    setLeft(el.scrollLeft)
  }, [position, COLUMN, active, frames.length])
  const display = (v: bigint, width: number) => base === 'hex' ? formatSignal(v,width) :
    base === 'bin' ? v.toString(2).padStart(width,'0') : String(base === 'signed' ? BigInt.asIntN(width,v) : v)
  const fit = (s: string, room: number) => {
    const n = Math.floor((room - 8) / 7)
    if (s.length <= n) return s
    const short = s.replace(/^0x/, '').replace(/^0+(?=.)/,'')
    return short.length <= n ? short : n < 3 ? '…' : '…' + short.slice(1-n)
  }
  const go = (i: number) => onCursor(Math.min(frames.length-1, Math.max(0,i)))
  return <>
    <div className="scope-tools">
      <button aria-pressed={pinned} data-testid="pin" onClick={() => setAnchor(pinned ? undefined : frames[cursor])}>
        {pinned ? 'A · ' + anchor!.state.cycle + ' ×' : t('Закрепить A','Pin A')}
      </button>
      {pinned && <button onClick={() => go(index)}>{t('К A','Go to A')}</button>}
      <b>{pinned ? 'B · ' : t('Такт ', 'Cycle ')}{current.cycle}</b>
      {pinned && <strong data-testid="delta">Δ {current.cycle - anchor!.state.cycle} {t('такт.','cycles')}</strong>}
      <select aria-label={t('Формат значений','Value format')} value={base} onChange={e => setBase(e.target.value)}>
        <option value="hex">HEX</option><option value="dec">DEC</option><option value="signed">± DEC</option><option value="bin">BIN</option>
      </select>
      <button disabled={!zoom} aria-label={t('Уменьшить','Zoom out')} onClick={() => setZoom(zoom-1)}>−</button>
      <button disabled={zoom === zoomLevels.length-1} aria-label={t('Увеличить','Zoom in')} onClick={() => setZoom(zoom+1)}>+</button>
      <span>{pinned ? t('Выберите столбец B. Цветом отмечены различия.', 'Pick column B. Differences are highlighted.') : t('Закрепите A и выберите другой такт для сравнения.', 'Pin A and choose another cycle to compare.')}</span>
      <button className="save-wave" title={t('Вся запись выбранных сигналов, время условное','All recorded samples of displayed signals, illustrative time')} onClick={() => onVcd(toVcd(netlist, frames, shown))}>↓ VCD</button>
    </div>
    <div className="waves">
    <div className="wave-names">
      {netlist.clock && <div className="wave-name clock">{netlist.clock}</div>}
      {shown.map(name => {
        const s = netlist.signals[name], value = display(readSignal(netlist,current,name)!,s.width)
        const old = pinned ? display(readSignal(netlist,anchor!.state,name)!,s.width) : value
        const pair = old === value ? value : old + ' → ' + value
        return <div key={name} data-signal={name} className={'wave-name' + (old !== value ? ' changed' : '')}>
          <button className="inspect-wave" title={name + ' · ' + t('Показать в коде и на схеме','Show in code and schematic')} onClick={() => onInspect(s)}>{name}</button>
          <span title={name + ' · ' + pair}>{pair}</span>
          <button className="icon" aria-label={t(`Убрать ${name}`, `Remove ${name}`)} onClick={() => { setHidden(h => [...h, name]); setExtra(e => e.filter(x => x !== name)) }}>×</button>
        </div>
      })}
      {others.length > 0 && <select value="" aria-label={t('Добавить сигнал', 'Add a signal')} onChange={e => { const name = e.target.value; setHidden(h => h.filter(x => x !== name)); if (!standard.includes(name)) setExtra(x => [...x, name]) }}><option value="">{t('+ сигнал', '+ signal')}</option>{others.map(s => <option key={s.name}>{s.name}</option>)}</select>}
    </div>
    <div className="wave-scroll" ref={scroll} onScroll={e => setLeft(e.currentTarget.scrollLeft)} tabIndex={0}
      aria-label={t('Стрелки для перемещения по записи','Use arrow keys to navigate history')}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
          e.preventDefault()
          go(e.key === 'Home' ? 0 : e.key === 'End' ? frames.length-1 : cursor + (e.key === 'ArrowLeft' ? -1 : 1))
        }
      }}>
      <svg width={frames.length * COLUMN} height={height} onClick={e => { scroll.current?.focus({preventScroll:true}); go(Math.floor((e.clientX-e.currentTarget.getBoundingClientRect().left)/COLUMN)) }} role="img" aria-label={t('Временная диаграмма','Timing diagram')}>
        <g transform={`translate(${offset*COLUMN} 0)`}>
        {visible.map((_,i) => <path key={i} d={`M${i*COLUMN} 0v${height}`} stroke="var(--line)" strokeDasharray="2 4"/>)}
        {pinned && <rect x={(index-offset)*COLUMN} y="0" width={COLUMN} height={height} fill="var(--clock-soft)"/>}
        <rect className="wave-cursor" x={(cursor - offset) * COLUMN} width={COLUMN} y={0} height="100%" />
        {netlist.clock && <path className="wave-line clock" d={visible.map((f, i) => { const x = i * COLUMN; return f.cause === 'clock' ? `M${x} 25 V7 H${x + COLUMN / 2} V25 H${x + COLUMN}` : `M${x} 25 H${x + COLUMN}` }).join(' ')} />}
        {shown.map((name, row) => {
          const signal = netlist.signals[name], top = (row + (netlist.clock ? 1 : 0)) * HEIGHT, values = visible.map(f => readSignal(netlist, f.state, name) ?? 0n)
          if (signal.width === 1) return <path key={name} className="wave-line" d={values.map((v, i) => `${i ? 'L' : 'M'}${i * COLUMN} ${top + (v ? 7 : 25)} H${(i + 1) * COLUMN}`).join(' ')} />
          const runs: { from: number; to: number; value: bigint }[] = []
          values.forEach((value, i) => { const last = runs[runs.length - 1]; if (last && last.value === value) last.to = i + 1; else runs.push({ from: i, to: i + 1, value }) })
          return <g key={name}>{runs.map(run => { const a = run.from * COLUMN, b = run.to * COLUMN; return <g key={run.from}><title>{name} · {display(run.value,signal.width)}</title><path className="wave-bus" d={`M${a} ${top + 16} L${a + 4} ${top + 7} H${b - 4} L${b} ${top + 16} L${b - 4} ${top + 25} H${a + 4} Z`} /><text x={(a + b) / 2} y={top + 20} textAnchor="middle">{fit(display(run.value, signal.width), b - a)}</text></g> })}</g>
        })}
        {visible.map((f, i) => (zoom > 0 || i % 4 === 0 || cursor === offset+i) && <text key={i} className="wave-cycle" x={i * COLUMN + COLUMN / 2} y={(shown.length + (netlist.clock ? 1 : 0)) * HEIGHT + 13} textAnchor="middle">{offset+i === cursor && pinned ? 'B' : offset+i === index ? 'A' : f.state.cycle}</text>)}

        </g>
      </svg>
    </div>
    </div>
  </>
}
