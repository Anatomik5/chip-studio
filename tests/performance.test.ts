import {it,expect} from 'vitest'
import {benchmark,profiles} from '../src/engine/performance'
import {seed} from '../src/engine/riscDesign'
import {branchExample} from '../src/engine/branchExample'
import {replacementExample} from '../src/engine/cache'
import {splitFormula} from '../src/engine/microcode'

it.each([seed,branchExample,replacementExample])('accounts for every clock on $name',d=>{
  const rows=[...benchmark(d)]
  expect(rows.map(r=>r.core)).toEqual(profiles)
  for(const r of rows){
    expect(r.status).toBe('ok')
    expect(r.retired).toBe(rows[0].retired)
    expect(r.cpi!*r.ipc!).toBeCloseTo(1)
    expect(Object.values(r.costs).reduce((a,b)=>a+b)).toBe(r.cycles)
    expect(r.costs.other).toBeGreaterThanOrEqual(0)
  }
  if(d===branchExample){
    expect(rows[4].costs.branches).toBe(14)
    expect(rows[5].costs.branches).toBe(4)
    expect(rows[5].retired).toBe(28)
    expect(rows[5].cycles).toBe(36)
  }
  if(d===replacementExample) expect(rows[8].costs.memory-rows[7].costs.memory).toBe(2)
},30000)
it('counts additional microsteps and flags missed targets',()=>{
  const d={...seed,expectedOut:0,rules:seed.rules.map(r=>r.name==='MIX'?{...r,microcode:splitFormula(r)}:r)}
  for(const r of benchmark(d)){
    expect(r.status).toBe('unexpected')
    expect(r.costs.micro).toBe(1)
    expect(r.retired).toBe(7)
  }
},30000)
it('does not report a throughput for incomplete or empty runs',()=>{
  const empty=benchmark({...seed,program:'HALT'}).next().value
  expect(empty).toMatchObject({retired:0,cpi:undefined,ipc:undefined})
  const limit=benchmark({...seed,program:'LI r1, 1\nloop: BNE r1, r0, loop'}).next().value
  expect(limit).toMatchObject({status:'limit',cpi:undefined,ipc:undefined})
})
