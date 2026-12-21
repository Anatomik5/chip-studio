import {it,expect} from 'vitest'
import {fiveStage} from '../src/engine/fiveStage'
import {seed,buildRisc} from '../src/engine/riscDesign'
import {branchExample} from '../src/engine/branchExample'
import {runHdl} from '../electron/hdl'

it('shares counters across addresses and handles a custom BEQ opcode',()=>{
  const d={...seed,rules:[...seed.rules,{name:'EQ',opcode:42,action:'beq' as const}],
    program:'EQ r0, r0, second\n'+'LI r1, 0\n'.repeat(15)+'second: EQ r0, r0, done\nST r0, r0, 0\ndone: HALT'}
  const ref=buildRisc(d)
  if(!ref.frames) throw Error()
  const run=fiveStage(d,ref,true,undefined,true)
  expect(run.cycles.flatMap(c=>c.branch?[[c.branch.slot,c.branch.before,c.branch.predicted]]:[]))
    .toEqual([[0,1,false],[0,2,true]])
  expect(run.stats.writes).toBe(0)
  expect(run.done).toBe(true)
})

it.each([true,false])('learns the loop and recovers at exit, forwarding %s',async forward=>{
  const ref=buildRisc(branchExample)
  if(!ref.frames) throw Error()
  const base=fiveStage(branchExample,ref,forward)
  const run=fiveStage(branchExample,ref,forward,undefined,true)
  expect(base.prediction.misses).toBe(7)
  expect(run.prediction).toMatchObject({total:8,misses:2,accuracy:75})
  expect(base.cycles.length-run.cycles.length).toBe(10)
  const events=run.cycles.filter(c=>c.branch)
  expect(events.map(c=>c.branch!.after)).toEqual([2,3,3,3,3,3,3,2])
  expect(events.at(-1)).toMatchObject({flush:true,branch:{predicted:true,taken:false,next:6}})
  expect(run.regs).toEqual(ref.frames.at(-1)?.regs)
  expect(run.out).toBe(36)
  const report=await runHdl({source:run.source,tests:run.tests,tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)

it('trains once per branch despite memory waits, and squashes speculative stores',()=>{
  const d={...seed,program:'LI r1, 2\nLI r2, 1\nloop: ST r1, r0, 0\nSUB r1, r1, r2\nLD r3, r0, 0\nBNE r1, r0, loop\nOUT r3\nHALT'}
  const ref=buildRisc(d)
  if(!ref.frames)throw Error()
  const run=fiveStage(d,ref,true,{lines:4,l1:2,l2:3,ram:8},true)
  expect(run.prediction.total).toBe(2)
  expect(run.stats.writes).toBe(2)
  expect(run.ram).toEqual(ref.ram)
  expect(run.out).toBe(1)
})
