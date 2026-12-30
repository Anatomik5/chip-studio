import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compile } from '../src/engine/compile'
import { isTestbench, joinFiles, restoreFiles, splitFiles } from '../src/engine/files'
import { CircuitSimulator } from '../src/engine/simulator'
import { validateWire } from '../src/types/netlist'

const example = (name: string) => readFileSync(`examples/${name}`, 'utf8')
const simulate = (source: string) => {
  const result = compile(source)
  expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
  return new CircuitSimulator(result.netlist!)
}
/** Evaluates `expression` with the given declarations as a combinational module. */
const evaluate = (declarations: string, expression: string, width: number, inputs: Record<string, bigint>) => {
  const sim = simulate(`module t(${declarations}, output [${width - 1}:0] y); assign y = ${expression}; endmodule`)
  for (const [name, value] of Object.entries(inputs)) sim.setInput(name, value)
  return sim.read('y')
}
const codes = (source: string) => compile(source).diagnostics.map(d => d.code)

describe('expressions follow Verilog width and sign rules', () => {
  const ab = 'input [3:0] a, input [3:0] b'
  it.each([
    ['a + b', 5, 16n], ['a + b', 4, 0n], ['(a + b) >> 1', 4, 0n], ['{1\'b0, a} + b', 5, 16n], ['a - b', 4, 14n], ['a - b', 8, 254n],
    ['a * b', 8, 63n], ['~a', 8, 0xf8n], ['{a, b}', 8, 0x79n], ['{2{a}}', 8, 0x77n], ['a == 7', 1, 1n], ['a < b', 1, 1n], ['$signed(a) < $signed(b)', 1, 0n],
    ['$signed(b) >>> 1', 4, 0xcn], ['b >> 1', 4, 4n], ['a << 2', 6, 28n], ['a << b[1:0]', 8, 14n], ['&a', 1, 0n], ['|a', 1, 1n], ['^a', 1, 1n], ['~^a', 1, 0n],
    ['a[2] ? a : b', 4, 7n], ['b[3:2]', 2, 2n], ['b[a[1:0]]', 1, 1n], ['b / 4', 4, 2n], ['b % 4', 4, 1n], ['-a', 4, 9n], ['!a', 1, 0n], ['a && b', 1, 1n], ["8'hF0 | a", 8, 0xf7n],
    ['$signed(b)', 8, 0xf9n], ['a + b == 16', 1, 1n], ['(a + b) == 5\'d16', 1, 1n], ['a - b < 0', 1, 0n], ['b[a[1:0] -: 2]'.replace('a[1:0]', '3'), 2, 2n], ['b[1 +: 2]', 2, 0n], ['2 ** 3', 4, 8n],
  ])('%s -> %i bits', (expression, width, expected) => expect(evaluate(ab, expression, width, { a: 7n, b: 9n })).toBe(expected))
  it('handles buses wider than 53 bits', () => expect(evaluate('input [63:0] a', "a + 64'd1", 64, { a: (1n << 64n) - 2n })).toBe((1n << 64n) - 1n))
})

describe('bundled examples', () => {
  it('simple_alu adds, xors and flags zero', () => {
    const sim = simulate(example('simple_alu.v'))
    sim.setInput('a', 5n); sim.setInput('b', 11n)
    expect([sim.read('result'), sim.read('zero')]).toEqual([0n, 1n])
    sim.setInput('op', 1n)
    expect([sim.read('result'), sim.read('zero')]).toEqual([14n, 0n])
  })
  it('mini_cpu keeps its conditions, memory and reset', () => {
    const sim = simulate(example('mini_cpu.v'))
    sim.step(); sim.step()
    expect(sim.read('pc')).toBe(2n)
    sim.setInput('reset', 1n)
    expect(sim.read('pc')).toBe(0n) // asynchronous: no clock edge needed
    sim.setInput('reset', 0n); sim.setInput('instruction_in', 0x21n); sim.step()
    expect(sim.read('registers[1]')).toBe(0n)
    expect(sim.read('pc')).toBe(1n)
  })
})

describe('sequential logic', () => {
  it('updates all registers at once', () => {
    const sim = simulate('module t(input clk, output reg [1:0] a, output reg [1:0] b); initial begin a = 1; b = 2; end always @(posedge clk) begin a <= b; b <= a; end endmodule')
    sim.step()
    expect([sim.read('a'), sim.read('b')]).toEqual([2n, 1n])
  })
  it('writes and reads memory, and can travel back', () => {
    const sim = simulate('module t(input clk, input we, input [1:0] ad, input [7:0] d, output [7:0] q); reg [7:0] m [0:3]; always @(posedge clk) if (we) m[ad] <= d; assign q = m[ad]; endmodule')
    sim.setInput('we', 1n); sim.setInput('ad', 2n); sim.setInput('d', 99n)
    const before = sim.state()
    sim.step()
    expect([sim.read('q'), sim.read('m[2]'), sim.read('m[1]')]).toEqual([99n, 99n, 0n])
    sim.restore(before)
    expect([sim.read('q'), sim.cycle]).toEqual([0n, 0])
  })
  it('unrolls loops and supports part writes', () => {
    const sim = simulate('module t(input [7:0] x, output reg [7:0] y, output reg [3:0] n); integer i; always @(*) begin n = 0; for (i = 0; i < 8; i = i + 1) begin y[7 - i] = x[i]; n = n + x[i]; end end endmodule')
    sim.setInput('x', 0b00010111n)
    expect([sim.read('y'), sim.read('n')]).toEqual([0b11101000n, 4n])
  })
  it('resolves hierarchy, parameters and casez', () => {
    const sim = simulate(`module add #(parameter W = 4, D = 1) (input [W-1:0] i, output [W-1:0] o); assign o = i + D; endmodule
      module t(input [7:0] x, output [7:0] y, output reg [1:0] k); wire [7:0] m; add #(.W(8), .D(3)) u0(.i(x), .o(m)); add #(8) u1(m, y);
      always @(*) casez (x[3:0]) 4'b1???: k = 3; 4'b01??: k = 2; 4'b001?: k = 1; default: k = 0; endcase endmodule`)
    sim.setInput('x', 6n)
    expect([sim.read('y'), sim.read('k'), sim.read('u0.o')]).toEqual([10n, 2n, 9n])
  })
  it('matches casez wildcards for constant and live selectors without a clock edge', () => {
    const source = `module simple_alu(input a, output reg fixed_y, output reg live_y);
      always @* begin
        casez (2'b11)
          2'b1?: fixed_y = ~a;
          default: fixed_y = a;
        endcase
        casez ({1'b1, ~a})
          2'b1?: live_y = ~a;
          default: live_y = a;
        endcase
      end
    endmodule`
    const sim = simulate(source)
    expect([sim.read('fixed_y'), sim.read('live_y')]).toEqual([1n, 1n])
    sim.setInput('a', 1n)
    expect([sim.read('fixed_y'), sim.read('live_y')]).toEqual([0n, 0n])
    expect(codes(source)).not.toContain('unknown-value')
  })
  it('keeps casez priority when a wildcard follows a variable label', () => {
    const sim = simulate(`module t(input [1:0] a, output reg [1:0] y);
      always @* casez (2'b11)
        a: y = 1;
        2'b0?, 2'b?1: y = 2;
        2'b11: y = 3;
        default: y = 0;
      endcase endmodule`)
    expect(sim.read('y')).toBe(2n)
    sim.setInput('a', 3n)
    expect(sim.read('y')).toBe(1n)
  })
  it('falls through to default when a fixed bit of a casez pattern differs', () => {
    const sim = simulate(`module t(input a, output reg y);
      always @* casez (2'b01)
        2'b1?: y = ~a;
        default: y = a;
      endcase endmodule`)
    expect(sim.read('y')).toBe(0n)
    sim.setInput('a', 1n)
    expect(sim.read('y')).toBe(1n)
  })
  it('does not mistake a ripple carry bus for a loop', () => {
    const sim = simulate(`module fa(input a, input b, input c, output s, output co); assign s = a ^ b ^ c; assign co = (a & b) | (c & (a ^ b)); endmodule
      module t(input [1:0] a, input [1:0] b, output [1:0] s, output co); wire [2:0] c; assign c[0] = 1'b0; fa f0(a[0], b[0], c[0], s[0], c[1]); fa f1(a[1], b[1], c[1], s[1], c[2]); assign co = c[2]; endmodule`)
    sim.setInput('a', 3n); sim.setInput('b', 3n)
    expect([sim.read('s'), sim.read('co')]).toEqual([2n, 1n])
  })
})

describe('diagnostics', () => {
  it.each([
    ['missing-semicolon', 'module t(input a, output y); wire q = a\n assign y = q; endmodule'],
    ['undeclared', 'module t(input a, output y); assign y = b; endmodule'],
    ['width-truncation', 'module t(input [7:0] a, output [3:0] y); assign y = a; endmodule'],
    ['latch', 'module t(input a, input b, output reg y); always @(*) if (a) y = b; endmodule'],
    ['comb-loop', 'module t(input a, output y); wire q; assign q = ~q ^ a; assign y = q; endmodule'],
    ['multiple-drivers', 'module t(input a, input b, output y); assign y = a; assign y = b; endmodule'],
    ['undriven', 'module t(input a, output y); wire q; assign y = a & q; endmodule'],
    ['assign-to-reg', 'module t(input a, output reg y); assign y = a; endmodule'],
    ['wire-in-always', 'module t(input a, output y); always @(*) y = a; endmodule'],
    ['blocking-in-clocked', 'module t(input clk, input a, output reg y); always @(posedge clk) y = a; endmodule'],
    ['unknown-module', 'module t(input a, output y); foo u(a, y); endmodule'],
    ['unknown-port', 'module f(input a, output b); assign b = a; endmodule module t(input a, output y); f u(.a(a), .z(y)); endmodule'],
    ['input-driven', 'module t(input a, output y); assign a = 1; assign y = a; endmodule'],
    ['derived-clock', 'module t(input clk, input a, output reg y); wire g = clk & a; always @(posedge g) y <= a; endmodule'],
    ['missing-end', 'module t(input clk, output reg y); always @(posedge clk) begin y <= 1;\nendmodule'],
    ['index-range', 'module t(input [3:0] a, output y); assign y = a[4]; endmodule'],
    ['unsupported', 'module t(input a, output y); task x; endtask assign y = a; endmodule'],
    ['empty', ''],
  ])('reports %s', (code, source) => expect(codes(source)).toContain(code))
  it('points at the line and highlights the schematic', () => {
    const { diagnostics, netlist } = compile('module t(input a,\n output reg y);\n always @(*)\n  if (a) y = 1;\nendmodule'), latch = diagnostics.find(d => d.code === 'latch')!
    expect(latch.span.line).toBe(4)
    expect(latch.nodeIds.length).toBeGreaterThan(0)
    expect(latch.nodeIds.every(id => netlist!.nodes.some(n => n.id === id))).toBe(true)
  })
  it('reports several independent errors and still draws the rest', () => {
    const r = compile('module t(input a, output x, output y);\n assign x = (a;\n assign y = zz;\n wire ok = a;\nendmodule')
    expect(r.diagnostics.filter(d => d.severity === 'error').length).toBe(2)
    expect(r.netlist!.nodes.filter(n => n.kind === 'error').length).toBe(2)
  })
  it('never throws on damaged source', () => {
    const source = example('mini_cpu.v')
    for (let i = 0; i < source.length; i += 3) { compile(source.slice(0, i)); compile(source.slice(0, i) + source.slice(i + 5)) }
  })
  it('only emits wires that pass validation', () => {
    const { netlist } = compile(example('mini_cpu.v'))
    for (const wire of netlist!.wires) expect(validateWire(netlist!, wire).ok).toBe(true)
  })
})

describe('agreement with Yosys', () => {
  it('matches recorded answers for 720 random expressions on 8 input vectors each', () => {
    const { modules } = JSON.parse(readFileSync('tests/fixtures/yosys-expressions.json', 'utf8')) as { modules: { source: string; vectors: { in: Record<string, number>; out: number[] }[] }[] }
    const wrong: string[] = []
    let checked = 0
    modules.forEach(({ source, vectors }, m) => {
      const sim = simulate(source)
      for (const vector of vectors) {
        for (const [name, value] of Object.entries(vector.in)) sim.setInput(name, BigInt(value))
        vector.out.forEach((expected, i) => { checked++; if (sim.read(`y${i}`) !== BigInt(expected)) wrong.push(`module ${m} y${i}`) })
      }
    })
    expect(wrong).toEqual([])
    expect(checked).toBe(5760)
  })
  it('folds constants at the width of the surrounding expression', () => {
    expect(evaluate('input [7:0] a', "a | (4'd7 << 3)", 8, { a: 0n })).toBe(56n)
    expect(evaluate('input [7:0] a', "(4'd15 + 4'd1) == a", 1, { a: 16n })).toBe(1n)
  })
})

describe('projects with several files', () => {
  const files = [
    { name: 'defs.vh', text: '`ifndef DEFS\n`define DEFS\n`define STEP 3\n`endif\n', off: false },
    { name: 'add.v', text: '`include "defs.vh"\nmodule add(input [7:0] i, output [7:0] o);\n  assign o = i + `STEP;\nendmodule\n', off: false },
    { name: 'top.v', text: '`include "defs.vh"\n`include "defs.vh"\nmodule top(input [7:0] x, output [7:0] y);\n  add u(.i(x), .o(y));\nendmodule\n', off: false },
    { name: 'top_tb.v', text: '`timescale 1ns/1ps\nmodule top_tb;\n  reg [7:0] x; wire [7:0] y;\n  top dut(x, y);\n  initial begin x = 1; #10 $display("%d", y); $finish; end\nendmodule\n', off: true },
  ]
  it('splits and joins without losing anything', () => {
    const source = joinFiles(files, 'top')
    expect(splitFiles(source).map(({ name, text, off }) => ({ name, text, off }))).toEqual(files)
    for (const f of splitFiles(source)) expect(source.slice(f.from, f.from + f.text.length)).toBe(f.text)
    expect(splitFiles('module a; endmodule')).toEqual([{ name: '', text: 'module a; endmodule', off: false, from: 0, firstLine: 1 }])
    expect(joinFiles(splitFiles('x\ny'))).toBe('x\ny')
  })
  it('compiles modules, headers and include guards across files in any order', () => {
    for (const order of [files, [...files].reverse()]) {
      const sim = simulate(joinFiles(order))
      sim.setInput('x', 4n)
      expect(sim.read('y')).toBe(7n)
    }
  })
  it('names the file and its own line number in messages', () => {
    const source = joinFiles([...files.slice(0, 2), { name: 'bad.v', text: 'module top(input [7:0] x, output [7:0] y);\n  wire [7:0] z\n  add u(x, y);\nendmodule\n', off: false }])
    const d = compile(source).diagnostics.find(x => x.code === 'missing-semicolon')!
    expect(d.message.en).toContain('line 2 (bad.v)')
    expect(source.split('\n')[d.span.line - 1]).toContain('wire [7:0] z')
  })
  it('reports a missing include and honours the chosen top module', () => {
    expect(codes('`include "nope.vh"\nmodule t(input a, output y); assign y = a; endmodule')).toContain('include')
    const two = joinFiles([{ name: 'a.v', text: 'module a(input i, output o); assign o = i; endmodule\n', off: false }, { name: 'b.v', text: 'module b(input i, output o); assign o = ~i; endmodule\n', off: false }], 'a')
    expect(compile(two).top).toBe('a')
    expect(compile(two.replace('@top a', '@top b')).top).toBe('b')
  })
  it('handles nested conditional compilation', () => {
    const pick = (defines: string) => simulate(`${defines}\nmodule t(input a, output [3:0] y);\n\`ifdef A\n \`ifdef B\n assign y = 1;\n \`else\n assign y = 2;\n \`endif\n\`elsif C\n assign y = 3;\n\`else\n assign y = 4;\n\`endif\nendmodule`).read('y')
    expect([pick('`define A\n`define B'), pick('`define A'), pick('`define C'), pick(''), pick('`define A\n`undef A')]).toEqual([1n, 2n, 3n, 4n, 4n])
  })
  it('recognises testbenches but not designs with parameters or initial values', () => {
    expect(files.map(f => isTestbench(f.text))).toEqual([false, false, false, true])
    expect(isTestbench('module r #(parameter W = 4)(input clk, output reg q);\n initial q = 0;\n cnt #(W) u(clk);\nendmodule')).toBe(false)
    expect(isTestbench(example('tiny_cpu.v'))).toBe(false)
  })
  it('puts modules back into their files after a rewrite without markers', () => {
    const rewritten = '// adds\nmodule add(input [7:0] i, output [7:0] o); assign o = i + 5; endmodule\nmodule extra(input a, output b); assign b = a; endmodule\nmodule top(input [7:0] x, output [7:0] y); add u(x, y); endmodule\n'
    const after = splitFiles(restoreFiles(joinFiles(files), rewritten))
    expect(after.map(f => f.name).sort()).toEqual(['add.v', 'defs.vh', 'extra.v', 'top.v', 'top_tb.v'])
    expect(after.find(f => f.name === 'add.v')!.text).toContain('// adds')
    expect(after.find(f => f.name === 'top_tb.v')!.off).toBe(true)
  })
})
