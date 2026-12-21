import {it,expect} from 'vitest'
import {seed,buildRisc,executionModes,validShape} from '../src/engine/riscDesign'
import {stagesOf,validStages} from '../src/engine/aluRouting'
import {runHdl} from '../electron/hdl'
import type {AluStage} from '../src/types/netlist'

const design=(stages:AluStage[])=>({...seed,rules:seed.rules.map(r=>r.name==='MIX'?{...r,stages}:r)})
const base=stagesOf(seed.rules[3])

it('rejects invalid routing before RTL generation',()=>{
  for (const stages of [[],[...base,...base,...base],...[ 'Y1','Y2','Y3','missing','constructor' ].map(left=>[{...base[0],left}])]) {
    expect(validShape(design(stages as AluStage[]))).toBe(false)
  }
  expect(validStages(base,8)).toBe(false)
})
it.each(executionModes)('checks fanout, shifts and writeback in %s',async execution=>{
  const stages:AluStage[]=[...base,{left:'Y2',right:'Y1',op:'+'},{left:'Y3',right:'D',op:'<<'}]
  const d=JSON.parse(JSON.stringify(design(stages)))
  const result=buildRisc({...d,execution,expectedOut:104})
  expect(result.error).toBeUndefined()
  expect(result.frames!.find(f=>f.activity.rule===3)?.activity.stages).toEqual([12,14,26,104])
  expect(result.frames!.at(-1)?.out).toBe(104)
  const report=await runHdl({source:result.source!,tests:result.tests!,tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)
it('bypasses unused blocks and masks intermediate values',()=>{
  const run=buildRisc({...design([...base,{left:'Z',right:'A',op:'-'}]),width:16})
  const mix=run.frames!.find(f=>f.activity.rule===3)!
  expect(mix.activity.paths).not.toContain('feedback')
  expect(mix.activity.stages).toEqual([12,14,65533])
  expect(run.frames!.at(-1)?.out).toBe(65533)
})
