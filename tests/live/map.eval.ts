import { expect, it } from 'vitest'
import { directBackend } from '../../src/agent/llm'
import { inspectTrace, explainTrace } from '../../src/agent/coreTutor'
import { controlCore } from '../../src/engine/controlLab'
import { firstExperiment } from '../../src/engine/courseProject'

for (const [width,expected] of [[4,0],[8,16]] as const) {
  it('explains the '+width+' bit output using local Qwen',async () => {
    const trace = controlCore(firstExperiment.program,undefined,width).run!(4)
    const report = inspectTrace(trace,trace.length-1,'out','ru')
    const answer = await explainTrace(directBackend,report,'ru','Почему такой OUT?',AbortSignal.timeout(120000))
    console.log(width,answer)
    expect(answer).toMatch(new RegExp('\\b'+expected+'\\b'))
    expect(answer).toMatch(/15/)
    if(width===4) expect(answer).toMatch(/перенос|переполн|младш/i)
  },130000)
}
