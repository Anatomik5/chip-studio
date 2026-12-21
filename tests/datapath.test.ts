import {it,expect} from 'vitest'
import {seed,buildRisc,executionModes,withImmediate,validShape} from '../src/engine/riscDesign'
import {runHdl} from '../electron/hdl'

it('preserves labels, comments and other calls when cloning a rule',()=>{
  const design={...seed,program:'start: MIX r3, r1, r2 // test\r\nMIX r3, r1, r2\r\nHALT'}
  const variant=withImmediate(design,1,'5')!
  expect(variant.program).toBe('start: MIXI r3, r1, 5 // test\r\nMIX r3, r1, r2\r\nHALT')
  expect(withImmediate(variant,2,'1')?.rules.at(-1)?.name).toBe('MIXI1')
  expect(withImmediate(variant,1,'-2048')?.rules).toHaveLength(seed.rules.length+1)
  expect(withImmediate(variant,1,'2048')).toBeUndefined()
  expect(withImmediate(variant,1,'-2049')).toBeUndefined()
  expect(buildRisc({...variant,program:variant.program.replace('5','r2')}).line).toBe(1)
  expect(validShape({...variant,rules:[{...seed.rules[0],operandB:'imm'}]})).toBe(false)
})

it.each(executionModes)('checks signed immediates against Icarus in %s',async execution=>{
  for(const width of [16,32] as const){
    const design=withImmediate({...seed,width,execution},4,'-5')!
    const built=buildRisc({...design,expectedOut:2**width-13})
    const hit=built.frames!.find(f=>f.activity.paths.includes('immediate'))!
    expect(hit.activity.operandB).toBe(2**width-5)
    expect(hit.row.hex.slice(-3)).toBe('ffb')
    expect(built.frames!.at(-1)?.out).toBe(2**width-13)
    const report=await runHdl({source:built.source!,tests:built.tests!,tool:'icarus'})
    expect(report.ok,report.log).toBe(true)
  }
},30000)

it.each(executionModes)('tracks transfers on %s including idle slots',execution=>{
  const frames=buildRisc({...seed,execution}).frames!
  const mix=frames.find(f=>f.activity.rule===3)!
  expect(mix.activity).toMatchObject({a:3,old:2,ra:1,rb:2})
  expect(mix.activity.paths).toEqual(expect.arrayContaining(['feedback','operands','result']))
  expect(mix.regs[3]).toBe(2)
  expect(frames[mix.cycle+1].regs[3]).toBe(14)
  expect(frames.find(f=>f.store)?.activity.paths).toContain('store')
  expect(frames.find(f=>f.activity.rule===4)?.activity.paths).toContain('load')
  expect(frames.find(f=>f.activity.rule===7)?.activity.paths).toContain('output')
  expect(frames.at(-1)?.activity.paths).toEqual([])
  for(const f of frames.filter(f=>!f.valid)) expect(f.activity.paths).toEqual(['fetch','decode'])
})
it('suppresses discarded output and rejects writes to zero',()=>{
  const frames=buildRisc({...seed,execution:'pipeline',program:'LI r1, 1\nBNE r1, r0, done\nOUT r1\ndone: HALT'}).frames!
  expect(frames.find(f=>f.flush)?.activity.paths).toContain('compare')
  expect(frames.some(f=>f.activity.paths.includes('output'))).toBe(false)
  expect(buildRisc({...seed,program:'ADD r0, r1, r1\nHALT'}).line).toBe(1)
})
