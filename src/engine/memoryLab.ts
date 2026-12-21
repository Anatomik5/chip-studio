import type { AdderDesign, MemoryInstruction } from '../types/netlist'
import { aluOps, buildAlu, truthTable, validGates } from './aluLab'
import { compile } from './compile'
import { joinFiles } from './files'
import { CircuitSimulator, readSignal } from './simulator'

export const commands = [...aluOps, 'LI', 'ST', 'LD'] as const
export const sample: MemoryInstruction[] = [
  { op: 'LI', reg: 0, arg: 5 }, { op: 'LI', reg: 1, arg: 7 }, { op: 'ADD', reg: 0, arg: 1 },
  { op: 'ST', reg: 0, arg: 5 }, { op: 'LD', reg: 3, arg: 2 },
]
export function argCount(op: MemoryInstruction['op']) {
  return op === 'LI' ? 16 : op === 'ST' || op === 'LD' ? 8 : 4
}
export function validProgram(p: unknown): p is MemoryInstruction[] {
  return Array.isArray(p) && p.length === 5 && p.every(i => i && commands.includes(i.op) &&
    Number.isInteger(i.reg) && i.reg >= 0 && i.reg < 4 && Number.isInteger(i.arg) && i.arg >= 0 && i.arg < argCount(i.op))
}
export function memoryGates(value: unknown): AdderDesign | undefined {
  return validGates(value) && truthTable(value, true).every(r => r.pass) ? value : undefined
}

function simulator(source: string) {
  const built = compile(source)
  if (!built.ok || !built.netlist) throw Error(JSON.stringify(built.diagnostics))
  return new CircuitSimulator(built.netlist)
}

// A write enable on one flip-flop, then the same experiment with addressed words.
export function storageBench(stage: number) {
  const depth = [1,4,8][stage]
  const bits = stage === 0 ? 1 : 4
  const addr = stage === 2 ? 3 : 2
  const sim = simulator(`module bench(input clk, input en, input [${bits-1}:0] d, input [${addr-1}:0] addr, output [${bits-1}:0] q);
  ${stage === 0 ? 'reg cell_q; assign q = cell_q;' : 'reg [3:0] cells [0:' + (depth-1) + ']; assign q = cells[addr];'}
  always @(posedge clk) begin
    if (en) ${stage === 0 ? 'cell_q' : 'cells[addr]'} <= d;
  end
endmodule`)
  const target = [1, 9, 12][stage], index = [0,2,5][stage]
  const inspect = (address: number, data: number, enabled: boolean, edge: boolean) => {
    sim.setInput('addr', BigInt(address))
    sim.setInput('d', BigInt(data))
    sim.setInput('en', BigInt(enabled))
    const state = edge ? sim.step() : sim.state()
    const read = (key: string) => Number(readSignal(sim.netlist, state, key))
    const cells = Array.from({ length: depth }, (_, i) => read(stage ? 'cells[' + i + ']' : 'cell_q'))
    const q = read('q')
    const passed = stage === 0 ? edge && !enabled && data === 0 && q === 1 :
      address === index && !enabled && q === target && cells.every((v,i) => i === index || v === 0)
    return { cycle: state.cycle, cells, q, passed, address, data, enabled }
  }
  return { target, index, bits, depth, addr, inspect }
}

export function memoryCore(program: MemoryInstruction[], custom?: AdderDesign) {
  if (!validProgram(program)) throw Error('Invalid memory program')
  const gates = memoryGates(custom)
  const alu = buildAlu(gates ?? ['XOR','AND','XOR','AND','OR'])
  const rom = program.map(({op,reg,arg},i) =>
    "      3'd" + i + ": instr = {3'd" + commands.indexOf(op) + ", 2'd" + reg + ", 4'd" + arg + "}; // " + op).join('\n')
  const rtl = `module memory_cpu(input clk, input reset, output reg [2:0] pc, output halted, output [3:0] out);
  reg [3:0] regs [0:3];
  reg [3:0] ram [0:7];
  reg [8:0] instr;
  always @(*) begin
    case (pc)
${rom}
      default: instr = 9'd0;
    endcase
  end
  assign halted = pc >= 3'd5;
  wire [2:0] op = instr[8:6];
  wire [1:0] rd = instr[5:4];
  wire [2:0] address = instr[2:0];
  wire [3:0] a = regs[rd];
  wire [3:0] b = regs[instr[1:0]];
  wire [3:0] y;
  wire C, V, N, Z;
  alu4 u_alu(.a(a), .b(b), .op(op), .y(y), .C(C), .V(V), .N(N), .Z(Z));
  wire [3:0] result = op == 3'd5 ? instr[3:0] : op == 3'd7 ? ram[address] : y;
  assign out = regs[3];
  always @(posedge clk) begin
    if (reset) pc <= 0;
    else if (!halted) begin
      pc <= pc + 3'd1;
      if (op == 3'd6) ram[address] <= a;
      else regs[rd] <= result;
    end
  end
endmodule`
  const source = joinFiles([{ name: 'memory_cpu.v', text: rtl, off: false }, { name: 'alu4.v', text: alu.source, off: false }], 'memory_cpu')
  const sim = simulator(source)
  const frames = Array.from({ length: 6 }, (_, i) => {
    const state = i ? sim.step() : sim.state()
    const read = (key: string) => Number(readSignal(sim.netlist, state, key))
    const bank = (name: string, n: number) => Array.from({ length: n }, (_, j) => read(name + '[' + j + ']'))
    const pc = read('pc'), op = commands[read('op')], rd = read('rd'), address = read('address')
    const path = read('halted') ? 'HALT' : op === 'ST' ? 'r' + rd + ' → RAM[' + address + ']' :
      (op === 'LD' ? 'RAM[' + address + ']' : op === 'LI' ? 'LI' : read('a') + ' ' + op + ' ' + read('b')) + ' → r' + rd
    return { pc, path, op, address, rd, value: op === 'ST' ? read('a') : read('result'),
      regs: bank('regs',4), ram: bank('ram',8), out: read('out'), halted: !!read('halted') }
  })
  const checks = [frames[0].op === 'LI' && frames[0].rd === 0 && frames[1].regs[0] === 5,
    frames[1].op === 'LI' && frames[1].rd === 1 && frames[2].regs[1] === 7,
    frames[2].op === 'ADD' && frames[2].rd === 0 && frames[3].regs[0] === 12,
    frames[3].op === 'ST' && frames[3].address === 5 && frames[4].ram[5] === 12,
    frames[4].op === 'LD' && frames[4].address === 5 && frames[5].out === 12 && frames[5].halted]
  const tests = 'test Memory path\nreset=1\nclock\nreset=0\n' +
    ['regs[0]=5','regs[1]=7','regs[0]=12','ram[5]=12','out=12 halted=1'].map(s => 'clock\nexpect ' + s).join('\n')
  return { source, frames, checks, tests, custom: !!gates }
}
