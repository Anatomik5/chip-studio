/**
 * Shared, renderer-independent circuit contract.
 * The engine produces these objects, the UI renders them, the agent reads them.
 * Signal values are unsigned bigint, always masked to the width of their port.
 */
export type PortDirection = 'input' | 'output'
export type SignalValue = bigint
export type Lang = 'ru' | 'en'
export type Replacement = 'LRU' | 'FIFO' | 'Random'
export type BenchmarkCore = 'single'|'serial'|'pipeline'|'plain'|'forward'|'predict'|'direct'|Replacement
export interface BenchmarkRow {
  core:BenchmarkCore
  status:'ok'|'limit'|'fault'|'mismatch'|'unexpected'|'unverified'
  cycles:number
  retired:number
  out:number
  cpi?:number
  ipc?:number
  costs:{instructions:number; registers:number; memory:number; branches:number; micro:number; other:number}
}
export interface CacheConfig {
  ways?:1|2
  policy?:Replacement
  l1:number
  l2:number
  ram:number
  lines:number
}
export interface CacheAccess {
  sets?:{level:string; index:number; way:number; tags:(number|null)[]; evicted?:number}[]
  level:'L1'|'L2'|'RAM'
  address:number
  store:boolean
  elapsed:number
  latency:number
}
export interface PipelineCycle {
  branch?:{predicted:boolean; taken:boolean; slot:number; fetched:number; before:number; after:number; next:number}
  access?:CacheAccess
  cycle:number
  pcs:(number|null)[]
  stall:number[]
  bypass:{from:'MEM'|'WB'; register:number; value:number}[]
  flush:boolean
  hold:boolean
  stop:boolean
  micro:number
  write?:{register:number; value:number}
  memory?:{address:number; value:number; store:boolean}
  out:number
}
export interface LocalizedText { ru: string; en: string }
export type RvImage = {program:string;words:number} | {error:LocalizedText}
export type RvCBuild = {program:string;words:number;sourceLines:number[]} | {error:LocalizedText;line:number}

export type RiscPath = 'fetch' | 'decode' | 'advance' | 'control' | 'compare' | 'operands' | 'immediate' | 'feedback' | 'result' | 'address' | 'store' | 'load' | 'output' | 'bypass' | 'aluStore'
export interface Writeback {
  source: 'alu' | 'a' | 'b' | 'ram'
  destination: 'rd' | 'ram'
  when: 'always' | 'zero' | 'nonzero'
}
export interface RiscActivity {
  micro: { step:number; temp:number; hold:boolean; pulse:number; save:boolean }
  alu: number
  memory: number
  selected: number
  enabled: boolean
  stages: number[]
  paths: RiscPath[]
  rule: number
  ra: number
  rb: number
  a: number
  operandB: number
  old: number
}
export type RiscOperator = '+' | '-' | '&' | '|' | '^' | '*' | '<<' | '>>'
export type MicroInput = 'A' | 'B' | 'D' | 'Z' | 'T'
export interface MicroStep {
  left: MicroInput
  right: MicroInput
  op: RiscOperator
  pulse: number
}
export type AluSource = 'A' | 'B' | 'D' | 'Z' | 'Y1' | 'Y2' | 'Y3'
export interface AluStage { left: AluSource; right: AluSource; op: RiscOperator }
export type RiscAction = 'alu' | 'imm' | 'load' | 'store' | 'bne' | 'beq' | 'out' | 'halt'
export interface RiscRule {
  microcode?: MicroStep[]
  writeback?: Writeback
  stages?: AluStage[]
  name: string
  opcode: number
  action: RiscAction
  operandB?: 'rb' | 'imm'
  operator?: RiscOperator
  combine?: RiscOperator
}
export interface MiniArray { name:string; base:number; size:number }
export interface MiniFrame { name:string; base:number; returnId:number; args:number[] }
export interface MiniStop {cycle:number;line:number}
export interface MiniPrediction {
  cycle:number
  target:string
  before:number
  after:number
  evidence:string
}
export interface RiscDesign {
  miniSource?:string
  expectedOut?: number
  execution?: 'single' | 'serial' | 'pipeline'
  name: string
  width: 16 | 32
  registers: 4 | 8 | 16
  rules: RiscRule[]
  program: string
}

export interface InstructionDraft {
  width: RiscDesign['width']
  registers: RiscDesign['registers']
  execution: NonNullable<RiscDesign['execution']>
  mnemonic: string
  opcode: string
  operator: RiscOperator
  combine: RiscOperator | ''
  program?: string
  expected: string
}

/** Half-open character range in the Verilog source plus 1-based line numbers. */
export interface SourceSpan { from: number; to: number; line: number; endLine: number }
export interface HdlSymbol {
  name: string
  kind: string
  owner: string
  definition: SourceSpan
  uses: SourceSpan[]
  width?: number
  range?: string
}
export interface SymbolIndex {
  modules: HdlSymbol[]
  scopes: { span: SourceSpan; symbols: HdlSymbol[] }[]
  occurrences: Map<number, HdlSymbol>
}

export interface Port { id: string; label: string; direction: PortDirection; width: number }

export type NodeKind =
  | 'input' | 'output'   // pins of the top module
  | 'port'               // pin of a nested module instance (a zero-delay buffer)
  | 'register' | 'memory'
  | 'const' | 'op' | 'mux' | 'slice' | 'concat' | 'extend'
  | 'error'              // placeholder for source that could not be understood

export type OpCode =
  | 'ADD' | 'SUB' | 'MUL' | 'DIV' | 'MOD' | 'NEG'
  | 'AND' | 'OR' | 'XOR' | 'NOT'
  | 'EQ' | 'NE' | 'LT' | 'LE' | 'GT' | 'GE'
  | 'SHL' | 'SHR' | 'SAR'
  | 'RAND' | 'ROR' | 'RXOR'

/** A mux arm is taken when (selector & mask) === value for any of its labels. First match wins. */
export interface MuxCase { port: string; labels: { value: bigint; mask: bigint }[] }

export interface CircuitNode {
  id: string
  label: string
  kind: NodeKind
  /** Instance path: '' for the top module, 'u_alu' or 'cpu.u_alu' below it. */
  path: string
  ports: Port[]
  /** Every source fragment that produced this node. */
  spans: SourceSpan[]
  /** Verilog names of the nets driven by this node. */
  names: string[]
  op?: OpCode
  signed?: boolean
  value?: bigint                                      // const
  low?: number                                        // slice
  cases?: MuxCase[]                                   // mux (port 'default' is the fallback)
  memory?: { depth: number; width: number; init: bigint[]; reads: number; writes: number }
  init?: bigint                                       // register power-up value
  asyncReset?: 'high' | 'low'                         // register has an 'arst' port
  pin?: PortDirection                                 // port
}

export interface Wire { id: string; source: string; sourcePort: string; target: string; targetPort: string; width: number }
export interface ModuleInstance { path: string; name: string; module: string; span: SourceSpan }
export interface NamedSignal {
  name: string; path: string; node: string; port: string; width: number; signed: boolean
  kind: 'input' | 'output' | 'register' | 'wire' | 'memory'; span: SourceSpan
  /** Set on a register that is already visible from outside under this shorter name, so lists show it once. */
  aliasOf?: string
  /** Name in other Verilog tools, when it differs: copies made by generate are `gen[0].x` there and `gen_0_x` here. */
  hdl?: string
}
export interface Netlist {
  name: string
  nodes: CircuitNode[]
  wires: Wire[]
  instances: ModuleInstance[]
  /** Hierarchical Verilog name -> net. */
  signals: Record<string, NamedSignal>
  /** Name of the top-level clock input, when the design is sequential. */
  clock?: string
  clockEdge?: 'posedge' | 'negedge'
}

/** Everything the UI needs to draw a moment in time, and the simulator needs to return to it. */
export interface ClockCycleState {
  cycle: number
  signals: Record<string, SignalValue>
  registers: Record<string, SignalValue>
  memories: Record<string, SignalValue[]>
}

export type CourseChapter = 'kit' | 'alu' | 'memory' | 'control'
export type CoreBlock = 'pc' | 'rom' | 'control' | 'regs' | 'alu' | 'ram'
export type CorePath = 'fetch' | 'latch' | 'branch' | 'decode' | 'operands' | 'result' | 'load' | 'store'
export interface CoreActivity {
  blocks: CoreBlock[]
  paths: CorePath[]
  a: number
  b: number
  y: number
  rd: number
  result: number
  nextPc: number
  flags: number[]
  ir: string
}
export interface CoreExperiment {
  width: 4 | 8
  program: string
}
export interface CourseProject {
  experiment?: CoreExperiment
  name: string
  last?: CourseChapter
  done: CourseChapter[]
  kit: { stage: number; cursor: number; design: KitDesign }
  alu: { stage: number; gates: AdderDesign }
  memory: { stage: number; program: MemoryInstruction[] }
  control: { stage: number; draft: string; input: number }
}
export interface CourseCheck {
  id: CourseChapter
  pass: boolean
  detail: LocalizedText
}
export interface MemoryInstruction {
  op: 'LI' | 'ADD' | 'SUB' | 'AND' | 'OR' | 'XOR' | 'ST' | 'LD'
  reg: number
  arg: number
}
export type AdderGate = 'AND' | 'OR' | 'XOR'
export type AdderDesign = [AdderGate, AdderGate, AdderGate, AdderGate, AdderGate]
export type KitBlock = 'pc' | 'rom' | 'alu' | 'acc'
export interface KitInstruction { op: 'load' | 'add' | 'sub' | 'xor'; value: number }
export interface KitDesign { blocks: KitBlock[]; width: 4 | 8; program: KitInstruction[] }

export interface CpuDesign {
  ramNs?: number
  mhz?: number
  timer?: boolean
  rom: number
  ram: number
  leds: number
  input: number
  program: string
}
export interface CpuPath {
  op:string
  reads:string[]
  alu?:number
  branch?:boolean
  target?:number
  memory?:{name:'RAM'|'OUT'|'TIMER';address:number;store:boolean;value:number}
  write?:{name:string;value:number}
}
export interface CpuReading {
  path:CpuPath
  waitCycles: number
  remaining: number
  instructions: number
  explanation: LocalizedText
  leds: number
  cycle: number
  pc: number
  line: number
  command: string
  output: number
  writes: { cycle: number; value: number }[]
  registers: number[]
  ram: number[]
  changed: number[]
  loads: number
  stores: number
  taken: number
  stop?: 'halt' | 'limit' | 'address' | 'unknown' | 'breakpoint'
}

export type Severity = 'error' | 'warning' | 'info'
export interface Diagnostic {
  code: string
  severity: Severity
  message: LocalizedText
  /** What to do about it, in beginner language. */
  hint?: LocalizedText
  span: SourceSpan
  related?: SourceSpan[]
  nodeIds: string[]
}

export const portKey = (nodeId: string, portId: string) => `${nodeId}:${portId}`
export const maskFor = (width: number): bigint => (1n << BigInt(width)) - 1n
export const bitLength = (value: bigint): number => value <= 0n ? 0 : value.toString(2).length
export const formatSignal = (value: SignalValue, width: number) =>
  width === 1 ? String(value & 1n) : `0x${(value & maskFor(width)).toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0')}`

export type WireEnds = Pick<Wire, 'source' | 'sourcePort' | 'target' | 'targetPort'>
/** The only gate through which wires may enter a netlist: output -> input, identical widths. */
export function validateWire(netlist: Pick<Netlist, 'nodes'>, wire: WireEnds, index?: Map<string, CircuitNode>): { ok: boolean; error?: string; width?: number } {
  const find = (id: string) => index ? index.get(id) : netlist.nodes.find(n => n.id === id)
  const source = find(wire.source)?.ports.find(p => p.id === wire.sourcePort)
  const target = find(wire.target)?.ports.find(p => p.id === wire.targetPort)
  if (!source || !target) return { ok: false, error: 'Both connection ports must exist.' }
  if (source.direction !== 'output' || target.direction !== 'input') return { ok: false, error: 'Connect an output port to an input port.' }
  if (source.width !== target.width) return { ok: false, error: `Bit-width mismatch: ${source.width}-bit to ${target.width}-bit.` }
  return { ok: true, width: source.width }
}
