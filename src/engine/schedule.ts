import type { CircuitNode, Netlist } from '../types/netlist'
import { portKey } from '../types/netlist'

/** One combinational evaluation: a single output port and the input ports it depends on. */
export interface Unit { node: CircuitNode; port: string; inputs: string[] }
export interface Schedule {
  /** Units in an order where every input is ready before it is used. */
  units: Unit[]
  /** Logic depth of each output port; 0 for pins, registers and constants. */
  levels: Map<string, number>
  /** Driver port key for every connected input port key. */
  driverOf: Map<string, string>
  /** Node ids that form combinational loops. */
  loops: string[][]
}

const isState = (node: CircuitNode) => node.kind === 'register' || node.kind === 'input' || node.kind === 'const'

/** Topological order of the combinational logic. Registers cut the graph; memory read ports are independent units. */
export function schedule(netlist: Pick<Netlist, 'nodes' | 'wires'>): Schedule {
  const driverOf = new Map<string, string>()
  for (const wire of netlist.wires) driverOf.set(portKey(wire.target, wire.targetPort), portKey(wire.source, wire.sourcePort))
  const levels = new Map<string, number>(), all = new Map<string, Unit>()
  for (const node of netlist.nodes) for (const port of node.ports) {
    if (port.direction !== 'output') continue
    const key = portKey(node.id, port.id)
    if (isState(node)) { levels.set(key, 0); continue }
    const inputs = node.kind === 'memory' ? [port.id.replace('rdata', 'raddr')] : node.ports.filter(p => p.direction === 'input').map(p => p.id)
    all.set(key, { node, port: port.id, inputs })
  }
  const waiting = new Map<string, number>(), readers = new Map<string, string[]>(), ready: string[] = [], units: Unit[] = []
  for (const [key, unit] of all) {
    const drivers = unit.inputs.map(p => driverOf.get(portKey(unit.node.id, p))).filter((d): d is string => !!d && all.has(d))
    waiting.set(key, drivers.length)
    for (const d of drivers) { const list = readers.get(d); if (list) list.push(key); else readers.set(d, [key]) }
    if (!drivers.length) ready.push(key)
  }
  for (let i = 0; i < ready.length; i++) {
    const key = ready[i], unit = all.get(key)!
    const depth = Math.max(0, ...unit.inputs.map(p => levels.get(driverOf.get(portKey(unit.node.id, p)) ?? '') ?? 0))
    levels.set(key, depth + (unit.node.kind === 'port' || unit.node.kind === 'slice' || unit.node.kind === 'concat' || unit.node.kind === 'extend' ? 0 : 1))
    units.push(unit)
    for (const reader of readers.get(key) ?? []) { const left = waiting.get(reader)! - 1; waiting.set(reader, left); if (left === 0) ready.push(reader) }
  }
  return { units, levels, driverOf, loops: units.length === all.size ? [] : findLoops(new Set([...all.keys()].filter(k => waiting.get(k)! > 0)), readers) }
}

/** Strongly connected components (iterative Tarjan) restricted to the units that could not be ordered. */
function findLoops(stuck: Set<string>, readers: Map<string, string[]>): string[][] {
  const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], onStack = new Set<string>(), loops: string[][] = []
  let counter = 0
  for (const root of stuck) {
    if (index.has(root)) continue
    const work: { key: string; next: number }[] = [{ key: root, next: 0 }]
    while (work.length) {
      const frame = work[work.length - 1], { key } = frame
      if (frame.next === 0) { index.set(key, counter); low.set(key, counter++); stack.push(key); onStack.add(key) }
      const following = (readers.get(key) ?? []).filter(k => stuck.has(k))
      if (frame.next < following.length) {
        const target = following[frame.next++]
        if (!index.has(target)) work.push({ key: target, next: 0 })
        else if (onStack.has(target)) low.set(key, Math.min(low.get(key)!, index.get(target)!))
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent) low.set(parent.key, Math.min(low.get(parent.key)!, low.get(key)!))
      if (low.get(key) !== index.get(key)) continue
      const component: string[] = []
      for (;;) { const member = stack.pop()!; onStack.delete(member); component.push(member); if (member === key) break }
      if (component.length > 1 || following.includes(key)) loops.push([...new Set(component.map(k => k.slice(0, k.lastIndexOf(':'))))])
    }
  }
  return loops
}
