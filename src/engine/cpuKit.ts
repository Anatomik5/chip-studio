import type { KitBlock, KitDesign, KitInstruction } from '../types/netlist'
import { compile } from './compile'
import { CircuitSimulator, readSignal } from './simulator'
import { joinFiles } from './files'

export const sockets: KitBlock[] = ['pc', 'rom', 'alu', 'acc']
export const operations: KitInstruction['op'][] = ['load', 'add', 'sub', 'xor']
export const starterKit: KitDesign = {
  blocks: [], width: 8,
  program: [{ op: 'load', value: 5 }, { op: 'add', value: 4 }, { op: 'sub', value: 2 }],
}

export function validKit(d: KitDesign) {
  return d && [4, 8].includes(d.width) && Array.isArray(d.blocks) &&
    d.blocks.every(b => sockets.includes(b)) && new Set(d.blocks).size === d.blocks.length &&
    Array.isArray(d.program) && d.program.length >= 1 && d.program.length <= 8 &&
    d.program.every(i => i && operations.includes(i.op) && Number.isInteger(i.value) && i.value >= 0 && i.value <= 15)
}

/** A 4-bit immediate and two opcode bits. The default ROM entry halts the core. */
export function buildKit(d: KitDesign) {
  if (!validKit(d)) throw Error('Invalid processor kit')
  const has = (block: KitBlock) => d.blocks.includes(block)
  const bus = '[' + (d.width - 1) + ':0]'
  const cases = d.program.map(({ op, value }, i) =>
    "      4'd" + i + ": instruction = 6'h" + (operations.indexOf(op) * 16 + value).toString(16).padStart(2, '0') + '; // ' + op + ' ' + value)
  const modules: Record<KitBlock, string> = {
    pc: `module counter(input clk, input reset, input hold, output reg [3:0] address);
  always @(posedge clk) begin
    if (reset) address <= 4'd0;
    else if (!hold) address <= address + 4'd1;
  end
endmodule`,
    rom: `module program_rom(input [3:0] address, output reg [5:0] instruction, output reg stop);
  always @(*) begin
    instruction = 6'd0;
    stop = 1'b0;
    case (address)
${cases.join('\n')}
      default: stop = 1'b1;
    endcase
  end
endmodule`,
    alu: `module calculate(input [5:0] instruction, input ${bus} previous, output reg ${bus} result);
  wire ${bus} operand = ${d.width === 8 ? "{4'd0, instruction[3:0]}" : 'instruction[3:0]'};
  always @(*) begin
    case (instruction[5:4])
      2'd0: result = operand;
      2'd1: result = previous + operand;
      2'd2: result = previous - operand;
      default: result = previous ^ operand;
    endcase
  end
endmodule`,
    acc: `module accumulator(input clk, input reset, input hold, input ${bus} data, output reg ${bus} value);
  always @(posedge clk) begin
    if (reset) value <= ${d.width}'d0;
    else if (!hold) value <= data;
  end
endmodule`,
  }
  const top = `module first_cpu(input clk, input reset, output ${bus} out, output halted);
  wire [3:0] pc;
  wire [5:0] instr;
  wire ${bus} result;
  ${has('pc') ? 'counter u_pc(.clk(clk), .reset(reset), .hold(halted), .address(pc));' : "assign pc = 4'd0;"}
  ${has('rom') ? 'program_rom u_rom(.address(pc), .instruction(instr), .stop(halted));' : "assign instr = 6'd0; assign halted = 1'b1;"}
  ${has('alu') ? 'calculate u_alu(.instruction(instr), .previous(out), .result(result));' : 'assign result = ' + d.width + "'d0;"}
  ${has('acc') ? 'accumulator u_acc(.clk(clk), .reset(reset), .hold(halted), .data(result), .value(out));' : 'assign out = ' + d.width + "'d0;"}
endmodule`
  const source = joinFiles([{ name: 'first_cpu.v', text: top, off: false },
    ...sockets.filter(has).map(b => ({ name: b + '.v', text: modules[b], off: false }))], 'first_cpu')
  const compiled = compile(source)
  if (!compiled.ok || !compiled.netlist || d.blocks.length !== sockets.length) return { source, compiled }
  const net = compiled.netlist
  const sim = new CircuitSimulator(net)
  const frames = Array.from({ length: d.program.length + 1 }, (_, index) => {
    const state = index ? sim.step() : sim.state()
    const read = (name: string) => Number(readSignal(net, state, name))
    const op = d.program[read('pc')]?.op
    const wrapped = op === 'add' ? read('result') < read('out') : op === 'sub' && read('result') > read('out')
    return { cycle: state.cycle, pc: read('pc'), instr: read('instr'), result: read('result'), out: read('out'), halted: !!read('halted'), wrapped }
  })
  const tests = ['test CPU', 'reset=1', 'clock', 'reset=0', ...frames.map((f, i) =>
    (i ? 'clock\n' : '') + 'expect out=' + f.out + ' halted=' + Number(f.halted))].join('\n')
  return { source, compiled, frames, tests }
}
