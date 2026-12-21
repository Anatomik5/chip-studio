import type { ClockCycleState, LocalizedText, Netlist } from '../types/netlist'
import { formatSignal, maskFor, portKey } from '../types/netlist'
import { CircuitSimulator, readSignal } from './simulator'

/**
 * Line-based test language, simple enough for a beginner and for a small language model:
 *
 *   test Counts up          every test starts from power-up
 *   reset=0 enable=1        set inputs
 *   clock 3                 run three clock cycles
 *   expect count=3          check outputs, inner signals or memory words
 */
export type TestStep =
  | { kind: 'set'; line: number; values: { name: string; value: bigint }[] }
  | { kind: 'clock'; line: number; count: number }
  | { kind: 'expect'; line: number; values: { name: string; value: bigint }[] }
export interface TestCase { name: string; line: number; steps: TestStep[] }
export interface TestProblem { line: number; message: LocalizedText }
export interface CheckResult { line: number; name: string; expected: bigint; actual: bigint; width: number; pass: boolean; cycle: number; /** Index into the trace at the moment of the check. */ frame: number }
export interface TestResult { name: string; line: number; pass: boolean; checks: CheckResult[]; trace: ClockCycleState[] }

const MAX_CYCLES = 5000

export function parseNumber(text: string): bigint | undefined {
  const verilog = /^(\d+)?'([bodh])([0-9a-f_]+)$/i.exec(text)
  const normalized = verilog ? `${{ b: '0b', o: '0o', d: '', h: '0x' }[verilog[2].toLowerCase() as 'b']}${verilog[3].replace(/_/g, '')}` : text.replace(/_/g, '')
  try { return /^(0x[0-9a-f]+|0b[01]+|0o[0-7]+|\d+)$/i.test(normalized) ? BigInt(normalized) : undefined } catch { return undefined }
}

export function parseTests(text: string, netlist?: Netlist): { tests: TestCase[]; problems: TestProblem[] } {
  const tests: TestCase[] = [], problems: TestProblem[] = []
  const inputs = netlist && Object.values(netlist.signals).filter(s => s.kind === 'input' && s.name !== netlist.clock)
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1, content = raw.replace(/(#|\/\/).*$/, '').trim()
    if (!content) return
    const complain = (ru: string, en: string) => { problems.push({ line, message: { ru, en } }) }
    const header = /^(?:test|тест)\b\s*(.*)$/iu.exec(content) ?? /^тест\s*(.*)$/iu.exec(content)
    if (header) { tests.push({ name: header[1].replace(/^["«]|["»]$/g, '') || `#${tests.length + 1}`, line, steps: [] }); return }
    if (!tests.length) tests.push({ name: '#1', line, steps: [] })
    const { steps } = tests[tests.length - 1], clock = /^clock(?:\s+(\d+))?$/i.exec(content)
    if (clock) {
      const count = Number(clock[1] ?? 1)
      if (count > MAX_CYCLES) complain(`Слишком много тактов: максимум ${MAX_CYCLES}.`, `Too many cycles: the limit is ${MAX_CYCLES}.`)
      else steps.push({ kind: 'clock', line, count })
      return
    }
    const check = /^expect\s+(.*)$/i.exec(content), body = (check ? check[1] : content).replace(/\s*={1,2}\s*/g, '=')
    const values: { name: string; value: bigint }[] = []
    for (const part of body.split(/[\s,;]+/).filter(Boolean)) {
      const pair = /^([A-Za-z_][\w.]*(?:\[\d+\])?)=(.+)$/.exec(part), value = pair && parseNumber(pair[2])
      if (!pair || value === undefined || value === null) { complain(`Не понимаю «${part}». Пишите сигнал=число, clock N или expect сигнал=число.`, `Cannot read "${part}". Write signal=number, clock N or expect signal=number.`); return }
      if (netlist && !check && !inputs!.some(s => s.name === pair[1])) { complain(`Входа «${pair[1]}» нет. Доступны: ${inputs!.map(s => s.name).join(', ') || '—'}.`, `There is no input "${pair[1]}". Available: ${inputs!.map(s => s.name).join(', ') || 'none'}.`); return }
      if (netlist && check && readSignal(netlist, emptyState, pair[1]) === undefined && !netlist.signals[pair[1].replace(/\[\d+\]$/, '')]) { complain(`Сигнала «${pair[1]}» нет в схеме.`, `There is no signal "${pair[1]}" in the design.`); return }
      if (netlist) {
        const width = widthOf(netlist, pair[1])
        if (value > maskFor(width)) { complain(`Число ${pair[2]} не помещается в ${pair[1]} (${width} бит).`, `${pair[2]} does not fit in ${pair[1]} (${width} bits).`); return }
      }
      values.push({ name: pair[1], value })
    }
    steps.push({ kind: check ? 'expect' : 'set', line, values })
  })
  return { tests, problems }
}
const emptyState: ClockCycleState = { cycle: 0, signals: {}, registers: {}, memories: {} }
const widthOf = (netlist: Netlist, name: string) => { const signal = netlist.signals[name.replace(/\[\d+\]$/, '')]; return !signal ? 1 : name.endsWith(']') && signal.kind !== 'memory' ? 1 : signal.width }

export function runTest(netlist: Netlist, test: TestCase): TestResult {
  const sim = new CircuitSimulator(netlist), trace = [sim.state()], checks: CheckResult[] = []
  for (const step of test.steps) {
    if (step.kind === 'set') { for (const { name, value } of step.values) sim.setInput(name, value); trace.push(sim.state()) }
    else if (step.kind === 'clock') for (let i = 0; i < step.count; i++) trace.push(sim.step())
    else for (const { name, value } of step.values) { const actual = sim.read(name) ?? 0n; checks.push({ line: step.line, name, expected: value, actual, width: widthOf(netlist, name), pass: actual === value, cycle: sim.cycle, frame: trace.length - 1 }) }
  }
  return { name: test.name, line: test.line, pass: checks.every(c => c.pass), checks, trace }
}

/** Drives every input with pseudo-random values; used to look for dead logic when no tests exist. */
export function randomRun(netlist: Netlist, cycles = 200, seed = 1): ClockCycleState[] {
  const sim = new CircuitSimulator(netlist), trace: ClockCycleState[] = []
  let state = seed
  const random = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state >> 8 }
  const inputs = Object.values(netlist.signals).filter(s => s.kind === 'input' && s.name !== netlist.clock)
  const isReset = (name: string) => /^(i_)?(a?rst|reset|clr)/i.test(name), activeLow = (name: string) => /(_?n|_b)$/i.test(name) && /rst|reset/i.test(name)
  for (let cycle = 0; cycle < cycles; cycle++) {
    for (const { name, width } of inputs) {
      if (isReset(name)) { sim.setInput(name, (cycle === 0) !== activeLow(name) ? 1n : 0n); continue }
      let value = 0n
      for (let bits = 0; bits < width; bits += 16) value = (value << 16n) | BigInt(random() & 0xffff)
      sim.setInput(name, value)
    }
    trace.push(sim.state(), sim.step())
  }
  return trace
}

export interface Coverage {
  /** Share of signal bits seen at both 0 and 1, 0..1. */
  toggled: number
  stuck: { name: string; value: string; nodeId: string; line: number }[]
  /** Branches of if/case that were never taken. */
  untaken: { nodeId: string; label: string; line: number }[]
  /** Average toggles per signal bit per clock cycle, for the power estimate. */
  activity: number
}
export function measureCoverage(netlist: Netlist, traces: ClockCycleState[][]): Coverage {
  const signals = Object.values(netlist.signals).filter(s => s.kind !== 'memory' && s.name !== netlist.clock && netlist.nodes.find(n => n.id === s.node)?.kind !== 'const')
  let total = 0, covered = 0, toggles = 0, samples = 0
  const stuck: Coverage['stuck'] = []
  for (const signal of signals) {
    const key = portKey(signal.node, signal.port)
    let ones = 0n, zeros = 0n, last = 0n
    for (const trace of traces) trace.forEach((state, i) => {
      const value = state.signals[key] ?? 0n
      ones |= value; zeros |= ~value & maskFor(signal.width)
      if (i) { for (let diff = value ^ last; diff; diff &= diff - 1n) toggles++; samples += signal.width }
      last = value
    })
    const both = ones & zeros
    for (let b = both; b; b &= b - 1n) covered++
    total += signal.width
    if (!both) stuck.push({ name: signal.name, value: formatSignal(last, signal.width), nodeId: signal.node, line: signal.span.line })
  }
  const untaken: Coverage['untaken'] = [], driver = new Map(netlist.wires.map(w => [portKey(w.target, w.targetPort), portKey(w.source, w.sourcePort)]))
  for (const node of netlist.nodes) {
    if (node.kind !== 'mux') continue
    const selector = driver.get(portKey(node.id, 'sel'))!, taken = new Set<string>()
    for (const trace of traces) for (const state of trace) { const value = state.signals[selector] ?? 0n; taken.add(node.cases!.find(c => c.labels.some(l => (value & l.mask) === l.value))?.port ?? 'default') }
    for (const port of node.ports) if (port.direction === 'input' && port.id !== 'sel' && !taken.has(port.id)) untaken.push({ nodeId: node.id, label: `${node.names[0] ?? node.label}: ${port.label}`, line: node.spans[0].line })
  }
  return { toggled: total ? covered / total : 1, stuck, untaken, activity: samples ? toggles / samples : 0 }
}
