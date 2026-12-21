import type { CircuitNode, Netlist } from '../types/netlist'
import { portKey } from '../types/netlist'
import { schedule } from './schedule'

/**
 * Pre-synthesis estimates. These are textbook formulas applied to word-level operators:
 * no logic optimisation, placement or routing happens. docs/ESTIMATES.md lists every formula.
 */
export type TechId = 'fpga' | 'asic130' | 'asic28'
interface Tech {
  id: TechId; name: string; fpga: boolean
  clockToQ: number; setup: number                  // ns
  lut: number; route: number; carry: number        // ns, FPGA only
  gate: number                                     // ns per gate level, ASIC only
  gateArea: number; utilization: number            // um^2 per NAND2, fraction of die that holds cells
  energy: number                                   // pJ per toggle of one LUT or gate equivalent
}
export const technologies: Record<TechId, Tech> = {
  fpga: { id: 'fpga', name: 'FPGA 28 nm (Artix-7 class)', fpga: true, clockToQ: 0.456, setup: 0.06, lut: 0.124, route: 0.6, carry: 0.029, gate: 0, gateArea: 0, utilization: 1, energy: 0.3 },
  asic130: { id: 'asic130', name: 'ASIC 130 nm (SKY130 class)', fpga: false, clockToQ: 0.3, setup: 0.1, lut: 0, route: 0, carry: 0, gate: 0.1, gateArea: 3.75, utilization: 0.6, energy: 0.016 },
  asic28: { id: 'asic28', name: 'ASIC 28 nm', fpga: false, clockToQ: 0.05, setup: 0.02, lut: 0, route: 0, carry: 0, gate: 0.022, gateArea: 0.5, utilization: 0.7, energy: 0.0008 },
}

interface Cost { luts: number; gates: number; dsps: number; delay: number }
const log = (value: number, base: number) => Math.max(1, Math.ceil(Math.log(Math.max(2, value)) / Math.log(base) - 1e-9))

function costOf(node: CircuitNode, tech: Tech, constants: Set<string>): Cost {
  const inputs = node.ports.filter(p => p.direction === 'input'), w = inputs[0]?.width ?? 1, out = node.ports.find(p => p.direction === 'output')?.width ?? 1
  const isConst = (port: string) => constants.has(portKey(node.id, port))
  const make = (luts: number, gates: number, lutLevels: number, gateLevels: number, carryBits = 0, dsps = 0): Cost =>
    ({ luts: Math.ceil(luts), gates: Math.ceil(gates), dsps, delay: tech.fpga ? lutLevels * (tech.lut + tech.route) + carryBits * tech.carry : gateLevels * tech.gate })
  if (node.kind === 'mux') {
    const data = inputs.filter(p => p.id !== 'sel'), n = data.length
    if (data.every(p => isConst(p.id))) { const entries = Math.min(2 ** Math.min(w, 20), n * 2); return make(out * Math.ceil(entries / 64), out * entries * 0.25 + w * 2, log(entries, 64), log(entries, 2) + 1) } // lookup table
    return make(out * Math.ceil((n - 1) / 3), out * (n - 1) * 2.5 + (n > 2 ? n * w * 0.5 : 0), log(n, 4), 2 * log(n, 2) + (n > 2 ? log(w, 4) : 0))
  }
  if (node.kind === 'memory') { const { depth, width, reads } = node.memory!; return make(reads * width * Math.ceil(depth / 64), reads * width * depth * 1.5, log(depth, 64), 2 * log(depth, 2)) }
  if (node.kind !== 'op') return { luts: 0, gates: 0, dsps: 0, delay: 0 }
  const half = isConst('a') || isConst('b') ? 0.5 : 1
  switch (node.op!) {
    case 'ADD': case 'SUB': case 'NEG': return make(out, out * 7 * half, 1, 2 * log(out, 2) + 2, out)
    case 'MUL': return tech.fpga && half === 1 && w > 4 ? make(0, w * w * 7, 4, 6 * log(w, 2), 0, Math.ceil(w / 18) ** 2) : make(w * w * half, w * w * 7 * half, 2 * log(w, 4), 6 * log(w, 2), w)
    case 'DIV': case 'MOD': return make(w * w * half, w * w * 9 * half, w, w * (2 * log(w, 2) + 2), w * w)
    case 'AND': case 'OR': return make(out / 2, out * 1.3, 1, 1)
    case 'XOR': return make(out / 2, out * 2.5, 1, 2)
    case 'NOT': return make(0, out * 0.7, 0, 1)
    case 'EQ': case 'NE': return make((2 * w * half) / 6 + 0.5, w * (half === 1 ? 3.5 : 1.3), log(2 * w * half, 6), log(w, 2) + 2)
    case 'LT': case 'LE': case 'GT': case 'GE': return make(w / 2 + 0.5, w * 5 * half, 1, 2 * log(w, 2) + 1, w / 2)
    case 'SHL': case 'SHR': case 'SAR': { const stages = Math.min(log(w, 2), inputs[1]?.width ?? 1); return make((out * stages) / 2, out * stages * 2.5, Math.ceil(stages / 2), 2 * stages) }
    case 'RAND': case 'ROR': return make(w / 6 + 0.5, w * 1.2, log(w, 6), log(w, 2))
    case 'RXOR': return make(w / 6 + 0.5, w * 2.5, log(w, 6), 2 * log(w, 2))
  }
}

export interface PathStep { nodeId: string; label: string; delay: number; arrival: number; line: number }
export interface Block { id: string; path: string; label: string; kind: 'module' | 'register' | 'memory' | 'logic' | 'error'; gates: number; nodeIds: string[] }
export interface ChipReport {
  tech: Tech
  luts: number; flipFlops: number; dsps: number; memoryBits: number; gates: number
  coreArea?: number                                // um^2, ASIC only
  delay: number; maxFrequency?: number             // ns, MHz (only for clocked designs)
  levels: number
  critical: PathStep[]
  /** Milliwatts of switching power at the given frequency. */
  power(frequencyMHz: number): number
  blocks(path: string): Block[]
  gatesOf(nodeId: string): number
}

export function analyze(netlist: Netlist, techId: TechId, activity = 0.125): ChipReport {
  const tech = technologies[techId], plan = schedule(netlist), byId = new Map(netlist.nodes.map(n => [n.id, n]))
  const constants = new Set(netlist.wires.filter(w => byId.get(w.source)!.kind === 'const').map(w => portKey(w.target, w.targetPort)))
  const gates = new Map<string, number>()
  let luts = 0, flipFlops = 0, dsps = 0, memoryBits = 0, total = 0
  for (const node of netlist.nodes) {
    const cost = costOf(node, tech, constants), width = node.ports.find(p => p.id === 'q')?.width ?? 0
    const storage = node.kind === 'register' ? width * 6 : node.kind === 'memory' ? node.memory!.depth * node.memory!.width * (node.memory!.writes ? 6 : 0.25) : 0
    if (node.kind === 'register') flipFlops += width
    if (node.kind === 'memory') memoryBits += node.memory!.depth * node.memory!.width
    luts += cost.luts; dsps += cost.dsps; total += cost.gates + storage
    gates.set(node.id, cost.gates + storage)
  }

  // Longest path: registers launch data after clock-to-Q, every operator adds its delay.
  const arrival = new Map<string, number>(), previous = new Map<string, string>()
  const launch = (key: string) => { const node = byId.get(key.slice(0, key.lastIndexOf(':'))); return node?.kind === 'register' ? tech.clockToQ : 0 }
  for (const { node, port, inputs } of plan.units) {
    const key = portKey(node.id, port), cost = costOf(node, tech, constants).delay
    let worst = 0, from: string | undefined
    for (const input of inputs) {
      const driver = plan.driverOf.get(portKey(node.id, input))
      if (!driver || byId.get(driver.slice(0, driver.lastIndexOf(':')))?.kind === 'const') continue
      const time = arrival.get(driver) ?? launch(driver)
      if (from === undefined || time > worst) { worst = time; from = driver }
    }
    arrival.set(key, node.kind === 'memory' && node.memory!.writes ? Math.max(worst, tech.clockToQ) + cost : worst + cost)
    if (from) previous.set(key, from)
  }
  let delay = 0, end: string | undefined
  const clocked = !!netlist.clock
  for (const node of netlist.nodes) {
    if (node.kind !== 'register' && node.kind !== 'memory' && node.kind !== 'output') continue
    for (const port of node.ports) {
      if (port.direction !== 'input' || port.id === 'clk' || port.id.startsWith('raddr')) continue
      const driver = plan.driverOf.get(portKey(node.id, port.id))
      if (!driver) continue
      const time = (arrival.get(driver) ?? launch(driver)) + (node.kind === 'output' ? 0 : tech.setup)
      if (time > delay) { delay = time; end = driver }
    }
  }
  const critical: PathStep[] = []
  for (let key = end; key; key = previous.get(key)) {
    const node = byId.get(key.slice(0, key.lastIndexOf(':')))!, at = arrival.get(key) ?? launch(key), before = previous.get(key), start = before ? arrival.get(before) ?? launch(before) : 0
    if (at - start > 0 || !before) critical.unshift({ nodeId: node.id, label: node.names[0] ? `${node.names[0]} (${node.label})` : node.label, delay: at - start, arrival: at, line: node.spans[0].line })
  }
  const cells = tech.fpga ? luts + flipFlops : total
  return {
    tech, luts, flipFlops, dsps, memoryBits, gates: Math.round(total), coreArea: tech.fpga ? undefined : (total * tech.gateArea) / tech.utilization,
    delay, maxFrequency: clocked && delay > 0 ? 1000 / delay : undefined, levels: Math.max(0, ...plan.levels.values()), critical,
    power: frequency => ((cells * activity + flipFlops * (tech.fpga ? 0.3 : 2)) * tech.energy * frequency) / 1000,
    gatesOf: id => gates.get(id) ?? 0,
    blocks: path => blocksOf(netlist, gates, path),
  }
}

/** Contents of one module for the floorplan: child modules as whole blocks, own logic split by purpose. */
function blocksOf(netlist: Netlist, gates: Map<string, number>, path: string): Block[] {
  const blocks = new Map<string, Block>(), prefix = path ? `${path}.` : ''
  for (const node of netlist.nodes) {
    const cost = gates.get(node.id) ?? 0
    if (node.path !== path && !node.path.startsWith(prefix)) continue
    let id: string, label: string, kind: Block['kind'], inner = path
    if (node.path !== path) { inner = prefix + node.path.slice(prefix.length).split('.')[0]; id = inner; label = netlist.instances.find(i => i.path === inner)!.name; kind = 'module' }
    else if (node.kind === 'register') { id = node.id; label = node.label; kind = 'register' }
    else if (node.kind === 'memory') { id = node.id; label = node.label; kind = 'memory' }
    else if (node.kind === 'op' || node.kind === 'mux') { id = node.id; label = node.names[0] ?? node.label; kind = 'logic' }
    else if (node.kind === 'error') { id = node.id; label = node.label; kind = 'error' }
    else continue
    const block = blocks.get(id)
    if (block) { block.gates += cost; block.nodeIds.push(node.id) } else blocks.set(id, { id, path: inner, label, kind, gates: cost, nodeIds: [node.id] })
  }
  return [...blocks.values()].filter(b => b.gates > 0 || b.kind === 'error').sort((a, b) => b.gates - a.gates)
}
