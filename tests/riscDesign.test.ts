import { expect, it } from 'vitest'
import { buildRisc, compareRisc, seed } from '../src/engine/riscDesign'
import { compile } from '../src/engine/compile'
import { parseTests, runTest } from '../src/engine/testbench'

it('compares completed runs including RAM and rejects incomplete comparisons', () => {
  expect(buildRisc(seed).ram?.[0]).toBe(14)
  expect(compareRisc(seed).match).toBe(true)
  expect(compareRisc({ ...seed, program: 'LI r1, 1' }).match).toBeUndefined()
})

it.each([['single', 7], ['serial', 15], ['pipeline', 8]] as const)('executes identical machine code on %s', (execution, cycle) => {
  const result = buildRisc({ ...seed, execution })
  expect(result.error).toBeUndefined()
  expect(result.hex).toEqual(buildRisc(seed).hex)
  expect(result.frames?.at(-1)).toMatchObject({ out: 14, halted: true, fault: false, retired: 7, cycle })
  const net = compile(result.source!).netlist!
  expect(runTest(net, parseTests(result.tests!, net).tests[0]).pass).toBe(true)
})
it('discards wrong-path stores, handles dependent reads and never executes a stale instruction', () => {
  const program = 'LI r1, 5\nST r1, r0, 0\nBNE r1, r0, target\nST r0, r0, 0\ntarget: LD r2, r0, 0\nOUT r2\nHALT'
  const frames = buildRisc({ ...seed, program, execution: 'pipeline' }).frames!
  expect(frames[3]).toMatchObject({ pc: 2, fetch: 3, flush: true })
  expect(frames[4]).toMatchObject({ pc: 4, valid: false, fetch: 4, store: false, write: false })
  expect(frames.at(-1)).toMatchObject({ out: 5, cycle: 7, retired: 5, discarded: 1 })
})
it.each(['serial', 'pipeline'] as const)('runs loops and handles ROM boundaries in %s', execution => {
  const run = (program: string) => buildRisc({ ...seed, execution, program }).frames!.at(-1)!
  expect(run('LI r1, 4\nLI r2, 1\nloop: ADD r3, r3, r1\nSUB r1, r1, r2\nBNE r1, r0, loop\nOUT r3\nHALT')).toMatchObject({ out: 10, retired: 15, discarded: execution === 'serial' ? 0 : 3 })
  expect(run('HALT')).toMatchObject({ halted: true, cycle: 1, retired: 0 })
  expect(run('LI r1, 1\n'.repeat(64))).toMatchObject({ fault: true, pc: 64, retired: 64 })
})

it('executes a user-defined multiply-accumulate, store and load in generated RTL', () => {
  const built = buildRisc(seed)
  expect(built.error).toBeUndefined()
  expect(built.frames?.at(-1)).toMatchObject({ out: 14, halted: true, fault: false, cycle: 7 })
  const net = compile(built.source!).netlist!
  expect(runTest(net, parseTests(built.tests!, net).tests[0]).pass).toBe(true)
})
it('re-encodes and changes the behavior of a custom instruction', () => {
  const built = buildRisc({ ...seed, rules: seed.rules.map(r => r.name === 'MIX' ? { ...r, opcode: 42, combine: '-' } : r) })
  expect(built.rows?.[3].hex).toBe('2a312000')
  expect(built.frames?.at(-1)?.out).toBe(10)
})
it('runs loops and bounds unending programs', () => {
  const built = buildRisc({ ...seed, registers: 4, width: 16, program: 'LI r1, 5\nLI r2, 1\nLI r3, 0\nloop: ADD r3, r3, r1\nSUB r1, r1, r2\nBNE r1, r0, loop\nOUT r3\nHALT' })
  expect(built.frames?.at(-1)?.out).toBe(15)
  expect(buildRisc({ ...seed, program: 'LI r1, 1\nloop: BNE r1, r0, loop' }).frames).toHaveLength(257)
})
it('rejects duplicate opcodes, bad register references and missing labels', () => {
  expect(buildRisc({ ...seed, rules: [...seed.rules, { name: 'NEW', opcode: 1, action: 'imm' }] }).error).toBeDefined()
  for (const program of ['LI r0, 4', 'LI r8, 1', 'BNE r1, r0, unknown', 'LI r1, 2048']) expect(buildRisc({ ...seed, program }).line).toBe(1)
})
it('supports a new mnemonic, 16 registers and 16-bit wrapping', () => {
  const built = buildRisc({ ...seed, width: 16, registers: 16, rules: [
    ...seed.rules, { name: 'SHIFT', action: 'alu', opcode: 128, operator: '>>' },
  ], program: 'LI r15, -1\nLI r14, 1\nSHIFT r13, r15, r14\nOUT r13\nHALT' })
  expect(built.frames?.at(-1)?.out).toBe(32767)
})
it('faults on ROM fallthrough and short-circuits bad syntax', () => {
  expect(buildRisc({ ...seed, program: 'LI r1, 1' }).frames?.at(-1)?.fault).toBe(true)
  expect(buildRisc({ ...seed, program: 'LI r1,,1' }).line).toBe(1)
  expect(buildRisc({ ...seed, program: 'HALT' }).frames).toHaveLength(1)
})
