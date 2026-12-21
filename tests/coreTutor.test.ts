import { expect, it } from 'vitest'
import { inspectTrace, explainTrace } from '../src/agent/coreTutor'
import { directBackend } from '../src/agent/llm'
import { controlCore } from '../src/engine/controlLab'
import { firstExperiment } from '../src/engine/courseProject'

const run = (program:string) => controlCore(program).run!(4)
it('rejects a one-bit write explanation for the four-bit carry example',async()=>{
  const report=inspectTrace(run(firstExperiment.program),12,'out','ru')
  expect(report.guide).toContain('4 младших бита')
  await expect(explainTrace({...directBackend,async chat(_,emit){
    emit({message:{content:'В регистр записался только младший бит.'}})
  }},report,'ru','Почему?',new AbortController().signal)).rejects.toThrow('Inconsistent bit count')
})
it('does not use a pending write to explain the current output',()=>{
  const trace = run(firstExperiment.program)
  const before = inspectTrace(trace,8,'out','ru')
  expect(before.out).toBe(15)
  expect(before.evidence.map(e=>e.cycle)).toEqual([2,3])
  expect(inspectTrace(trace,8,'step','ru').key).toBe('carry')
  const after = inspectTrace(trace,9,'out','ru')
  expect(after).toMatchObject({out:0,key:'carry'})
  expect(after.evidence.map(e=>e.cycle)).toEqual([8,9])
  expect(inspectTrace(trace,12,'step','ru').key).toBe('stop')
})
it('finds the last matching store before a load, excluding unrelated and later stores',()=>{
  const trace=run('LI r0, 7\nST r0, 2\nST r1, 1\nLD r3, 2\nST r1, 2\nHALT')
  const report=inspectTrace(trace,18,'out','en')
  expect(report.out).toBe(7)
  expect(report.evidence.map(e=>e.cycle)).toEqual([5,11,12])
  expect(inspectTrace(trace,0,'out','en').key).toBe('initial')
})
it('distinguishes taken and skipped jumps and ignores future ones',()=>{
  const trace=run('LI r0, 2\nLI r1, 1\nloop: SUB r0, r1\nJNZ r0, loop\nHALT')
  expect(inspectTrace(trace,10,'branch','en').evidence).toEqual([])
  expect(inspectTrace(trace,11,'branch','en').summary).toBe('Branch taken')
  expect(inspectTrace(trace,18,'branch','en').summary).toBe('Branch skipped')
})
it('limits the context to facts even if the program contains user comments',()=>{
  const trace=run('IN r3 ; private comment\nHALT')
  const report=inspectTrace(trace,6,'out','en')
  expect(report.out).toBe(4)
  expect(JSON.stringify(report)).not.toContain('private')
})
