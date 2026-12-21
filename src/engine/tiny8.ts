import type { ClockCycleState, Netlist } from '../types/netlist'
import { readSignal } from './simulator'

/** True for any design that exposes the Tiny8 instruction bus, including edited and broken versions. */
export const isTiny8 = (net: Netlist) => ['pc', 'instr', 'opcode', 'rd', 'rs', 'imm', 'result', 'halted', 'jump', 'reg_write', 'reset', 'out'].every(name => net.signals[name]) && net.signals['u_regs.regs']?.kind === 'memory'

// Decode the instruction currently on the ROM bus. The ALU and control
// signals come from the simulation, including when revisiting a past frame.
export function tinyFrame(net: Netlist, state: ClockCycleState) {
  const read = (name: string) => Number(readSignal(net, state, name))
  const registers = [0, 1, 2, 3].map(i => read('u_regs.regs[' + i + ']'))
  const pc = read('pc'), instr = read('instr'), result = read('result'), out = read('out')
  const reset = !!read('reset'), halted = !!read('halted'), jump = !!read('jump')
  const rd = read('rd'), rs = read('rs'), imm = read('imm'), opcode = read('opcode')
  const op = ['NOP','LDI','MOV','ADD','SUB','AND','OR','XOR','JMP','JNZ','OUT'][opcode] ?? (halted ? 'HLT' : 'NOP')
  const operands = ['LDI','JNZ'].includes(op) ? ' r' + rd + ', ' + imm :
    op === 'OUT' ? ' r' + rd : op === 'JMP' ? ' ' + imm :
    opcode >= 2 && opcode <= 7 ? ' r' + rd + ', r' + rs : ''
  return { pc, instr, registers, out, reset, halted, jump, rd, rs, imm, result, op,
    command: reset ? 'RESET' : op + operands, write: !reset && !!read('reg_write') }
}
