import { buildRisc, seed } from './riscDesign'
import type { RiscDesign } from '../types/netlist'

export const topics = ['bits', 'encoding', 'register', 'memory', 'branch', 'throughput', 'cache', 'timing', 'verification'] as const
export type Topic = typeof topics[number]

export function experiment(topic: Topic, variant: number) {
  const n = [4, 6, 3][variant] ?? 4
  const report = (answer: number, evidence: string[], program = '', design?:RiscDesign) => ({ answer, evidence, program, design })
  if (topic === 'cache') {
    const tags = new Map<number, number>()
    let misses = 0
    const trace = [0, 1, n, 0, 4, n, 1].map(address => {
      const index = address % 4
      const hit = tags.get(index) === address
      if (!hit) misses++
      tags.set(index, address)
      return address + ' → [' + index + ']   ' + (hit ? 'HIT' : 'MISS')
    })
    return report(misses, trace, '0 → 1 → ' + n + ' → 0 → 4 → ' + n + ' → 1')
  }
  if (topic === 'timing') {
    const slack = 10 - 1 - n - 4 - 1 - 1
    return report(slack, ['10 − (1 + ' + n + ' + 4 + 1 + 1) = ' + slack + ' ns', slack < 0 ? 'FAIL' : 'PASS'],
      'T = 10 ns\nclk → Q      1 ns\nALU          ' + n + ' ns\nroute        4 ns\nsetup        1 ns\nuncertainty  1 ns')
  }
  if (topic === 'verification') {
    const trace = []
    for (let i = 0; i <= 8; i++) {
      const program = 'LI r1, ' + i + '\nLI r2, ' + n + '\nADD r3, r1, r2\nOUT r3\nHALT'
      const run = (operator: '+' | '^') => buildRisc({ ...seed, program,
        rules: seed.rules.map(r => r.name === 'ADD' ? { ...r, operator } : r) }).frames!.at(-1)!.out
      const ref = run('+'), dut = run('^')
      trace.push('x = ' + i + '    REF ' + ref + '    DUT ' + dut)
      if (ref !== dut) return report(i, trace, 'REF = x + ' + n + '\nDUT = x XOR ' + n)
    }
    throw Error('Missing counterexample')
  }
  const programs = {
    bits: 'LI r1, -1\nLI r2, ' + n + '\nADD r3, r1, r2\nOUT r3',
    encoding: 'LI r' + n + ', 9\nOUT r' + n,
    register: 'LI r1, ' + n + '\nADD r2, r1, r1\nADD r1, r2, r1\nOUT r1',
    memory: 'LI r1, ' + n + '\nST r1, r0, 1\nST r0, r0, 65\nLD r2, r0, 1\nOUT r2',
    branch: 'LI r1, ' + n + '\nLI r2, 1\nloop: SUB r1, r1, r2\nBNE r1, r0, loop\nOUT r1',
    throughput: 'LI r1, 1\n' + 'ADD r1, r1, r1\n'.repeat(n) + 'OUT r1',
  }
  const program = programs[topic] + '\nHALT'
  const execution = topic === 'branch' || topic === 'throughput' ? 'pipeline' : 'single'
  const design:RiscDesign={ ...seed, name:'Lab-'+topic+'-'+(variant+1), program, width: 16, execution }
  const { rows, frames } = buildRisc(design)
  if (!frames || !rows) throw Error('Invalid exercise')
  if (topic === 'encoding') return report((parseInt(rows[0].hex, 16) >>> 20) & 15, [rows[0].text, 'rd = 0x' + rows[0].hex[2]], '0x' + rows[0].hex,design)
  const last = frames.at(-1)!
  return report(topic === 'branch' ? last.discarded : topic === 'throughput' ? last.cycle : last.out,
    frames.map(f => 'T' + f.cycle + '  ' + (f.valid ? f.row?.text : 'FETCH') +
      (f.flush ? '  × ' + f.fetchRow?.text : f.store ? '  RAM[' + f.address + '] ← ' + f.data :
        f.write ? '  r' + f.rd + ' ← ' + f.result : f.halted ? '  OUT = ' + f.out : '')), program,design)
}
