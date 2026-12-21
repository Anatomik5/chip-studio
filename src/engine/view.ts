import type { CircuitNode, ModuleInstance, Netlist } from '../types/netlist'
import { formatSignal, portKey } from '../types/netlist'
import type { Schedule } from './schedule'

/** One drawable level of the hierarchy. Values are looked up by `key` in a simulation snapshot. */
export interface ViewPort { id: string; label: string; width: number; key: string; constant?: string }
export interface ViewNode {
  id: string; title: string; subtitle: string
  node?: CircuitNode; instance?: ModuleInstance
  inputs: ViewPort[]; outputs: ViewPort[]
  /** Netlist nodes represented by this box, for highlighting. */
  members: string[]
}
export interface ViewEdge { id: string; source: string; sourcePort: string; target: string; targetPort: string; width: number; key: string; label: string; level: number }
export interface View { nodes: ViewNode[]; edges: ViewEdge[] }

const parentOf = (path: string) => path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : ''

/**
 * Builds what a person sees for one module: child modules are closed boxes, constants become port
 * values, and bus slices and zero-extensions become edge labels instead of separate blocks.
 */
export function buildView(netlist: Netlist, plan: Schedule, path = '', showClock = false): View {
  const byId = new Map(netlist.nodes.map(n => [n.id, n]))
  const nodeOfKey = (key: string) => byId.get(key.slice(0, key.lastIndexOf(':')))!
  const names = new Map<string, string>()
  for (const signal of Object.values(netlist.signals)) if (signal.path === path && signal.kind !== 'memory') { const key = portKey(signal.node, signal.port); if (!names.has(key)) names.set(key, signal.name.slice(path ? path.length + 1 : 0)) }
  const isChildPin = (node: CircuitNode) => node.kind === 'port' && node.path !== path && parentOf(node.path) === path
  const isPass = (node: CircuitNode) => node.path === path && (node.kind === 'slice' || node.kind === 'extend')
  const clockKeys = new Set(netlist.wires.filter(w => w.targetPort === 'clk').map(w => portKey(w.source, w.sourcePort)))
  for (let grew = true; grew;) { grew = false; for (const key of clockKeys) { const node = nodeOfKey(key), up = node.kind === 'port' ? plan.driverOf.get(portKey(node.id, 'in')) : undefined; if (up && !clockKeys.has(up)) { clockKeys.add(up); grew = true } } }
  const isClockPin = (node: CircuitNode) => clockKeys.has(portKey(node.id, 'out'))

  const nodes: ViewNode[] = [], edges: ViewEdge[] = []
  const inputOf = (node: CircuitNode, port: { id: string; label: string; width: number }, id = port.id, label = port.label): ViewPort => {
    const key = plan.driverOf.get(portKey(node.id, port.id)) ?? '', source = key ? nodeOfKey(key) : undefined
    return { id, label, width: port.width, key, constant: source?.kind === 'const' ? formatSignal(source.value!, port.width) : undefined }
  }
  const connect = (target: string, port: ViewPort) => {
    if (!port.key || port.constant !== undefined) return
    if (!showClock && clockKeys.has(port.key)) return
    let key = port.key, label = names.get(key) ?? ''
    for (let node = nodeOfKey(key); isPass(node); node = nodeOfKey(key)) {
      const up = plan.driverOf.get(portKey(node.id, 'in'))
      if (!up) break
      if (node.kind === 'slice') label = label || `${names.get(up) ?? ''}${node.label}`
      key = up
    }
    const source = nodeOfKey(key)
    const id = isChildPin(source) ? source.path : source.id, sourcePort = isChildPin(source) ? source.id : key.slice(key.lastIndexOf(':') + 1)
    edges.push({ id: `${key}>${target}:${port.id}`, source: id, sourcePort, target, targetPort: port.id, width: port.width, key: port.key, label: label || names.get(key) || '', level: plan.levels.get(port.key) ?? 0 })
  }

  for (const node of netlist.nodes) {
    if (node.path !== path || node.kind === 'const' || isPass(node)) continue
    const pin = node.kind === 'port' ? node.pin! : node.kind === 'input' || node.kind === 'output' ? node.kind : undefined
    if (!showClock && pin === 'input' && isClockPin(node)) continue
    const inputs = pin === 'input' ? [] : node.ports.filter(p => p.direction === 'input' && (showClock || p.id !== 'clk')).map(p => inputOf(node, p))
    const outputs = pin === 'output' ? [] : node.ports.filter(p => p.direction === 'output').map(p => ({ id: p.id, label: p.label, width: p.width, key: portKey(node.id, p.id) }))
    nodes.push({ id: node.id, node, title: node.names[0] ?? node.label, subtitle: node.names[0] && node.names[0] !== node.label ? node.label : '', inputs, outputs, members: [node.id] })
    for (const input of inputs) connect(node.id, input)
  }
  for (const instance of netlist.instances) {
    if (parentOf(instance.path) !== path) continue
    const pins = netlist.nodes.filter(n => n.kind === 'port' && n.path === instance.path && (showClock || !isClockPin(n)))
    const inputs = pins.filter(p => p.pin === 'input').map(p => inputOf(p, { id: 'in', label: p.label, width: p.ports[0].width }, p.id))
    const outputs = pins.filter(p => p.pin === 'output').map(p => ({ id: p.id, label: p.label, width: p.ports[0].width, key: portKey(p.id, 'out') }))
    nodes.push({ id: instance.path, instance, title: instance.name, subtitle: instance.module, inputs, outputs, members: netlist.nodes.filter(n => n.path === instance.path || n.path.startsWith(`${instance.path}.`)).map(n => n.id) })
    for (const input of inputs) connect(instance.path, input)
  }
  return { nodes, edges }
}

/** Module whose schematic contains the given node most directly. */
export const pathOfNode = (netlist: Netlist, nodeId: string) => netlist.nodes.find(n => n.id === nodeId)?.path ?? ''
