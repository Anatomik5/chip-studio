import { expect, it } from 'vitest'
import { compile } from '../src/engine/compile'
import { continueCpu, cpuSnapshot, tinyRom } from '../src/engine/cpuDebug'
import { CircuitSimulator } from '../src/engine/simulator'
import { projects } from '../src/library'

const load = (id: string) => compile(projects.find(p => p.id === id)!.source).netlist!

it('reads the actual Tiny8 ROM and breaks before each loop iteration', () => {
  const net = load('cpu'), sim = new CircuitSimulator(net)
  expect(tinyRom(net)[3]).toMatchObject({ command: 'ADD r1, r0', word: 0x3400 })
  const trace = [sim.state()], stops = new Set([3, 6])
  const first = continueCpu(net, trace, 0, stops, false)
  expect(first.cursor).toBe(3)
  trace.push(...first.added)
  expect(cpuSnapshot(net, trace[3]).registers[1].value).toBe(0n)
  const next = continueCpu(net, trace, 3, stops, false)
  expect(next.cursor).toBe(6)
  trace.push(...next.added)
  expect(cpuSnapshot(net, trace[6]).registers[1].value).toBe(5n)
  expect(continueCpu(net, trace, 0, stops, true)).toMatchObject({ cursor: 3, hit: true, added: [] })
  expect(continueCpu(net, trace, 6, stops, true)).toMatchObject({ cursor: 6, hit: false, added: [] })
  expect(sim.cycle).toBe(0)
})

it('uses byte addresses on RV32 and compares adjacent snapshots', () => {
  const net = load('riscv'), sim = new CircuitSimulator(net), start = sim.state()
  const result = continueCpu(net, [start], 0, new Set([8]), false)
  expect(result.hit).toBe(true)
  const view = cpuSnapshot(net, result.added[1], result.added[0])
  expect(view.pc).toBe(8)
  expect(view.program[1].address).toBe(4)
  expect(view.ram).toHaveLength(64)
  expect(view.registers).toHaveLength(32)
  expect(view.registers.some(r => r.changed)).toBe(true)
  const loop = continueCpu(net, [start], 0, new Set([16]), false)
  const repeat = continueCpu(net, loop.added, loop.added.length - 1, new Set([16]), false)
  const store = new CircuitSimulator(net)
  const before = repeat.added.at(-1)!
  store.restore(before)
  expect(cpuSnapshot(net, store.step(), before).ram[1]).toMatchObject({ label: '0x004', changed: true, value: 1n })
})

it('halts before fetching further and bounds a broken loop', () => {
  const net = load('cpu'), sim = new CircuitSimulator(net)
  const done = continueCpu(net, [sim.state()], 0, new Set(), false)
  expect(cpuSnapshot(net, done.added.at(-1)!)).toMatchObject({ halted: true, pc: 7 })
  sim.setInput('reset', 1n)
  expect(continueCpu(net, [sim.state()], 0, new Set([0]), false).added).toHaveLength(0)
  const broken = load('fix-cpu')
  expect(continueCpu(broken, [new CircuitSimulator(broken).state()], 0, new Set(), false).added).toHaveLength(256)
})
