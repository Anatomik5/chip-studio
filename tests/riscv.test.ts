import { describe, expect, it } from 'vitest'
import { compile } from '../src/engine/compile'
import { joinFiles, splitFiles } from '../src/engine/files'
import { assemble, disassemble } from '../src/engine/rv32'
import { CircuitSimulator } from '../src/engine/simulator'
import { projects } from '../src/library'

/** Reference model written straight from the RISC-V manual, independent of the Verilog. */
function reference(words: number[], steps: number) {
  const x = new Int32Array(32), ram = new Uint8Array(256), sx = (v: number, b: number) => v << (32 - b) >> (32 - b)
  let pc = 0
  for (let n = 0; n < steps; n++) {
    const w = words[pc >>> 2 & 63] ?? 0, op = w & 127, rd = w >>> 7 & 31, f = w >>> 12 & 7, a = x[w >>> 15 & 31], b = x[w >>> 20 & 31], imm = w >> 20, alt = w >>> 30 & 1
    const alu = (p: number, q: number, sub: boolean) => [sub ? p - q | 0 : p + q | 0, p << (q & 31), p < q ? 1 : 0, p >>> 0 < q >>> 0 ? 1 : 0, p ^ q, alt ? p >> (q & 31) : p >>> (q & 31) | 0, p | q, p & q][f]
    let next = pc + 4 | 0, value: number | undefined
    if (op === 0x33) value = alu(a, b, !!alt && f === 0)
    else if (op === 0x13) value = alu(a, imm, false)
    else if (op === 0x37) value = w & ~4095
    else if (op === 0x17) value = pc + (w & ~4095) | 0
    else if (op === 0x6f) { value = next; next = pc + ((w >> 31) << 20 | (w >>> 12 & 255) << 12 | (w >>> 20 & 1) << 11 | (w >>> 21 & 1023) << 1) | 0 }
    else if (op === 0x67) { value = next; next = (a + imm) & ~1 }
    else if (op === 0x63) { if ([a === b, a !== b, false, false, a < b, a >= b, a >>> 0 < b >>> 0, a >>> 0 >= b >>> 0][f]) next = pc + ((w >> 31) << 12 | (w >>> 7 & 1) << 11 | (w >>> 25 & 63) << 5 | (w >>> 8 & 15) << 1) | 0 }
    else if (op === 3) { const at = a + imm & 255, get = (i: number) => ram[at + i & 255]; value = f === 0 ? sx(get(0), 8) : f === 1 ? sx(get(0) | get(1) << 8, 16) : f === 4 ? get(0) : f === 5 ? get(0) | get(1) << 8 : get(0) | get(1) << 8 | get(2) << 16 | get(3) << 24 }
    else if (op === 0x23) { const at = a + ((w >> 25) << 5 | rd), size = 1 << f; if (at !== 0x400) for (let i = 0; i < size; i++) ram[at + i & 255] = b >>> 8 * i }
    else if (op !== 15) break
    if (value !== undefined && rd) x[rd] = value
    pc = next
  }
  return { pc: pc >>> 0, x: [...x].map(v => v >>> 0), ram: Array.from({ length: 64 }, (_, i) => (ram[i * 4] | ram[i * 4 + 1] << 8 | ram[i * 4 + 2] << 16 | ram[i * 4 + 3] << 24) >>> 0) }
}
const design = projects.find(p => p.id === 'riscv')!.source
const withProgram = (text: string, name = 'program.s') => joinFiles(splitFiles(design).map(f => f.name === 'program.s' ? { ...f, name, text } : f))

describe('assembler', () => {
  it('preserves instructions, comments and line numbers across Windows and Unix files',()=>{
    const lines=['# sum','li a0, 7 # N','sw a0, 1024(zero) // OUT','ecall']
    const expected=assemble(lines.join('\n'))
    expect(expected.lines).toEqual([2,3,4])
    for(const separator of ['\r\n','\r'])expect(assemble(lines.join(separator))).toEqual(expected)
  })
  it('matches encodings from the RISC-V manual and GNU as', () => {
    const cases: [string, number][] = [['addi x1, x0, 5', 0x00500093], ['add x3, x1, x2', 0x002081b3], ['sub x3, x1, x2', 0x402081b3], ['lw x5, 8(x2)', 0x00812283], ['sw x5, 12(x2)', 0x00512623], ['lui x7, 0x12345', 0x123453b7], ['srai x1, x2, 3', 0x40315093], ['jalr x0, 0(x1)', 0x00008067], ['ecall', 0x73], ['ret', 0x00008067], ['nop', 0x13], ['loop: beq x1, x2, loop', 0x00208063], ['loop: jal x1, loop', 0x000000ef]]
    for (const [text, word] of cases) expect(assemble(text), text).toMatchObject({ words: [word], problems: [] })
  })
  it('explains mistakes on their own line', () => expect(assemble('addi a0, a0, 1\nfoo a0\nadd a0, a9, a1\naddi a0, a0, 5000').problems.map(p => p.line)).toEqual([2, 3, 4]))
  it('reads back what it wrote', () => { for (const t of ['add a0, a1, a2', 'lw t0, -4(sp)', 'sh s1, 6(a0)', 'bltu a0, a1, 16', 'srai t1, t2, 31', 'lui a0, 0xfffff']) { const d = disassemble(assemble(t).words[0] | 0); expect(d.text).toBe(t) } })
})
describe('RISC-V core', () => {
  it('matches the handbook trace of the bundled Fibonacci program', () => {
    const compiled = compile(design)
    expect(compiled.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    const sim = new CircuitSimulator(compiled.netlist!)
    const reg = (index: number) => sim.read(`u_regs.regs[${index}]`)
    for (let i = 0; i < 19; i++) sim.step()
    expect(sim.read('u_data.ram[2]')).toBe(1n)

    expect(sim.read('pc')).toBe(0x14n)
    expect([reg(10), reg(11)]).toEqual([1n, 2n])
    sim.step()
    expect(reg(7)).toBe(3n)

    expect(sim.read('pc')).toBe(0x18n)
    expect(reg(11)).toBe(2n)
    sim.step()
    expect(reg(10)).toBe(2n)

    expect(sim.read('pc')).toBe(0x1cn)
    expect(reg(7)).toBe(3n)
    sim.step()
    expect([reg(10), reg(11)]).toEqual([2n, 3n])

    for (let i = 22; i < 80; i++) sim.step()
    expect(sim.read('out')).toBe(55n)
  })
  it('agrees with the reference model on random programs', () => {
    let seed = 99
    const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n }, pick = <T,>(list: T[]) => list[rnd(list.length)], reg = () => `x${rnd(8)}`
    const used = new Set<string>()
    for (let round = 0; round < 40; round++) {
      const lines = Array.from({ length: 8 }, (_, i) => `li x${i}, ${rnd(2) ? rnd(4000) - 2000 : pick([0x7fffffff, -2147483648, -1, 0x12345678])}`)
      for (let i = 0; i < 34; i++) {
        const op = pick(['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and', 'addi', 'slti', 'sltiu', 'xori', 'ori', 'andi', 'slli', 'srli', 'srai', 'lui', 'auipc', 'lw', 'lh', 'lb', 'lhu', 'lbu', 'sw', 'sh', 'sb', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'jal', 'jalr', 'fence'])
        used.add(op)
        const size = /w$/.test(op) ? 4 : /h/.test(op) ? 2 : 1
        lines.push(/^(l[whb]|s[whb]$)/.test(op) && op !== 'lui' ? `${op} ${reg()}, ${rnd(256 / size) * size}(x0)` : /^b/.test(op) ? `${op} ${reg()}, ${reg()}, l${i + 1}` : op === 'jal' ? `jal ${reg()}, l${i + 1}` : op === 'jalr' ? `auipc x9, 0\njalr ${reg()}, 8(x9)` : op === 'lui' || op === 'auipc' ? `${op} ${reg()}, ${rnd(1 << 20)}` : op === 'fence' ? op : /i$/.test(op) && /^s[lr][la]/.test(op) ? `${op} ${reg()}, ${reg()}, ${rnd(32)}` : /i/.test(op) ? `${op} ${reg()}, ${reg()}, ${rnd(4096) - 2048}` : `${op} ${reg()}, ${reg()}, ${reg()}`, `l${i + 1}:`)
      }
      const source = lines.join('\n'), program = assemble(source)
      expect(program.problems).toEqual([])
      if (program.words.length > 64) continue
      const result = compile(withProgram(source))
      expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
      const sim = new CircuitSimulator(result.netlist!)
      for (let i = 0; i < 70; i++) sim.step()
      const want = reference(program.words.map(w => w | 0), 70)
      expect(sim.read('pc'), source).toBe(BigInt(want.pc))
      for (let i = 1; i < 32; i++) expect(sim.read(`u_regs.regs[${i}]`), `x${i}\n${source}`).toBe(BigInt(want.x[i]))
      for (let i = 0; i < 64; i++) expect(sim.read(`u_data.ram[${i}]`), `ram ${i}\n${source}`).toBe(BigInt(want.ram[i]))
    }
    expect(used.size).toBe(38)
  }, 60000)
  it('also accepts a ready hex file, and points at mistakes in the assembly', () => {
    const hex = assemble('li a0, 7\nli t0, 0x400\nsw a0, 0(t0)\necall').words.map(w => w.toString(16).padStart(8, '0')).join('\n'), sim = new CircuitSimulator(compile(withProgram(hex, 'program.hex')).netlist!)
    for (let i = 0; i < 6; i++) sim.step()
    expect(sim.read('out')).toBe(7n)
    const broken = compile(withProgram('li a0, 1\nadd a0, a1'))
    expect(broken.diagnostics.find(d => d.code === 'assembly')!.span.line).toBe(3)
  })
})
describe('functions and generate', () => {
  const run = (source: string, inputs: Record<string, bigint> = {}) => { const r = compile(source); expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]); const sim = new CircuitSimulator(r.netlist!); for (const [k, v] of Object.entries(inputs)) sim.setInput(k, v); return sim }
  it('functions with loops, locals, outer signals and constant use', () => {
    const sim = run(`module t(input [7:0] a, input [7:0] k, output [3:0] n, output [7:0] m, output [4:0] w);
      function [3:0] ones(input [7:0] v); integer i; begin ones = 0; for (i = 0; i < 8; i = i + 1) ones = ones + v[i]; end endfunction
      function [7:0] bigger; input [7:0] x, y; if (x > y) bigger = x; else bigger = y; endfunction
      function integer log2(input integer v); begin v = v - 1; for (log2 = 0; v > 0; log2 = log2 + 1) v = v >> 1; end endfunction
      localparam W = log2(16);
      assign n = ones(a), m = bigger(a, k), w = W; endmodule`, { a: 0b10110001n, k: 200n })
    expect([sim.read('n'), sim.read('m'), sim.read('w')]).toEqual([4n, 200n, 4n])
  })
  it('generate loops build a ripple adder with instances and local wires', () => {
    const sim = run(`module fa(input a, input b, input c, output s, output o); assign {o, s} = a + b + c; endmodule
      module t #(parameter N = 8)(input [N-1:0] a, input [N-1:0] b, output [N:0] s); wire [N:0] c; assign c[0] = 1'b0; genvar i;
      generate for (i = 0; i < N; i = i + 1) begin : bit_slice wire t; fa u(.a(a[i]), .b(b[i]), .c(c[i]), .s(t), .o(c[i+1])); assign s[i] = t; end endgenerate assign s[N] = c[N]; endmodule`, { a: 200n, b: 99n })
    expect(sim.read('s')).toBe(299n)
    expect(sim.netlist.signals.bit_slice_3_t.hdl).toBe('bit_slice[3].t')
    expect(sim.netlist.signals['bit_slice_3_u.s'].hdl).toBe('bit_slice[3].u.s')
  })
  it('generate if and case choose what to build', () => {
    const at = (mode: number) => run(`module t(input [3:0] a, output [3:0] y); parameter M = ${mode}; generate if (M == 0) assign y = a; else case (M) 1: begin : inv wire [3:0] n = ~a; assign y = n; end default: assign y = 4'd9; endcase endgenerate endmodule`, { a: 5n }).read('y')
    expect([at(0), at(1), at(2)]).toEqual([5n, 10n, 9n])
  })
  it('still helps a beginner who forgot always', () => expect(compile('module t(input a, output reg y); if (a) y = 1; endmodule').diagnostics.some(d => /always/.test(d.message.en))).toBe(true))
})
