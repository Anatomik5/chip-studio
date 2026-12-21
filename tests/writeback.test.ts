import {expect,it} from 'vitest'
import {buildRisc,executionModes,seed,validShape,withImmediate} from '../src/engine/riscDesign'
import {runHdl} from '../electron/hdl'
import type {Writeback} from '../src/types/netlist'

function core(writeback:Writeback, program=seed.program) {
  return {...seed,program,rules:seed.rules.map(r=>r.name==='MIX'?{...r,writeback}:r)}
}

it.each(executionModes)('routes ALU to memory with a masked address and back on %s',async execution=>{
  const program='LI r1, 67\nLI r2, 4\nLI r3, 2\nMIX r3, r1, r2\nLD r1, r0, 3\nOUT r1\nHALT'
  const d=core({source:'alu',destination:'ram',when:'nonzero'},program)
  const built=buildRisc({...d,execution,expectedOut:270})
  expect(built.error).toBeUndefined()
  const event=built.frames!.find(f=>f.activity.rule===3)!
  expect(event).toMatchObject({store:true,write:false,address:3,data:270})
  expect(event.activity.paths).toContain('aluStore')
  expect(built.frames!.at(-1)?.regs[3]).toBe(2)
  expect(built.frames!.at(-1)?.out).toBe(270)
  const check=await runHdl({source:built.source!,tests:built.tests!,tool:'icarus'})
  expect(check.ok,check.log).toBe(true)
},30000)

it('gates by the ALU result independently of the selected memory value',async()=>{
  const program='LI r1, 3\nLI r2, 7\nST r2, r0, 3\nLI r3, 0\nMIX r3, r1, r0\nOUT r3\nHALT'
  for(const when of ['zero','nonzero'] as const){
    const d=core({source:'ram',destination:'rd',when},program)
    const expectedOut=when==='zero'?7:0
    const run=buildRisc({...d,width:16,expectedOut})
    const hit=run.frames!.find(f=>f.activity.rule===3)!
    expect(hit.activity).toMatchObject({alu:0,selected:7,memory:7,enabled:when==='zero'})
    expect(run.frames!.at(-1)?.out).toBe(expectedOut)
    const check=await runHdl({source:run.source!,tests:run.tests!,tool:'icarus'})
    expect(check.ok,check.log).toBe(true)
  }
},30000)

it('selects the sign-extended immediate and rejects unknown controls',()=>{
  const d=core({source:'b',destination:'rd',when:'always'})
  expect(buildRisc(withImmediate(d,4,'-1')!).frames!.at(-1)?.out).toBe(4294967295)
  for(const key of ['source','when','destination']) {
    const bad=structuredClone(d)
    Object.assign(bad.rules[3].writeback!,{[key]:'invalid'})
    expect(validShape(bad)).toBe(false)
  }
})
