import { it, expect } from 'vitest'
import { runHdl } from '../electron/hdl'
import { projects } from '../src/library'
import { checkPins } from '../src/engine/pins'

const project = (id: string) => projects.find(p => p.id === id)!

it.each(projects.filter(p => !p.challenge || p.id === 'fix-cpu').map(p => p.id))('checks %s in Icarus', async id => {
  const report = await runHdl({ ...project(id), tool: 'icarus' })
  expect(report.ok, report.log).toBe(id !== 'fix-cpu')
  if (!report.ok) expect(report.log).toContain('SOME TESTS FAILED')
}, 30000)

it('synthesizes CPU storage and logic', async () => {
  let longest = 0
  const report = await runHdl({ ...project('cpu'), tool: 'yosys' }, snapshot => {
    if (snapshot.stage === 'yosys') longest = Math.max(longest, snapshot.log.length)
  })
  expect(longest).toBeGreaterThan(1000)
  expect(longest).toBeLessThanOrEqual(32000)
  expect(report.ok, report.log.slice(-800)).toBe(true)
  expect(Object.keys(report.cells!)).toEqual(expect.arrayContaining([expect.stringMatching(/DFF/)]))
  const { rtl, gates } = report.graphs!
  expect(gates.length).toBeGreaterThan(rtl.length)
  expect(gates.some(node => node.type === 'OUT' && node.inputs.length)).toBe(true)
  for (const graph of [rtl, gates]) graph.forEach((node, id) => {
    for (const next of node.outputs) expect(graph[next].inputs).toContain(id)
  })
}, 30000)

it.each(['cpu', 'alu'])('routes %s on HX8K and reports only real clocks', async id => {
  const report = await runHdl({ ...project(id), tool: 'fpga', mhz: 500 })
  expect(report.ok, report.log.slice(-900)).toBe(true)
  const { sites, clocks, paths } = report.placement!
  expect(report.bitstream).toBeUndefined()
  expect(sites.length).toBeGreaterThan(0)
  expect(paths[0].delay).toBeGreaterThan(0)
  if (id === 'cpu') expect(clocks[0].slack).toBeLessThan(0)
  else expect(clocks).toHaveLength(0)
}, 60000)

it('rejects invalid tests and unsafe filenames', async () => {
  await expect(runHdl({ ...project('alu'), tests: 'clock', tool: 'icarus' })).rejects.toThrow(/expect/)
  await expect(runHdl({ ...project('alu'), source: '// @file x;stat.v\n' + project('alu').source, tool: 'yosys' })).rejects.toThrow()
})

it('checks PCF port bits, duplicates, unknown pins and missing assignments', () => {
  const names = ['a[0]', 'a[1]', 'y']
  const bad = checkPins(names, 'set_io a[0] J3\nset_io a[1] j3\nset_io z A1\nset_io y A17\nset_io a[0] B5')
  expect(bad.errors.map(e => e.line)).toEqual([2, 3, 4, 5])
  expect(bad.missing).toEqual(['a[1]', 'y'])
  expect(checkPins(names, 'set_io a[0] ?').valid).toBe(false)
})

it('packs and unpacks a constrained design, refuses incomplete PCF', async () => {
  const job = { tool: 'fpga' as const, source: 'module demo(input a,output y);assign y=~a;endmodule', tests: '' }
  await expect(runHdl({ ...job, pcf: 'set_io a J3' })).rejects.toThrow(/PCF/)
  const stages = new Set<string>()
  const report = await runHdl({ ...job, pcf: 'set_io a j3 # input\nset_io y B5' }, snapshot => stages.add(snapshot.stage))
  expect([...stages]).toEqual(['compile', 'yosys', 'nextpnr', 'icepack'])
  expect(report.ok, report.log.slice(-600)).toBe(true)
  expect(report.placement?.constrained).toBe(true)
  const { runIceunpack } = await import('@yowasp/nextpnr-ice40')
  const files = await runIceunpack(['test.bin', 'test.asc'], { 'test.bin': report.bitstream! }, { decodeASCII: true, fetchProgress: () => {} })
  expect(String(files?.['test.asc']).slice(0, 256)).toContain('.device 8k')
}, 60000)
