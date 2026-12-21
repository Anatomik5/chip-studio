import {it,expect} from 'vitest'
import {checkInstruction,readDraft,ruleError,starter} from '../src/engine/instructionLab'
import {buildRisc,executionModes} from '../src/engine/riscDesign'
import {runHdl} from '../electron/hdl'

it('rejects invalid and unreachable instructions',()=>{
  expect(ruleError({...starter,opcode:'1'})).toBeDefined()
  expect(ruleError({...starter,mnemonic:'HALT'})).toBeDefined()
  expect(readDraft({...starter,operator:'bad'})).toEqual(starter)
  expect(checkInstruction({...starter,expected:'65536'}).error).toBeDefined()
  expect(checkInstruction({...starter,program:'HALT\nMAC r3, r1, r2'}).error).toBeDefined()
  expect(checkInstruction({...starter,program:'MAC r3, r1, r2\nHALT'}).error).toBeDefined()
})
it('carries the expected number into independent Icarus checks even on disagreement',async()=>{
  for(const execution of executionModes)for(const expected of ['10','14']){
    const checked=checkInstruction({...starter,execution,combine:'-',expected})
    expect(checked.comparison?.match).toBe(true)
    expect(checked.end?.out).toBe(10)
    expect(checked.pass).toBe(expected==='10')
    const core=buildRisc(checked.design!)
    const report=await runHdl({source:core.source!,tests:core.tests!,tool:'icarus'})
    expect(report.ok,report.log).toBe(expected==='10')
    if(!report.ok)expect(report.log).toContain('SOME TESTS FAILED')
  }
},30000)
it('executes a renamed custom operation and reports the encoded word',()=>{
  const result=checkInstruction({...starter,width:32,registers:16,mnemonic:'MULT',combine:'',expected:'12'})
  expect(result.pass).toBe(true)
  expect(result.hit?.row?.hex).toBe('2a312000')
})
