import type { AdderDesign } from '../types/netlist'
import { compile } from './compile'
import { CircuitSimulator, readSignal } from './simulator'

const symbols = { AND: '&', OR: '|', XOR: '^' }
export const aluOps = ['ADD', 'SUB', 'AND', 'OR', 'XOR'] as const
export function validGates(value: unknown): value is AdderDesign {
  return Array.isArray(value) && value.length === 5 && value.every(g => typeof g === 'string' && Object.hasOwn(symbols, g))
}

function circuit(source: string) {
  const net = compile(source).netlist
  if (!net) throw Error('Invalid ALU source')
  const sim = new CircuitSimulator(net)
  return (a: number, b: number, op: number) => {
    sim.setInput('a', BigInt(a))
    sim.setInput('b', BigInt(b))
    sim.setInput('op', BigInt(op))
    const state = sim.state()
    return (name: string) => Number(readSignal(net, state, name))
  }
}

function slice(gates: AdderDesign, i: number, a: string, b: string) {
  if (!validGates(gates)) throw Error('Invalid gate')
  const [p, g, s, h, c] = gates.map(gate => symbols[gate])
  return [
    '  wire p' + i + ' = ' + a + ' ' + p + ' ' + b + ';',
    '  wire g' + i + ' = ' + a + ' ' + g + ' ' + b + ';',
    '  wire s' + i + ' = p' + i + ' ' + s + ' c' + i + ';',
    '  wire h' + i + ' = p' + i + ' ' + h + ' c' + i + ';',
    '  wire c' + (i + 1) + ' = g' + i + ' ' + c + ' h' + i + ';',
  ].join('\n')
}

export function truthTable(gates: AdderDesign, full: boolean) {
  const run = circuit(['module cell_lab(input a, input b, input op, output y, output carry);',
    '  wire c0 = op;', slice(gates, 0, 'a', 'b'),
    '  assign y = ' + (full ? 's0' : 'p0') + ';',
    '  assign carry = ' + (full ? 'c1' : 'g0') + ';', 'endmodule'].join('\n'))
  return Array.from({ length: full ? 8 : 4 }, (_, n) => {
    const a = (n >> 1) & 1, b = n & 1, cin = n >> 2
    const read = run(a, b, cin)
    const sum = read('y'), carry = read('carry'), total = a + b + cin
    return { a, b, cin, sum, carry, target: total.toString(2).padStart(2, '0'), pass: carry * 2 + sum === total }
  })
}

const signed = (n: number) => n >= 8 ? n - 16 : n
export function aluSource(gates: AdderDesign, width: 4 | 8) {
  const hi = width - 1
  const bits = Array.from({length: width}, (_,i) => i)
  return `// 0 ADD, 1 SUB, 2 AND, 3 OR, 4 XOR. C means no borrow for SUB.
module alu${width}(input [${hi}:0] a, input [${hi}:0] b, input [2:0] op,
            output [${hi}:0] y, output C, output V, output N, output Z);
  wire c0 = op == 3'd1;
  wire [${hi}:0] rhs = c0 ? ~b : b;
${bits.map(i => slice(gates, i, 'a[' + i + ']', 'rhs[' + i + ']')).join('\n')}
  wire [${hi}:0] arithmetic = {${bits.map(i => 's' + (hi-i)).join(', ')}};
  wire math = op < 3'd2;
  assign y = math ? arithmetic :
             op == 3'd2 ? (a & b) :
             op == 3'd3 ? (a | b) : (a ^ b);
  assign C = math & c${width};
  assign V = math & (c${hi} ^ c${width});
  assign N = y[${hi}];
  assign Z = y == ${width}'d0;
endmodule`
}

export function buildAlu(gates: AdderDesign) {
  const source = aluSource(gates, 4)
  const run = circuit(source)
  function inspect(a: number, b: number, op: number) {
    const read = run(a, b, op)
    const y = read('y')
    const cells = op < 2 ? [3, 2, 1, 0].map(i => ({
      i, a: read('a[' + i + ']'), rhs: read('rhs[' + i + ']'), cin: read('c' + i),
      sum: read('s' + i), carry: read('c' + (i + 1)),
    })) : []
    return { y, cells, signed: [a, b, y].map(signed), bits: y.toString(2).padStart(4, '0'),
      flags: { C: read('C'), V: read('V'), N: read('N'), Z: read('Z') } }
  }
  return { source, inspect }
}

// Independent expected values for the exported IDE regression suite.
export function aluTests() {
  return aluOps.map((name, op) => {
    const lines = ['test ' + name]
    for (const [a, b] of [[0, 0], [15, 1], [7, 1], [8, 1], [0, 1], [5, 10], [8, 8]]) {
      const raw = [a + b, a - b, a & b, a | b, a ^ b][op]
      const y = raw & 15, exact = signed(a) + (op ? -signed(b) : signed(b))
      const carry = op === 0 ? raw > 15 : op === 1 && a >= b
      lines.push('a=' + a + ' b=' + b + ' op=' + op,
        'expect y=' + y + ' C=' + Number(carry) + ' V=' + Number(op < 2 && (exact < -8 || exact > 7)) +
        ' N=' + (y >> 3) + ' Z=' + Number(!y))
    }
    return lines.join('\n')
  }).join('\n')
}
