import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import type { View, ViewNode, ViewPort } from '../engine/view'
import { formatSignal } from '../types/netlist'

export const ROW = 21
export const HEAD = 30
const CHAR = 7.3
const MAX_ROWS = 14

/** Geometry of one box, shared by the layout engine and the renderer so ports and wires always meet. */
export interface Box { view: ViewNode; shape: 'pin' | 'op' | 'register' | 'memory' | 'error' | 'block'; inputs: ViewPort[]; hidden: number; width: number; height: number; ports: Map<string, { x: number; y: number }> }
export interface Placed { boxes: (Box & { x: number; y: number })[]; routes: Map<string, { x: number; y: number }[]> }

const digits = (port: ViewPort) => formatSignal(0n, port.width).length

export function measure(view: ViewNode): Box {
  const { node } = view, ports = new Map<string, { x: number; y: number }>()
  const shape: Box['shape'] = node?.kind === 'input' || node?.kind === 'output' || node?.kind === 'port' ? 'pin' : node?.kind === 'op' || node?.kind === 'concat' ? 'op' : node?.kind === 'register' ? 'register' : node?.kind === 'memory' ? 'memory' : node?.kind === 'error' ? 'error' : 'block'
  // Large lookup tables would be hundreds of rows tall: constant arms are summarised.
  const inputs = view.inputs.length > MAX_ROWS ? view.inputs.filter(p => p.constant === undefined) : view.inputs, hidden = view.inputs.length - inputs.length
  if (shape === 'pin') {
    const port = view.inputs[0] ?? view.outputs[0], width = Math.max(64, view.title.length * CHAR + digits(port) * CHAR + 44)
    if (view.inputs[0]) ports.set(view.inputs[0].id, { x: 0, y: 17 })
    if (view.outputs[0]) ports.set(view.outputs[0].id, { x: width, y: 17 })
    return { view, shape, inputs, hidden, width, height: 34, ports }
  }
  const rows = Math.max(inputs.length + (hidden ? 1 : 0), view.outputs.length, 1)
  const label = (p: ViewPort) => (p.label.length + (p.constant ?? formatSignal(0n, p.width)).length + 2) * CHAR
  const left = Math.max(0, ...inputs.map(label)), right = Math.max(0, ...view.outputs.map(label))
  const words = node?.kind === 'memory' && node.memory!.depth <= 8 ? node.memory!.depth : 0
  const width = Math.round(Math.max(84, left + right + 34, view.title.length * 8.2 + view.subtitle.length * 7 + (view.subtitle ? 34 : 22), words ? 150 : 0))
  const body = shape === 'register' ? 34 : words * 18 + (words ? 10 : 0), height = HEAD + rows * ROW + body + 8
  inputs.forEach((p, i) => ports.set(p.id, { x: 0, y: HEAD + body + i * ROW + ROW / 2 }))
  view.outputs.forEach((p, i) => ports.set(p.id, { x: width, y: HEAD + body + i * ROW + ROW / 2 }))
  return { view, shape, inputs, hidden, width, height, ports }
}

const elk = new ELK()
export async function layout(view: View): Promise<Placed> {
  const boxes = view.nodes.map(measure), byId = new Map(boxes.map(b => [b.view.id, b]))
  const edges = view.edges.filter(e => byId.get(e.source)?.ports.has(e.sourcePort) && byId.get(e.target)?.ports.has(e.targetPort))
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL', 'elk.layered.spacing.nodeNodeBetweenLayers': '34', 'elk.spacing.nodeNode': '30', 'elk.spacing.edgeNode': '14', 'elk.spacing.edgeEdge': '9',
      'elk.layered.spacing.edgeNodeBetweenLayers': '14', 'elk.layered.spacing.edgeEdgeBetweenLayers': '8', 'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX', 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: boxes.map(b => ({
      id: b.view.id, width: b.width, height: b.height,
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS', ...(b.view.node?.kind === 'input' || b.view.node?.pin === 'input' ? { 'elk.layered.layering.layerConstraint': 'FIRST' } : b.view.node?.kind === 'output' || b.view.node?.pin === 'output' ? { 'elk.layered.layering.layerConstraint': 'LAST' } : {}) },
      ports: [...b.ports].map(([id, p]) => ({ id: `${b.view.id}|${id}`, x: p.x, y: p.y, width: 0, height: 0, layoutOptions: { 'elk.port.side': p.x === 0 ? 'WEST' : 'EAST' } })),
    })),
    edges: edges.map(e => ({ id: e.id, sources: [`${e.source}|${e.sourcePort}`], targets: [`${e.target}|${e.targetPort}`] })),
  }
  const result = await elk.layout(graph), positions = new Map(result.children!.map(c => [c.id, c]))
  const routes: Placed['routes'] = new Map()
  for (const edge of result.edges ?? []) { const section = edge.sections?.[0]; if (section) routes.set(edge.id, [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]) }
  return { boxes: boxes.map(b => ({ ...b, x: positions.get(b.view.id)!.x!, y: positions.get(b.view.id)!.y! })), routes }
}
