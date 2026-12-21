import {it,expect} from 'vitest'
import {fiveStage} from '../src/engine/fiveStage'
import {seed,buildRisc} from '../src/engine/riscDesign'
import {runHdl} from '../electron/hdl'
import {splitFormula} from '../src/engine/microcode'

it.each([true,false])('runs the pipeline with forwarding %s',async forward=>{
  for(const d of [seed,{...seed,program:'LI r1, 4\nLI r2, 1\nLI r3, 0\nloop: ADD r3, r3, r1\nSUB r1, r1, r2\nBNE r1, r0, loop\nST r3, r0, 0\nLD r2, r0, 0\nOUT r2\nHALT'},
    {...seed,rules:seed.rules.map(r=>r.name==='MIX'?{...r,microcode:splitFormula(r)}:r)}]){
    const ref=buildRisc(d)
    if(!ref.frames) throw Error()
    const run=fiveStage(d,ref,forward)
    expect(run.done).toBe(true)
    expect(run.out).toBe(ref.frames.at(-1)?.out)
    expect(run.regs).toEqual(ref.frames.at(-1)?.regs)
    expect(run.ram).toEqual(ref.ram)
    if(d===seed){
      expect(run.cycles.filter(c=>c.stall.length).map(c=>[c.pcs[1],...c.stall])).toEqual(
        forward?[[6,1]]:[[3,2,3],[3,3],[4,3],[4,3],[6,1],[6,1]])
      expect(run.cycles.some(c=>c.bypass.length)).toBe(forward)
    }
    const report=await runHdl({source:run.source,tests:run.tests,tool:'icarus'})
    expect(report.ok,report.log).toBe(true)
  }
},30000)

it('squashes wrong-path stores and prefers the newest writer',()=>{
  const d={...seed,program:'LI r1, 1\nLI r1, 7\nBNE r1, r0, target\nST r1, r0, 0\nHALT\ntarget: OUT r1\nHALT'}
  const ref=buildRisc(d)
  if(!ref.frames) throw Error()
  const run=fiveStage(d,ref,true)
  expect(run.cycles.find(c=>c.flush)?.bypass).toEqual([{from:'MEM',register:1,value:7}])
  expect(run.ram?.[0]).toBe(0)
  expect(run.out).toBe(7)
})
