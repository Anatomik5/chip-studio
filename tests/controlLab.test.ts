import { expect, it } from 'vitest'
import { controlCore, loopStarter } from '../src/engine/controlLab'
import { compile } from '../src/engine/compile'
import { parseTests, runTest } from '../src/engine/testbench'
import { validateWire } from '../src/types/netlist'

const solution = loopStarter.replace('; SUB ...','SUB r0, r1').replace('; JNZ ...','JNZ r0, loop')
it('latches IR and decoded fields before writing and handles both branch paths', () => {
  const built = controlCore(solution,['XOR','AND','XOR','AND','XOR'])
  expect(built.custom).toBe(true)
  const frames = built.run!(4)
  expect(frames.slice(0,4).map(f => [f.phase,f.pc,f.regs[0]])).toEqual([[0,0,0],[1,0,0],[2,0,0],[0,1,4]])
  expect(frames.filter(f => f.phase !== 2).some(f => f.write || f.store)).toBe(false)
  expect(frames.filter(f => f.op === 'JNZ' && f.phase === 2).map(f => f.taken)).toEqual([true,true,true,false])
  expect(frames.at(-1)).toMatchObject({cycle:48,halted:true,out:10,jumps:3})
  const {checks,tests} = built.grade!()
  expect(checks.every(c => c.pass)).toBe(true)
  const net = compile(built.source!).netlist!
  for (const w of net.wires) expect(validateWire(net,w).ok).toBe(true)
  const parsed = parseTests(tests,net)
  expect(parsed.problems).toEqual([])
  expect(parsed.tests).toHaveLength(5)
  for (const test of parsed.tests) expect(runTest(net,test).pass).toBe(true)
})
it('round trips RAM, bounds endless branches and detects falling off ROM', () => {
  expect(controlCore('LI r0, 7\nST r0, 2\nLD r3, 2\nHALT').run!(4).at(-1)?.out).toBe(7)
  expect(controlCore('IN r0\nback: JNZ r0, back\nHALT').run!(1)).toHaveLength(193)
  expect(controlCore('IN r0\nJNZ r0, end\nHALT\nend: LI r1, 0').run!(1).at(-1)?.fault).toBe(true)
  expect(controlCore(loopStarter).grade!().checks.every(c => !c.pass)).toBe(true)
})
it.each(['JNZ r0, missing','LI r0, 16','ST r3, 8','ADD r4, r1','ADD r1,','a: IN r1\na: IN r2','IN r3\n'.repeat(16)])('rejects invalid assembly %s', code => {
  expect(controlCore(code + '\nHALT').error).toBeDefined()
})
