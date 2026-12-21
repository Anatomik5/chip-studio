import { expect, it } from 'vitest'
import { buildKit, sockets, starterKit } from '../src/engine/cpuKit'
import { parseTests, runTest } from '../src/engine/testbench'
import { validateWire } from '../src/types/netlist'

it('compiles every partial kit and only runs a complete assembly', () => {
  for (let mask = 0; mask < 16; mask++) {
    const kit = buildKit({ ...starterKit, blocks: sockets.filter((_, i) => mask & (1 << i)) })
    expect(kit.compiled.ok, JSON.stringify(kit.compiled.diagnostics)).toBe(true)
    expect(!!kit.frames).toBe(mask === 15)
    for (const wire of kit.compiled.netlist!.wires) expect(validateWire(kit.compiled.netlist!, wire).ok).toBe(true)
  }
})
it.each([4, 8] as const)('executes and exports a %i bit accumulator', width => {
  const kit = buildKit({ blocks: sockets, width, program: [
    { op: 'load', value: 15 }, { op: 'add', value: 2 }, { op: 'sub', value: 1 }, { op: 'xor', value: 3 },
  ] })
  expect(kit.frames?.map(f => f.out)).toEqual(width === 4 ? [0, 15, 1, 0, 3] : [0, 15, 17, 16, 19])
  expect(kit.frames?.at(-1)).toMatchObject({ pc: 4, halted: true })
  expect(kit.frames?.[1].wrapped).toBe(width === 4)
  const parsed = parseTests(kit.tests!, kit.compiled.netlist!)
  expect(parsed.problems).toEqual([])
  expect(runTest(kit.compiled.netlist!, parsed.tests[0]).pass).toBe(true)
})
it('rejects invalid blocks and oversized operands', () => {
  expect(() => buildKit({ ...starterKit, blocks: ['alu', 'alu'] })).toThrow()
  expect(() => buildKit({ ...starterKit, program: [{ op: 'add', value: 16 }] })).toThrow()
})
