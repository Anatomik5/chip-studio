import type { CircuitNode, ClockCycleState, Netlist, SignalValue } from '../types/netlist'
import { maskFor, portKey } from '../types/netlist'
import { evalOp, toSigned } from './ops'
import { schedule, type Schedule } from './schedule'

/**
 * Two-state, cycle-accurate simulator. It executes exactly the netlist that is drawn:
 * settle combinational logic -> clock edge (all registers at once) -> settle again.
 */
export class CircuitSimulator {
  readonly plan: Schedule
  cycle = 0
  private values = new Map<string, bigint>()
  private memories = new Map<string, bigint[]>()
  private registers: CircuitNode[]
  private memoryNodes: CircuitNode[]
  private evaluators: (() => void)[]

  constructor(readonly netlist: Netlist) {
    this.plan = schedule(netlist)
    if (this.plan.loops.length) throw new Error('The design has a combinational loop and cannot be simulated.')
    this.registers = netlist.nodes.filter(n => n.kind === 'register')
    this.memoryNodes = netlist.nodes.filter(n => n.kind === 'memory')
    for (const node of netlist.nodes) {
      if (node.kind === 'const') this.values.set(portKey(node.id, 'out'), node.value!)
      if (node.kind === 'input') this.values.set(portKey(node.id, 'out'), 0n)
    }
    this.evaluators = this.plan.units.map(({ node, port }) => this.evaluator(node, port))
    this.reset()
  }

  /** Power-up state: initial values, inputs at 0, cycle 0. */
  reset() {
    this.cycle = 0
    for (const node of this.netlist.nodes) if (node.kind === 'input') this.values.set(portKey(node.id, 'out'), 0n)
    for (const node of this.registers) this.values.set(portKey(node.id, 'q'), node.init ?? 0n)
    for (const node of this.memoryNodes) this.memories.set(node.id, Array.from(node.memory!.init, word => word ?? 0n))
    this.settle()
  }
  setInput(name: string, value: bigint) {
    const node = this.netlist.nodes.find(n => n.kind === 'input' && n.label === name)
    if (!node) throw new Error(`There is no input named ${name}.`)
    this.values.set(portKey(node.id, 'out'), value & maskFor(node.ports[0].width))
    this.settle()
  }
  /** One full clock period. */
  step(): ClockCycleState {
    const next = this.registers.map(node => this.input(node, 'd'))
    const writes = this.memoryNodes.flatMap(node => Array.from({ length: node.memory!.writes }, (_, i) => ({ node, enabled: this.input(node, `wen${i}`) === 1n, address: this.input(node, `waddr${i}`), data: this.input(node, `wdata${i}`) })))
    this.registers.forEach((node, i) => this.values.set(portKey(node.id, 'q'), next[i]))
    for (const { node, enabled, address, data } of writes) if (enabled && address < BigInt(node.memory!.depth)) this.memories.get(node.id)![Number(address)] = data
    this.cycle++
    this.settle()
    return this.state()
  }
  state(): ClockCycleState {
    const signals: Record<string, SignalValue> = Object.fromEntries(this.values)
    for (const [target, source] of this.plan.driverOf) signals[target] = this.values.get(source) ?? 0n
    return {
      cycle: this.cycle, signals,
      registers: Object.fromEntries(this.registers.map(n => [n.id, this.values.get(portKey(n.id, 'q'))!])),
      memories: Object.fromEntries([...this.memories].map(([id, words]) => [id, [...words]])),
    }
  }
  /** Travels back to an earlier snapshot. */
  restore(state: ClockCycleState) {
    this.cycle = state.cycle
    for (const key of this.values.keys()) if (key in state.signals) this.values.set(key, state.signals[key])
    for (const [id, words] of Object.entries(state.memories)) this.memories.set(id, [...words])
    this.settle()
  }
  /** Value of a Verilog signal by hierarchical name, or of a memory word: `mem[3]`. */
  read(name: string): bigint | undefined { return readSignal(this.netlist, this.state(), name) }

  private input(node: CircuitNode, port: string) { return this.values.get(this.plan.driverOf.get(portKey(node.id, port)) ?? '') ?? 0n }
  private settle() {
    for (const run of this.evaluators) run()
    // An active asynchronous reset acts immediately; its D input already carries the reset value.
    for (let changed = true, guard = 0; changed && guard < 8; guard++) {
      changed = false
      for (const node of this.registers) {
        if (!node.asyncReset || (this.input(node, 'arst') === 1n) !== (node.asyncReset === 'high')) continue
        const key = portKey(node.id, 'q'), value = this.input(node, 'd')
        if (this.values.get(key) !== value) { this.values.set(key, value); changed = true }
      }
      if (changed) for (const run of this.evaluators) run()
    }
  }
  private evaluator(node: CircuitNode, port: string): () => void {
    const key = portKey(node.id, port), width = node.ports.find(p => p.id === port)!.width, values = this.values
    const source = (id: string) => this.plan.driverOf.get(portKey(node.id, id)) ?? '', get = (from: string) => values.get(from) ?? 0n
    const inputs = node.ports.filter(p => p.direction === 'input')
    switch (node.kind) {
      case 'port': { const from = source('in'); return () => values.set(key, get(from)) }
      case 'op': { const a = source('a'), b = source('b'), op = node.op!, operandWidth = inputs[0].width, signed = !!node.signed; return () => values.set(key, evalOp(op, get(a), get(b), operandWidth, width, signed)) }
      case 'slice': { const from = source('in'), low = BigInt(node.low!), mask = maskFor(width); return () => values.set(key, (get(from) >> low) & mask) }
      case 'extend': { const from = source('in'), inner = inputs[0].width, mask = maskFor(width), signed = !!node.signed; return () => values.set(key, signed ? toSigned(get(from), inner) & mask : get(from)) }
      case 'concat': { const parts = inputs.map(p => ({ from: source(p.id), width: BigInt(p.width) })); return () => values.set(key, parts.reduce((acc, p) => (acc << p.width) | get(p.from), 0n)) }
      case 'mux': {
        const selector = source('sel'), fallback = source('default'), arms = node.cases!.map(c => ({ from: source(c.port), labels: c.labels }))
        return () => { const value = get(selector), arm = arms.find(a => a.labels.some(l => (value & l.mask) === l.value)); values.set(key, get(arm ? arm.from : fallback)) }
      }
      case 'memory': { const from = source(port.replace('rdata', 'raddr')); return () => { const address = get(from), words = this.memories.get(node.id); values.set(key, words && address < BigInt(words.length) ? words[Number(address)] : 0n) } }
      default: return () => undefined
    }
  }
}

/** Looks a value up in a snapshot by Verilog name. Accepts `u_alu.result` and `mem[3]`. */
export function readSignal(netlist: Netlist, state: ClockCycleState, name: string): bigint | undefined {
  const word = /^(.*)\[(\d+)\]$/.exec(name), signal = netlist.signals[word ? word[1] : name]
  if (!signal) return undefined
  if (signal.kind === 'memory') return word ? state.memories[signal.node]?.[Number(word[2])] : undefined
  const value = state.signals[portKey(signal.node, signal.port)] ?? 0n
  return word ? (value >> BigInt(word[2])) & 1n : value
}

export interface Change { name: string; before: bigint; after: bigint; width: number; kind: 'register' | 'memory' | 'output' }
/** What a person should notice between two snapshots: state updates and outputs. */
export function describeChanges(netlist: Netlist, before: ClockCycleState, after: ClockCycleState): Change[] {
  const changes: Change[] = []
  for (const signal of Object.values(netlist.signals)) {
    if (signal.kind === 'memory') {
      const old = before.memories[signal.node] ?? [], words = after.memories[signal.node] ?? []
      words.forEach((word, i) => { if (word !== old[i]) changes.push({ name: `${signal.name}[${i}]`, before: old[i] ?? 0n, after: word, width: signal.width, kind: 'memory' }) })
      continue
    }
    if ((signal.kind !== 'register' && signal.kind !== 'output') || signal.aliasOf) continue
    const key = portKey(signal.node, signal.port), a = before.signals[key] ?? 0n, b = after.signals[key] ?? 0n
    if (a !== b) changes.push({ name: signal.name, before: a, after: b, width: signal.width, kind: signal.kind })
  }
  return changes
}

/**
 * Source lines that produced the register updates of one clock edge. Starting at each register input,
 * it follows the multiplexer arms that were open before the edge down to the value that was stored.
 */
export function executedLines(netlist: Netlist, plan: Schedule, before: ClockCycleState, after: ClockCycleState): number[] {
  const byId = new Map(netlist.nodes.map(n => [n.id, n])), lines = new Set<number>()
  for (const register of netlist.nodes) {
    if (register.kind !== 'register' || before.registers[register.id] === after.registers[register.id]) continue
    let key = plan.driverOf.get(portKey(register.id, 'd')), leaf: CircuitNode | undefined
    while (key) {
      leaf = byId.get(key.slice(0, key.lastIndexOf(':')))!
      if (leaf.kind !== 'mux') break
      const selector = before.signals[portKey(leaf.id, 'sel')] ?? 0n
      key = plan.driverOf.get(portKey(leaf.id, leaf.cases!.find(c => c.labels.some(l => (selector & l.mask) === l.value))?.port ?? 'default'))
    }
    const statements = register.spans.slice(1), exact = statements.filter(s => leaf?.spans.some(x => x.from >= s.from && x.to <= s.to))
    for (const s of exact.length ? exact : statements) lines.add(s.line)
  }
  return [...lines]
}
