import { expect, it } from 'vitest'
import { memoryCore, sample, storageBench, validProgram } from '../src/engine/memoryLab'
import { compile } from '../src/engine/compile'
import { parseTests, runTest } from '../src/engine/testbench'
import { validateWire } from '../src/types/netlist'

it.each([0,1,2])('reads without a clock and writes only on enabled edges in stage %i', stage => {
  const { inspect, index, target } = storageBench(stage)
  expect(inspect(index,target,true,false).q).toBe(0)
  expect(inspect(index,target,true,true).q).toBe(target)
  expect(inspect(index,0,false,true)).toMatchObject({ passed:true, cycle:2, q:target })
  if (stage) {
    expect(inspect(0,0,false,false).q).toBe(0)
    expect(inspect(0,3,true,true).cells[index]).toBe(target)
    expect(inspect(index,0,false,false).passed).toBe(false)
  }
})
it('locates the wrong load and rejects invalid register and address fields', () => {
  expect(memoryCore(sample).checks).toEqual([true,true,true,true,false])
  expect(validProgram([...sample.slice(0,4), { op:'LD', reg:3, arg:8 }])).toBe(false)
  expect(validProgram([...sample.slice(0,4), { op:'ADD', reg:4, arg:1 }])).toBe(false)
})
it('runs the saved gate design in the CPU, checks wire widths and replays its test', () => {
  const core = memoryCore([...sample.slice(0,4), { op:'LD',reg:3,arg:5 }], ['XOR','AND','XOR','AND','XOR'])
  expect(core.custom).toBe(true)
  expect(core.checks.every(Boolean)).toBe(true)
  const net = compile(core.source).netlist!
  for (const wire of net.wires) expect(validateWire(net, wire).ok).toBe(true)
  const parsed = parseTests(core.tests, net)
  expect(parsed.problems).toEqual([])
  expect(runTest(net, parsed.tests[0]).pass).toBe(true)
})
