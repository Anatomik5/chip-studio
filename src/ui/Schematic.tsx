import { Background, BackgroundVariant, Controls, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { memo, useEffect, useMemo, useState } from 'react'
import type { Schedule } from '../engine/schedule'
import { buildView, type ViewEdge, type ViewPort } from '../engine/view'
import { formatSignal, type ClockCycleState, type Netlist } from '../types/netlist'
import { useLang, useWhere } from './lang'
import { HEAD, layout, ROW, type Box, type Placed } from './layout'
import { planWave, visibleValue, type Wave } from './wave'

export type Mark = 'error' | 'warning' | 'focus' | 'critical'
export interface SchematicProps {
  netlist: Netlist; plan: Schedule; path: string; onPath(path: string): void
  /** Snapshots around the current clock cycle. Without `after` the structure is drawn with no values. */
  before?: ClockCycleState; after?: ClockCycleState
  phase?: number; duration?: number
  marks?: Map<string, Mark>; selected?: string; onSelect?(id: string | undefined): void
  onToggle?(input: string): void
}
interface Values { wave: Wave; phase: number; duration: number; before?: ClockCycleState; after?: ClockCycleState }
interface BoxData extends Record<string, unknown> { box: Box; values: Values; mark?: Mark; selected: boolean; onPath(path: string): void; onToggle?(input: string): void }
interface WireData extends Record<string, unknown> { edge: ViewEdge; points: { x: number; y: number }[]; values: Values; mark?: Mark; chosen: boolean; showLabel: boolean }

const rank: Record<Mark, number> = { error: 3, warning: 2, critical: 1, focus: 1 }
const strongest = (ids: string[], marks?: Map<string, Mark>) => ids.reduce<Mark | undefined>((best, id) => { const mark = marks?.get(id); return mark && (!best || rank[mark] > rank[best]) ? mark : best }, undefined)

const ChipBox = memo(function ChipBox({ data }: NodeProps<Node<BoxData>>) {
  const { t } = useLang(), where = useWhere(), { box, values, mark, selected, onPath, onToggle } = data, { view, shape } = box, { node } = view
  const { before, after, phase, wave } = values
  const value = (port: ViewPort, role: 'source' | 'destination') => after && port.key ? visibleValue(port.key, role, phase, wave, before, after) : undefined
  const show = (port: ViewPort, role: 'source' | 'destination') => { const v = value(port, role); return port.constant ?? (v === undefined ? '' : formatSignal(v, port.width)) }
  const handles = [...box.ports].map(([id, p]) => <Handle key={id} id={id} type={p.x === 0 ? 'target' : 'source'} position={p.x === 0 ? Position.Left : Position.Right} style={{ top: p.y }} isConnectable={false} />)
  const className = `box box-${shape} ${node ? `kind-${node.kind}` : 'kind-module'} ${mark ? `mark-${mark}` : ''} ${selected ? 'is-selected' : ''}`
  if (shape === 'pin') {
    const port = view.inputs[0] ?? view.outputs[0], current = value(port, view.inputs[0] ? 'destination' : 'source'), togglable = node?.kind === 'input' && port.width === 1 && onToggle
    return <div className={`${className} ${view.outputs[0] ? 'pin-in' : 'pin-out'} ${port.width === 1 && current === 1n ? 'is-high' : ''}`} style={{ width: box.width, height: box.height }}>{handles}
      <span className="pin-name">{view.title}</span>
      {togglable ? <button className="pin-value nodrag" title={t('Нажмите, чтобы переключить', 'Click to toggle')} onClick={event => { event.stopPropagation(); onToggle(view.title) }}>{show(port, 'source')}</button> : <b className="pin-value">{show(port, view.inputs[0] ? 'destination' : 'source')}</b>}
    </div>
  }
  const output = view.outputs[0], latched = shape === 'register' && output && phase === 0 && wave.ranks.get(output.key) === 0
  // A multiplexer shows which arm is open right now.
  const selector = node?.kind === 'mux' ? box.view.inputs.find(p => p.id === 'sel') : undefined, choice = selector && value(selector, 'destination')
  const active = choice === undefined ? undefined : node!.cases!.find(c => c.labels.some(l => (choice & l.mask) === l.value))?.port ?? 'default'
  const activeHidden = active && box.hidden ? view.inputs.find(p => p.id === active && p.constant !== undefined) : undefined
  const body = shape === 'register' ? 34 : node?.kind === 'memory' && node.memory!.depth <= 8 ? node.memory!.depth * 18 + 10 : 0, words = node?.kind === 'memory' ? (phase >= 0 ? after : before)?.memories[node.id] : undefined
  const rowStyle = (i: number) => ({ top: HEAD + body + i * ROW, height: ROW })
  return <div className={`${className} ${latched ? 'is-latched' : ''}`} style={{ width: box.width, height: box.height }} onDoubleClick={() => view.instance && onPath(view.instance.path)}>{handles}
    <header>{node?.kind === 'error' ? <b>{t(`Строка ${where(node.spans[0].line)}: не понято`, `Line ${where(node.spans[0].line)}: not understood`)}</b> : <><b>{view.title}</b>{view.subtitle && <i>{view.subtitle}</i>}</>}</header>
    {shape === 'register' && <div className="register-value">{after ? show(output, 'source') : t('регистр', 'register')}</div>}
    {body > 0 && node?.kind === 'memory' && <ol className="words">{Array.from({ length: node.memory!.depth }, (_, i) => <li key={i} className={words && before && before.memories[node.id]?.[i] !== words[i] ? 'changed' : ''}><span>{i}</span>{words ? formatSignal(words[i], node.memory!.width) : '·'}</li>)}</ol>}
    {box.inputs.map((p, i) => <div key={p.id} className={`port left ${p.id === active ? 'is-open' : ''} ${p.constant !== undefined ? 'is-constant' : ''}`} style={rowStyle(i)}><span>{p.label}</span><b>{show(p, 'destination')}</b></div>)}
    {box.hidden > 0 && <div className="port left is-constant" style={rowStyle(box.inputs.length)}><span>{activeHidden ? `${activeHidden.label}:` : t(`таблица, ${box.hidden}`, `table, ${box.hidden}`)}</span><b>{activeHidden?.constant ?? ''}</b></div>}
    {view.outputs.map((p, i) => <div key={p.id} className="port right" style={rowStyle(i)}><b>{shape === 'register' ? '' : show(p, 'source')}</b><span>{p.label}</span></div>)}
    {shape === 'register' && <svg className="clock-mark" width="9" height="12" aria-hidden><path d="M0 0 L9 6 L0 12" /></svg>}
    {view.instance && <button className="open-module nodrag" onClick={event => { event.stopPropagation(); onPath(view.instance!.path) }} title={t('Заглянуть внутрь', 'Look inside')}>{t('внутрь', 'open')}</button>}
  </div>
})

/** Orthogonal route with slightly rounded corners, like a board trace. */
function tracePath(points: { x: number; y: number }[]): string {
  return points.map((p, i) => {
    if (i === 0) return `M${p.x} ${p.y}`
    const next = points[i + 1]
    if (!next) return `L${p.x} ${p.y}`
    const previous = points[i - 1], radius = Math.min(6, Math.hypot(p.x - previous.x, p.y - previous.y) / 2, Math.hypot(next.x - p.x, next.y - p.y) / 2)
    const toward = (q: { x: number; y: number }) => { const d = Math.hypot(q.x - p.x, q.y - p.y) || 1; return `${p.x + ((q.x - p.x) / d) * radius} ${p.y + ((q.y - p.y) / d) * radius}` }
    return `L${toward(previous)} Q${p.x} ${p.y} ${toward(next)}`
  }).join(' ')
}
const WireTrace = memo(function WireTrace({ data }: EdgeProps<Edge<WireData>>) {
  const { edge, points, values, mark, chosen, showLabel } = data!, { before, after, phase, wave, duration } = values
  const path = useMemo(() => tracePath(points), [points]), waveRank = wave.ranks.get(edge.key), moving = waveRank !== undefined && waveRank === phase && duration > 0
  const value = after ? visibleValue(edge.key, moving ? 'destination' : 'source', phase, wave, before, after) : undefined
  const next = after?.signals[edge.key] ?? 0n, text = formatSignal(next, edge.width), width = text.length * 7.2 + 12, end = points[points.length - 1]
  return <g className={`trace ${edge.width > 1 ? 'is-bus' : ''} ${value ? 'is-high' : ''} ${waveRank !== undefined && waveRank < phase ? 'is-fresh' : ''} ${mark ? `mark-${mark}` : ''} ${chosen ? 'is-chosen' : ''}`}>
    <path className="trace-halo" d={path} /><path className="trace-line" d={path} />
    {showLabel && <text className="trace-label" x={end.x - 8} y={end.y - 5} textAnchor="end">{edge.label}</text>}
    {moving && <g className="token" key={`${after?.cycle}-${phase}`}><rect x={-width / 2} y={-9} width={width} height={18} rx={9} /><text textAnchor="middle" y={4}>{text}</text><animateMotion path={path} dur={`${duration}ms`} fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.4 0 0.3 1" /></g>}
  </g>
})
const nodeTypes = { box: ChipBox }, edgeTypes = { trace: WireTrace }

function Canvas({ netlist, plan, path, onPath, before, after, phase = Infinity, duration = 0, marks, selected, onSelect, onToggle }: SchematicProps) {
  const { t } = useLang(), flow = useReactFlow(), view = useMemo(() => buildView(netlist, plan, path), [netlist, plan, path])
  const [placed, setPlaced] = useState<{ view: typeof view; result: Placed }>()
  useEffect(() => {
    let alive = true
    void layout(view).then(result => { if (alive) setPlaced({ view, result }) })
    return () => { alive = false }
  }, [view])
  // Fit wires as well as boxes: feedback wires run around the outside. Refit when the pane is resized.
  const width = useStore(s => s.width), height = useStore(s => s.height)
  useEffect(() => {
    if (!placed || !width || !height) return
    const points = [...placed.result.boxes.flatMap(b => [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height }]), ...[...placed.result.routes.values()].flat()]
    const left = Math.min(...points.map(p => p.x)), top = Math.min(...points.map(p => p.y)), w = Math.max(...points.map(p => p.x)) - left, h = Math.max(...points.map(p => p.y)) - top
    const margin = 18, head = 44, zoom = Math.max(0.15, Math.min(1.25, (width - 2 * margin) / Math.max(1, w), (height - head - margin) / Math.max(1, h)))
    void flow.setViewport({ zoom, x: (width - w * zoom) / 2 - left * zoom, y: head + (height - head - margin - h * zoom) / 2 - top * zoom })
  }, [placed, width, height, flow])
  const wave = useMemo(() => planWave(view, before, after), [view, before, after])
  const values = useMemo<Values>(() => ({ wave, phase, duration, before, after }), [wave, phase, duration, before, after]), current = placed?.result
  const nodes = useMemo<Node<BoxData>[]>(() => current?.boxes.map(box => ({ id: box.view.id, type: 'box', position: { x: box.x, y: box.y }, data: { box, values, mark: strongest(box.view.members, marks), selected: box.view.id === selected, onPath, onToggle }, draggable: false, connectable: false })) ?? [], [current, values, marks, selected, onPath, onToggle])
  const edges = useMemo<Edge<WireData>[]>(() => {
    if (!placed) return []
    const titles = new Map(placed.view.nodes.map(n => [n.id, n]))
    return placed.view.edges.filter(e => current!.routes.has(e.id)).map(edge => {
      const source = titles.get(edge.source)!, target = titles.get(edge.target)!, targetLabel = target.inputs.find(p => p.id === edge.targetPort)?.label
      const a = strongest(source.members, marks), b = strongest(target.members, marks)
      return { id: edge.id, source: edge.source, sourceHandle: edge.sourcePort, target: edge.target, targetHandle: edge.targetPort, type: 'trace', focusable: false, selectable: false, zIndex: edge.source === selected || edge.target === selected ? 5 : 0, data: { edge, points: current!.routes.get(edge.id)!, values, mark: a && b && a === b ? a : undefined, chosen: edge.source === selected || edge.target === selected, showLabel: !!selected && (edge.source === selected || edge.target === selected) && !!edge.label && edge.label !== source.title && edge.label !== targetLabel && edge.label !== target.title } }
    })
  }, [placed, current, values, marks, selected])
  const crumbs = path ? path.split('.') : []
  return <div className="schematic">
    <nav className="crumbs" aria-label={t('Уровень схемы', 'Schematic level')}><button onClick={() => onPath('')} disabled={!path}>{netlist.name}</button>{crumbs.map((name, i) => <button key={i} onClick={() => onPath(crumbs.slice(0, i + 1).join('.'))} disabled={i === crumbs.length - 1}>{name}</button>)}</nav>
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null} zoomOnDoubleClick={false} minZoom={0.15} maxZoom={2.5} proOptions={{ hideAttribution: false }} onNodeClick={(_, node) => onSelect?.(node.id)} onPaneClick={() => onSelect?.(undefined)}>
      <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="var(--dots)" /><Controls showInteractive={false} />
    </ReactFlow>
    {!placed && <p className="canvas-note">{t('Раскладываю схему…', 'Laying out the schematic…')}</p>}
  </div>
}
export default function Schematic(props: SchematicProps) { return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider> }
