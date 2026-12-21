import type { OpCode } from '../types/netlist'
import { maskFor } from '../types/netlist'

export const toSigned = (value: bigint, width: number) => (value >> BigInt(width - 1)) & 1n ? value - (1n << BigInt(width)) : value

/**
 * Two-state evaluation of one operator. `operandWidth` is the width of input `a`.
 * Division by zero yields 0 (real Verilog yields X; this simulator has no X state).
 */
export function evalOp(op: OpCode, a: bigint, b: bigint, operandWidth: number, outWidth: number, signed = false): bigint {
  const sa = signed ? toSigned(a, operandWidth) : a
  const sb = signed ? toSigned(b, operandWidth) : b
  const bool = (value: boolean) => value ? 1n : 0n
  const raw = (): bigint => {
    switch (op) {
      case 'ADD': return a + b
      case 'SUB': return a - b
      case 'MUL': return a * b
      case 'DIV': return sb === 0n ? 0n : sa / sb
      case 'MOD': return sb === 0n ? 0n : sa % sb
      case 'NEG': return -a
      case 'AND': return a & b
      case 'OR': return a | b
      case 'XOR': return a ^ b
      case 'NOT': return ~a
      case 'EQ': return bool(a === b)
      case 'NE': return bool(a !== b)
      case 'LT': return bool(sa < sb)
      case 'LE': return bool(sa <= sb)
      case 'GT': return bool(sa > sb)
      case 'GE': return bool(sa >= sb)
      case 'SHL': return b >= BigInt(outWidth) ? 0n : a << b
      case 'SHR': return b >= BigInt(operandWidth) ? 0n : a >> b
      case 'SAR': return toSigned(a, operandWidth) >> (b >= BigInt(operandWidth) ? BigInt(operandWidth) : b)
      case 'RAND': return bool(a === maskFor(operandWidth))
      case 'ROR': return bool(a !== 0n)
      case 'RXOR': { let parity = 0n; for (let v = a; v; v &= v - 1n) parity ^= 1n; return parity }
    }
  }
  return raw() & maskFor(outWidth)
}

export const unaryOps = new Set<OpCode>(['NEG', 'NOT', 'RAND', 'ROR', 'RXOR'])
