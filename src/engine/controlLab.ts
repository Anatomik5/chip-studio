import type { AdderDesign, CoreActivity } from '../types/netlist'
import { commands, memoryGates } from './memoryLab'
import { aluSource } from './aluLab'
import { compile } from './compile'
import { joinFiles } from './files'
import { CircuitSimulator, readSignal } from './simulator'

export const loopStarter = `IN r0
LI r1, 1
LI r3, 0
loop: ADD r3, r0
; SUB ...
; JNZ ...
HALT`
const ops = [...commands, 'JNZ', 'HALT', 'IN'] as const
const fail = (line: number, ru: string, en: string) => ({ error: { line, ru, en } } as const)

export function assemble(text: string) {
  if (text.length > 4096) return fail(1, 'Максимум 4096 символов.', 'Maximum 4096 characters.')
  const labels = new Map<string, number>()
  const rows: { line: number; text: string }[] = []
  for (const [i, raw] of text.split('\n').entries()) {
    let code = raw.split(/[;#]/)[0].trim()
    const label = /^([a-z_]\w*):/i.exec(code)
    if (label) {
      if (labels.has(label[1])) return fail(i+1, 'Метка повторяется.', 'Duplicate label.')
      labels.set(label[1], rows.length)
      code = code.slice(label[0].length).trim()
    }
    if (code) rows.push({ line: i+1, text: code })
  }
  if (!rows.length || rows.length > 16) return fail(rows[16]?.line ?? 1, 'Нужно от 1 до 16 команд.', 'Enter 1 to 16 instructions.')
  const words: number[] = []
  for (const { line, text } of rows) {
    const [name, reg, operand, extra] = text.split(/\s*,\s*|\s+/)
    const op = ops.find(x => x === name.toUpperCase())
    if (!op) return fail(line, 'Неизвестная команда ' + name, 'Unknown instruction ' + name)
    const count = op === 'HALT' ? 0 : op === 'IN' ? 1 : 2
    if (extra !== undefined || (reg !== undefined) !== (count > 0) || (operand !== undefined) !== (count === 2))
      return fail(line, 'Число операндов для ' + op + ' — ' + count, op + ' expects ' + count + ' operands.')
    if (count && !/^r[0-3]$/i.test(reg)) return fail(line, 'Выберите r0…r3.', 'Choose r0…r3.')
    let arg = 0
    if (op === 'JNZ') {
      const target = labels.get(operand)
      if (target === undefined || target >= rows.length) return fail(line, 'Укажите метку перед командой.', 'Use a label attached to an instruction.')
      arg = target
    } else if (op === 'LI' || op === 'ST' || op === 'LD') {
      const max = op === 'LI' ? 15 : 7
      if (!/^\d+$/.test(operand) || +operand > max) return fail(line, 'Нужно число 0…' + max, 'Expected 0…' + max)
      arg = +operand
    } else if (count === 2) {
      if (!/^r[0-3]$/i.test(operand)) return fail(line, 'Второй операнд — r0…r3.', 'Second operand must be r0…r3.')
      arg = +operand[1]
    }
    words.push(ops.indexOf(op)*64 + (count ? +reg[1]*16 : 0) + arg)
  }
  if (!words.includes(9*64)) return fail(rows.at(-1)!.line, 'Добавьте HALT.', 'Add HALT.')
  return { rows, words }
}

const limit = 192
export function controlCore(text: string, design?: AdderDesign, width: 4 | 8 = 4, extra: string[] = []) {
  const asm = assemble(text)
  if ('error' in asm) return { error: asm.error }
  const banks = [asm]
  for (const program of extra) {
    const bank = assemble(program)
    if ('error' in bank) return { error: bank.error }
    banks.push(bank)
  }
  const gates = memoryGates(design)
  const alu = aluSource(gates ?? ['XOR','AND','XOR','AND','OR'], width)
  const bus = '[' + (width-1) + ':0]'
  const rom = banks.map((bank,id) => {
    const words = bank.words.map((word,i) => "        5'd" + i + ": word = 10'd" + word + "; // " + bank.rows[i].text).join('\n')
    return "    2'd" + id + ": begin\n      case (pc)\n" + words +
      "\n        default: invalid = 1'b1;\n      endcase\n    end"
  }).join('\n')
  const rtl = `// phase 0 fetch, 1 decode, 2 execute. PC addresses instructions.
module control_cpu(input clk, input reset, input [3:0] n, ${extra.length ? 'input [1:0] bank, ' : ''}output reg [4:0] pc,
                   output reg [1:0] phase, output reg halted, output fault, output ${bus} out);
  reg ${bus} regs [0:3];
  reg ${bus} ram [0:7];
  reg [9:0] word;
  reg invalid;
  reg [9:0] ir;
  reg [3:0] op, arg;
  reg [1:0] rd;
  always @(*) begin
    word = 10'd0;
    invalid = 1'b0;
    case (${extra.length ? 'bank' : "2'd0"})
${rom}
      default: invalid = 1'b1;
    endcase
  end
  assign fault = invalid;
  assign out = regs[3];
  wire ${bus} a = regs[rd];
  wire ${bus} b = regs[arg[1:0]];
  wire ${bus} y;
  wire C, V, N, Z;
  alu${width} u_alu(.a(a), .b(b), .op(op[2:0]), .y(y), .C(C), .V(V), .N(N), .Z(Z));
  wire ${bus} result = op == 5 ? ${width === 8 ? "{4'd0, arg}" : 'arg'} : op == 7 ? ram[arg[2:0]] : op == 10 ? ${width === 8 ? "{4'd0, n}" : 'n'} : y;
  wire execute = phase == 2 && !halted && !fault;
  wire taken = execute && op == 8 && a != 0;
  wire [4:0] next_pc = taken ? {1'b0, arg} : pc + 5'd1;
  wire write_reg = execute && (op < 6 || op == 7 || op == 10);
  wire write_ram = execute && op == 6;
  always @(posedge clk) begin
    if (reset) begin
      pc <= 0; phase <= 0; halted <= 0; ir <= 0; op <= 0; rd <= 0; arg <= 0;
    end else if (!halted && !fault) begin
      case (phase)
        0: begin ir <= word; phase <= 1; end
        1: begin op <= ir[9:6]; rd <= ir[5:4]; arg <= ir[3:0]; phase <= 2; end
        default: begin
          if (op == 9) halted <= 1;
          else begin
            pc <= next_pc;
            phase <= 0;
            if (write_reg) regs[rd] <= result;
            if (write_ram) ram[arg[2:0]] <= a;
          end
        end
      endcase
    end
  end
endmodule`
  const source = joinFiles([{ name: 'control_cpu.v', text: rtl, off: false }, { name: 'alu' + width + '.v', text: alu, off: false }], 'control_cpu')
  const built = compile(source)
  if (!built.ok || !built.netlist) return { error: fail(1, 'Ошибка сборки ядра.', 'Core compilation failed.').error }
  const net = built.netlist
  function run(n: number, bank = 0) {
    const rows = banks[bank].rows
    const sim = new CircuitSimulator(net)
    if (extra.length) sim.setInput('bank', BigInt(bank))
    sim.setInput('n', BigInt(n))
    const frames = []
    let jumps = 0
    for (let cycle = 0; cycle <= limit; cycle++) {
      const state = cycle ? sim.step() : sim.state()
      const read = (key: string) => Number(readSignal(net, state, key))
      const pc = read('pc'), phase = read('phase'), halted = !!read('halted'), fault = !!read('fault')
      const word = read(phase === 0 ? 'word' : 'ir').toString(2).padStart(10,'0')
      const taken = !!read('taken'), op = ops[read('op')], rd = read('rd'), arg = read('arg')
      const regs = [0,1,2,3].map(i => read('regs[' + i + ']'))
      const action = halted || op === 'HALT' ? 'HALT' : op === 'JNZ' ? 'r' + rd + ' = ' + read('a') + ' → PC ' + read('next_pc')
        : read('write_ram') ? 'RAM[' + arg + '] ← ' + read('a') : 'r' + rd + ' ← ' + read('result')
      const ram = Array.from({ length: 8 }, (_,i) => read('ram[' + i + ']'))
      const activity: CoreActivity = {
        blocks: [], paths: [], rd, a: read('a'), b: read('b'), y: read('y'), result: read('result'),
        nextPc: read('next_pc'), flags: ['C','V','N','Z'].map(read), ir: read('ir').toString(2).padStart(10,'0'),
      }
      if (!halted && !fault) {
        const { blocks, paths } = activity
        if (phase === 0) {
          blocks.push('pc','rom','control')
          paths.push('fetch','latch')
        } else if (phase === 1) blocks.push('control')
        else {
          blocks.push('control')
          if (op !== 'HALT') {
            blocks.push('pc','regs')
            paths.push('decode','branch')
          }
          if (read('op') < 5) {
            blocks.push('alu')
            paths.push('operands','result')
          } else if (op === 'ST' || op === 'LD') {
            blocks.push('ram')
            paths.push(op === 'ST' ? 'store' : 'load')
          }
        }
      }
      frames.push({ width, activity, cycle, pc, phase, halted, fault, word, taken, jumps, regs, ram, op, address: arg, action, out: read('out'),
        instruction: rows[pc]?.text, line: rows[pc]?.line, write: !!read('write_reg'), store: !!read('write_ram') })
      if (halted || fault) break
      if (taken) jumps++
    }
    return frames
  }
  function grade() {
    const checks = [1,2,3,4,5].map(n => {
      const frames = run(n), end = frames.at(-1)!
      const expected = n*(n+1)/2
      const pass = end.halted && !end.fault && end.out === expected && end.jumps === n-1 && end.regs[0] === 0
      return { n, expected, end, pass }
    })
    const tests = checks.map(({n,expected,end}) => 'test N ' + n + '\nreset=1 ' + (extra.length ? 'bank=0 ' : '') + 'n=' + n +
      '\nclock\nreset=0\nclock ' + end.cycle + '\nexpect halted=1 fault=0 out=' + expected + ' regs[0]=0').join('\n')
    return { checks, tests }
  }
  return { source, run, grade, custom: !!gates }
}
