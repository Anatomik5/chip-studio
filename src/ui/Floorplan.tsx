import { useMemo } from 'react'
import type { Block } from '../engine/analysis'
import { treemap, type Rect } from '../engine/chip'
import type { Netlist } from '../types/netlist'
import { useLang } from './lang'

const SIZE = 560, EDGE = 62, DIE: Rect = { x: EDGE, y: EDGE, w: SIZE - 2 * EDGE, h: SIZE - 2 * EDGE }

/** The design as a chip: pins around the package, blocks sized by estimated area, optionally glowing with activity. */
export default function Floorplan({ netlist, blocks, path, onPath, activeNodes, marked, onSelect }: { netlist: Netlist; blocks: Block[]; path: string; onPath(path: string): void; activeNodes?: Set<string>; marked?: Set<string>; onSelect?(block: Block): void }) {
  const { t } = useLang(), placed = useMemo(() => treemap(blocks.map(block => ({ block, weight: Math.max(block.gates, 1) })), { x: DIE.x + 8, y: DIE.y + 8, w: DIE.w - 16, h: DIE.h - 16 }).map(p => ({ block: p.item.block, rect: p.rect })), [blocks]), total = blocks.reduce((s, b) => s + b.gates, 0)
  const pins = Object.values(netlist.signals).filter(s => s.path === '' && (s.kind === 'input' || s.kind === 'output')), inputs = pins.filter(p => p.kind === 'input'), outputs = pins.filter(p => p.kind === 'output')
  const crumbs = path ? path.split('.') : []
  return <div className="floorplan">
    <nav className="crumbs"><button disabled={!path} onClick={() => onPath('')}>{netlist.name}</button>{crumbs.map((name, i) => <button key={i} disabled={i === crumbs.length - 1} onClick={() => onPath(crumbs.slice(0, i + 1).join('.'))}>{name}</button>)}</nav>
    <svg viewBox={`-74 20 ${SIZE + 148} ${SIZE - 40}`} role="img" aria-label={t('План кристалла', 'Chip floorplan')}>
      <defs><pattern id="rows" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 5.5H6" stroke="#fff" strokeOpacity=".16" /></pattern></defs>
      <rect className="package" x="34" y="34" width={SIZE - 68} height={SIZE - 68} rx="10" /><circle className="pin-one" cx="49" cy="49" r="5" />
      {[inputs, outputs].map((list, side) => list.map((pin, i) => {
        const y = EDGE + ((i + 0.5) * DIE.h) / list.length, x = side ? SIZE - 34 : 12
        return <g key={pin.name} className="chip-pin"><rect x={x} y={y - 5} width="22" height="10" /><path d={side ? `M${DIE.x + DIE.w} ${y}H${x}` : `M${x + 22} ${y}H${DIE.x}`} /><text x={side ? SIZE - 6 : 6} y={y + 4} textAnchor={side ? 'start' : 'end'}>{pin.name}{pin.width > 1 ? `[${pin.width}]` : ''}</text></g>
      }))}
      <rect className="die" x={DIE.x} y={DIE.y} width={DIE.w} height={DIE.h} rx="3" />
      {placed.map(({ block, rect }) => {
        const active = activeNodes && block.nodeIds.some(id => activeNodes.has(id)), hot = marked && block.nodeIds.some(id => marked.has(id)), share = Math.round((block.gates / total) * 100), inner = { x: rect.x + 2, y: rect.y + 2, w: Math.max(1, rect.w - 4), h: Math.max(1, rect.h - 4) }
        const room = Math.floor((inner.w - 10) / 7.6), choose = () => block.kind === 'module' ? onPath(block.path) : onSelect?.(block)
        return <g key={block.id} className={`block block-${block.kind} ${active ? 'is-active' : ''} ${hot ? 'is-hot' : ''}`} tabIndex={0} role="button" onClick={choose} onKeyDown={e => { if (e.key === 'Enter') choose() }}>
          <title>{`${block.label}: ${Math.round(block.gates)} GE, ${share}%`}</title><rect {...{ x: inner.x, y: inner.y, width: inner.w, height: inner.h }} /><rect x={inner.x} y={inner.y} width={inner.w} height={inner.h} fill="url(#rows)" pointerEvents="none" />
          {inner.h > 18 && room >= 2 && <text x={inner.x + 6} y={inner.y + 16}>{block.label.length > room ? `${block.label.slice(0, room - 1)}…` : block.label}</text>}{inner.h > 36 && room >= 4 && <text className="share" x={inner.x + 6} y={inner.y + 31}>{share}%</text>}
        </g>
      })}
    </svg>
    <ul className="legend"><li className="block-module">{t('модуль', 'module')}</li><li className="block-register">{t('регистры', 'registers')}</li><li className="block-memory">{t('память', 'memory')}</li><li className="block-logic">{t('логика', 'logic')}</li></ul>
  </div>
}
