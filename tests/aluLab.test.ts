import { expect, it } from 'vitest'
import type { AdderDesign } from '../src/types/netlist'
import { aluTests, buildAlu, truthTable, validGates } from '../src/engine/aluLab'
import { compile } from '../src/engine/compile'
import { parseTests, runTest } from '../src/engine/testbench'

const gates: AdderDesign = ['XOR','AND','XOR','AND','OR']
it('grades half and full adders and accepts equivalent carry logic', () => {
  expect(validGates(['XOR', 'AND', 'AND', 'OR', 'bad'])).toBe(false)
  expect(truthTable(gates, false).every(r => r.pass)).toBe(true)
  expect(truthTable(gates, true).every(r => r.pass)).toBe(true)
  expect(truthTable(['XOR','AND','XOR','AND','XOR'], true).every(r => r.pass)).toBe(true)
  expect(truthTable(['OR','AND','XOR','AND','OR'], false).find(r => !r.pass)?.target).toBe('10')
})
it('checks all 1280 operand and operation combinations against integer arithmetic', () => {
  const { inspect } = buildAlu(gates)
  for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
    for (const [op, raw] of [a + b, a - b, a & b, a | b, a ^ b].entries()) {
      const r = inspect(a,b,op)
      expect(r.y).toBe(raw & 15)
      const signed = ((a << 28) >> 28) + (op ? -1 : 1) * ((b << 28) >> 28)
      expect(r.flags).toEqual({ C: Number(op === 0 ? raw > 15 : op === 1 && a >= b),
        V: Number(op < 2 && (signed < -8 || signed > 7)), N: (raw >> 3) & 1, Z: Number(!(raw & 15)) })
    }
  }
  expect(inspect(15,1,0).cells.map(c => c.carry)).toEqual([1,1,1,1])
})
it('exports passing tests for the generated circuit', () => {
  const net = compile(buildAlu(gates).source).netlist!
  const parsed = parseTests(aluTests(), net)
  expect(parsed.problems).toEqual([])
  expect(parsed.tests).toHaveLength(5)
  for (const test of parsed.tests) expect(runTest(net, test).pass).toBe(true)
})
