import {it,expect} from 'vitest'
import {seed,buildRisc,executionModes,validShape} from '../src/engine/riscDesign'
import {splitFormula} from '../src/engine/microcode'
import {runHdl} from '../electron/hdl'
import type {MicroStep} from '../src/types/netlist'

const steps=splitFormula(seed.rules[3])
const design=(microcode:MicroStep[])=>({...seed,rules:seed.rules.map(r=>r.name==='MIX'?{...r,microcode}:r)})
it.each(executionModes)('holds one instruction through two microcycles on %s',async execution=>{
  const built=buildRisc({...design(steps),execution,expectedOut:14})
  expect(built.error).toBeUndefined()
  const mix=built.frames!.filter(f=>f.activity.rule===3)
  expect(mix).toHaveLength(2)
  expect(mix[0]).toMatchObject({pc:3,retired:3,write:false,store:false,activity:{alu:12,micro:{hold:true,save:true,pulse:1,step:0}}})
  expect(mix[1]).toMatchObject({pc:3,retired:3,write:true,result:14,activity:{micro:{temp:12,hold:false,pulse:2,step:1}}})
  expect(built.frames!.at(-1)).toMatchObject({out:14,retired:7,cycle:execution==='single'?8:execution==='serial'?16:9})
  const report=await runHdl({source:built.source!,tests:built.tests!,tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)
it('rejects stale temporary inputs and invalid control words',()=>{
  for(const list of [[steps[1],steps[0]],steps.slice(0,1),[...steps,...steps,...steps],[steps[0],{...steps[1],pulse:16}]]){
    expect(validShape(design(list))).toBe(false)
  }
})
it('allows exactly one store at the last step and respects the final condition',()=>{
  for(const when of ['zero','nonzero'] as const){
    const d=design(steps)
    d.rules[3].writeback={source:'alu',destination:'ram',when}
    const run=buildRisc({...d,execution:'pipeline'})
    const mix=run.frames!.filter(f=>f.activity.rule===3)
    expect(mix.map(f=>f.store)).toEqual([false,when==='nonzero'])
    expect(run.ram![3]).toBe(when==='nonzero'?14:0)
    expect(mix[0].fetch).toBeUndefined()
    expect(mix[1].fetch).toBe(4)
  }
})
it('supports four steps, masks shifts and restarts the sequencer',()=>{
  const d=design([...steps,{left:'T',right:'D',op:'<<',pulse:15},{left:'T',right:'A',op:'-',pulse:0}])
  const run=buildRisc({...d,program:seed.program.replace('ST r3','MIX r3, r1, r2\nST r3')})
  const hits=run.frames!.filter(f=>f.activity.rule===3)
  expect(hits.map(f=>f.activity.micro.step)).toEqual([0,1,2,3,0,1,2,3])
  expect(hits[3].result).toBe(53)
  expect(hits[7].result).toBe(65*2**21-3)
})
