import { expect, it } from 'vitest'
import { buildKit, sockets } from '../src/engine/cpuKit'
import { checkTrace, firstCore, transferCore, validCheckpoint } from '../src/engine/firstCore'
import { buildRisc } from '../src/engine/riscDesign'
import type { KitDesign } from '../src/types/netlist'

const design: KitDesign = { blocks: sockets, width: 8, program: [
  { op: 'load', value: 12 }, { op: 'add', value: 7 }, { op: 'sub', value: 3 },
] }
it('requires a valid checkpoint and observes both widths', () => {
  expect(validCheckpoint(firstCore, 1)).toBe(false)
  expect(validCheckpoint(design, 2)).toBe(false)
  for (const width of [4, 8] as const) {
    const kit = { ...firstCore, width, blocks: sockets }
    expect(validCheckpoint(kit, 2)).toBe(true)
    expect(buildKit(kit).frames?.at(-1)?.out).toBe(width === 4 ? 3 : 19)
  }
})
it('rejects a matching final output with a wrong intermediate state', () => {
  const wrong: KitDesign = { ...design, program: [{ op: 'load', value: 11 }, { op: 'add', value: 8 }, { op: 'sub', value: 3 }] }
  expect(checkTrace(buildKit(wrong).frames!)).toMatchObject({ mismatch: 0, passed: false })
  expect(transferCore(wrong)).toBeUndefined()
})
it.each(['sub', 'xor'] as const)('translates a valid %s solution to the pipeline', op => {
  const core = transferCore({ ...design, program: [...design.program.slice(0, 2), { op, value: 3 }] })
  expect(buildRisc(core!).frames?.at(-1)).toMatchObject({ halted: true, out: 16, fault: false })
})
