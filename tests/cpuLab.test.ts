import { expect, it } from 'vitest'
import { compile } from '../src/engine/compile'
import { CpuRun, designCpu } from '../src/engine/cpuLab'
import { assemble } from '../src/engine/rv32'
import { parseTests, runTest } from '../src/engine/testbench'
import { continueCpu } from '../src/engine/cpuDebug'
import { CircuitSimulator } from '../src/engine/simulator'
import { projects } from '../src/library'
import { cpuPrograms } from '../src/library/cpuPrograms'

const base = projects.find(p => p.id === 'riscv')!.source
it('resumes through RAM stalls and hits the same breakpoint only on the next loop', () => {
  const program = 'loop: lw a0, 0(zero)\nj loop'
  const net = compile(designCpu(base, { program, input: 5, ram: 64, rom: 64, leds: 8, mhz: 100, ramNs: 60 })).netlist!
  const start = new CircuitSimulator(net).state()
  expect(continueCpu(net, [start], 0, new Set([0]), false)).toMatchObject({ hit: true, cursor: 7 })
})
function timed(program: string, mhz = 100, ramNs = 60) {
  const design = compile(designCpu(base, { program, input: 5, ram: 64, rom: 64, leds: 8, timer: true, mhz, ramNs }))
  expect(design.ok, JSON.stringify(design.diagnostics)).toBe(true)
  return new CpuRun(design.netlist!, program)
}
it('holds PC, register and RAM writes until the response edge, while the hardware timer runs', () => {
  const cpu = timed('lw a0, 0(zero)\nsw a0, 4(zero)\nlw a1, 1028(zero)\nsw a1, 1024(zero)\necall')
  for (const pc of [0, 4]) {
    for (let remaining = 5; remaining; remaining--) {
      expect(cpu.reading()).toMatchObject({ pc, remaining })
      expect(cpu.step()).toBe(false)
      expect(cpu.reading().registers[10]).toBe(pc ? 5 : 0)
      expect(cpu.reading().ram[1]).toBe(0)
    }
    expect(cpu.step()).toBe(true)
  }
  expect(cpu.reading().ram[1]).toBe(5)
  cpu.step()
  cpu.step()
  expect(cpu.reading()).toMatchObject({ stop: 'halt', cycle: 14, instructions: 4, waitCycles: 10, output: 12, writes: [{ cycle: 14, value: 12 }] })
})
it.each([[10, 60, 25], [25, 60, 27], [100, 60, 35], [100, 100, 43], [100, 0, 25]])('times RAM at %i MHz with %i ns latency', (mhz, ns, cycle) => {
  const cpu = timed(cpuPrograms[0].code, mhz, ns)
  for (let i = 0; i < 50 && !cpu.stop; i++) cpu.step()
  expect(cpu.reading()).toMatchObject({ cycle, output: 15, stop: 'halt', instructions: 25, loads: 1, stores: 7 })
})
it('measures six cycles in software at 100 MHz and 60 ns', () => {
  const cpu = timed(cpuPrograms.find(p => p.measuresRam)!.code)
  for (let i = 0; i < 20 && !cpu.stop; i++) cpu.step()
  expect(cpu.reading()).toMatchObject({ output: 6, waitCycles: 5, instructions: 6, cycle: 11 })
})
function machine(program: string, input = 5, ram = 128, rom = 32, timer = false) {
  const design = compile(designCpu(base, { program, input, ram, rom, leds: 8, timer }))
  expect(design.ok, JSON.stringify(design.diagnostics)).toBe(true)
  return new CpuRun(design.netlist!, program)
}
it.each(cpuPrograms)('runs $en from the generated Verilog', ({ code, input, expected, timer }) => {
  const cpu = machine(code, input, 128, 32, timer)
  for (let i = 0; i < 200 && !cpu.stop; i++) cpu.step()
  expect(cpu.stop).toBe('halt')
  expect(cpu.reading().output).toBe(expected)
  expect(cpu.reading().leds).toBe(expected)
  expect(cpu.reading().ram).toHaveLength(128)
  expect(cpu.reading().writes.at(-1)?.value).toBe(expected)
})
it('guards memory boundaries and sparse assembly', () => {
  expect(machine('lw a0, 128(zero)', 1, 32).stop).toBe('address')
  expect(machine('lw a0, 1028(zero)').stop).toBe('address')
  expect(machine('.word 0xffffffff').stop).toBe('unknown')
  expect(assemble('.org 4000000000\necall').problems).toHaveLength(1)
  expect(machine('nop\necall').reading().line).toBe(1)
})

it.each([32, 64, 128, 256])('addresses the last instruction and data word at depth %i', depth => {
  const last = depth * 4 - 4
  const program = `lw a0, 0(zero)
sw a0, ${last}(zero)
lw t0, ${last}(zero)
sw t0, 1024(zero)
j end
.org ${last}
end: ecall`
  const design = compile(designCpu(base, { program, input: 0xffffffff, ram: depth, rom: depth, leds: 4 }))
  expect(design.ok).toBe(true)
  const net = design.netlist!
  const cpu = new CpuRun(net, program)
  for (let i = 0; i < 5; i++) cpu.step()
  expect(cpu.stop).toBe('halt')
  expect(cpu.reading()).toMatchObject({ pc: last, leds: 15, output: 0xffffffff, stores: 2, loads: 2 })
  expect(cpu.reading().ram.at(-1)).toBe(0xffffffff)
  const replay = parseTests('test Replay\nclock 5\nexpect halted=1 out=4294967295', net)
  expect(replay.problems).toEqual([])
  expect(runTest(net, replay.tests[0]).pass).toBe(true)
})

it('explains the next arithmetic instruction using the live register values', () => {
  const cpu = machine(cpuPrograms[0].code)
  for (let i = 0; i < 7; i++) cpu.step()
  expect(cpu.reading().explanation.ru).toBe('5 + 4 = 9 → a0')
  expect(cpu.reading().writes).toEqual([{ cycle: 5, value: 5 }])
})
