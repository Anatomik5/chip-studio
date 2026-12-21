import {it,expect} from 'vitest'
import {fiveStage} from '../src/engine/fiveStage'
import {buildRisc,seed} from '../src/engine/riscDesign'
import {cacheExample,replacementExample,policies} from '../src/engine/cache'
import {runHdl} from '../electron/hdl'

const config={lines:4,l1:1,l2:3,ram:8}
it.each([2,4,8])('handles repeated conflicts across both levels with %i lines',lines=>{
  const d={...seed,program:'LI r1, 7\nST r1, r0, 0\n'+[16,32,48,0,16,0,48,32,0].map(a=>'LD r2, r0, '+a).join('\n')+'\nOUT r2\nHALT'}
  const ref=buildRisc(d)
  if(!ref.frames) throw Error()
  for(const policy of policies){
    const run=fiveStage(d,ref,false,{...config,ways:2,policy,lines})
    expect(run.out).toBe(7)
    expect(run.cycles.some(c=>c.access?.sets?.[1]?.evicted!==undefined)).toBe(true)
    expect(run.regs).toEqual(ref.frames.at(-1)?.regs)
  }
})
it.each(policies)('executes two-way %s in the simulator and Icarus',async policy=>{
  const ref=buildRisc(replacementExample)
  if(!ref.frames) throw Error()
  const c={...config,ways:2 as const,policy}
  const run=fiveStage(replacementExample,ref,true,c)
  expect(run.regs).toEqual(ref.frames.at(-1)?.regs)
  expect(run.ram).toEqual(ref.ram)
  expect(run.out).toBe(14)
  const eviction=run.cycles.find(f=>f.access?.address===4)?.access?.sets?.[0]
  expect(eviction?.tags).toEqual([0,2])
  expect(eviction?.evicted).toBe(policy==='FIFO'?0:2)
  expect(run.stats.hits).toEqual(policy==='FIFO'?[1,1,2]:[2,0,2])
  const report=await runHdl({source:run.source,tests:run.tests,tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)
it.each([true,false])('holds the pipeline during cache misses, forwarding %s',async forward=>{
  const d=cacheExample
  const ref=buildRisc(d)
  if(!ref.frames) throw Error()
  const run=fiveStage(d,ref,forward,config)
  expect(run.stats).toEqual({wait:16,writes:1,hits:[1,1,1]})
  expect(run.cycles.length).toBe(fiveStage(d,ref,forward).cycles.length+16)
  expect(run.cycles.filter(c=>c.memory)).toHaveLength(4)
  expect(run.out).toBe(14)
  expect(run.regs).toEqual(ref.frames.at(-1)?.regs)
  expect(run.ram).toEqual(ref.ram)
  const report=await runHdl({source:run.source,tests:run.tests,tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)

it('changes conflict behavior with capacity and validates cycle counts',()=>{
  const ref=buildRisc(cacheExample)
  if(!ref.frames) throw Error()
  const run=fiveStage(cacheExample,ref,true,{lines:8,l1:2,l2:5,ram:12})
  expect(run.stats).toEqual({wait:24,writes:1,hits:[2,0,1]})
  expect(run.out).toBe(14)
  for(const patch of [{ram:0},{lines:3},{l2:9},{ram:65},{l1:1.5}]){
    expect(()=>fiveStage(cacheExample,ref,true,{...config,...patch})).toThrow()
  }
})

it('drains WB once and defers a taken branch until memory completes',()=>{
  const d={...seed,program:'LI r1, 7\nST r1, r0, 0\nBNE r1, r0, end\nST r0, r0, 0\nend: LD r3, r0, 0\nOUT r3\nHALT'}
  const ref=buildRisc(d)
  if(!ref.frames) throw Error()
  const run=fiveStage(d,ref,true,config)
  expect(run.cycles.filter(c=>c.flush)).toHaveLength(1)
  expect(run.cycles.filter(c=>c.write?.register===1)).toHaveLength(1)
  expect(run.out).toBe(7)
  expect(run.stats.writes).toBe(1)
})
