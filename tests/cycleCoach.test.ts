import { expect, it } from 'vitest'
import { fromTrace, lesson, nextSkill, practiceExample, skills, mastered, readRound, recordAttempt, resumeExercise } from '../src/agent/cycleCoach'
import { controlCore } from '../src/engine/controlLab'
import { runHdl } from '../electron/hdl'

it.each([4,8] as const)('compares every cycle of a %i-bit lesson with Icarus',async width=>{
  const cpu=controlCore('LI r0, 2\nLI r1, 1\nLI r3, 15\nloop: ADD r3, r1\nST r3, 5\nLD r2, 5\nSUB r0, r1\nJNZ r0, loop\nHALT',undefined,width)
  const frames=cpu.run!(0)
  const lines=['test trace','reset=1 n=0','clock','reset=0']
  for(const f of frames){
    if(f.cycle)lines.push('clock')
    lines.push('expect pc='+f.pc+' phase='+f.phase+' out='+f.out+' halted='+Number(f.halted)+' ram[5]='+f.ram[5]+
      ' '+f.regs.map((v,i)=>'regs['+i+']='+v).join(' '))
    if(f.activity.blocks.includes('alu'))lines.push('expect C='+f.activity.flags[0]+' y='+f.activity.y)
  }
  const report=await runHdl({source:cpu.source!,tests:lines.join('\n'),tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)

it('uses the following snapshot for every exercise, including both branch outcomes',()=>{
  for(const width of [4,8] as const) for(const skill of skills) for(const index of [0,1]){
    const task=practiceExample(skill,index,width)
    expect(task.skill).toBe(skill)
    const result=lesson(task,'en')
    const after=task.frames[task.cycle+1]
    expect(result.value).toBe(skill==='JNZ'?after.pc:after.regs[3])
    expect(result.clue).toBeLessThan(task.cycle)
    if(skill==='SUB')expect(result.explanation).toContain(index?'no borrow':'borrow required')
    if(skill==='LD')expect(task.frames[result.clue].ram[task.frames[task.cycle].address]).toBe(result.value)
    if(skill==='JNZ')expect(result.value).toBe(index?2:3)
  }
})
it('grades the destination register even when OUT is unchanged',()=>{
  const frames=controlCore('LI r0, 7\nLI r1, 9\nSUB r0, r1\nHALT').run!(4)
  const task=fromTrace(frames,frames.length-1)!
  expect(lesson(task,'ru')).toMatchObject({value:14,proof:'r0 = 14 · OUT = 0'})
  expect(lesson(task,'ru').explanation).toContain('нужен заём')
  expect(fromTrace(frames.slice(0,9),0)).toBeUndefined()
})
it('repeats assisted work, then spaces out a second miss',()=>{
  const miss={skill:'LD',assisted:true} as const
  expect(nextSkill([miss])).toBe('LD')
  expect(nextSkill([miss,miss])).toBe('ADD')
  expect(nextSkill([miss,miss,{skill:'ADD',assisted:false}])).toBe('LD')
  expect(nextSkill([miss,{skill:'LD',assisted:false}])).toBe('ADD')
})

it('retains the next exercise and requires an independent answer in every topic',()=>{
  let r=readRound(null)
  for(const skill of skills)r=recordAttempt(r,{skill,assisted:skill==='LD'})
  expect(mastered(r.history)).toEqual(['ADD','SUB','JNZ'])
  const restored=readRound(JSON.parse(JSON.stringify(r)))
  expect(restored.pending?.skill).toBe('LD')
  const task=resumeExercise(restored,controlCore('HALT').run!(4),0)
  expect(task.skill).toBe('LD')
  r=recordAttempt(restored,{skill:'LD',assisted:false})
  expect(mastered(r.history)).toEqual(skills)
  expect(r.pending).toBeUndefined()
})
it('ignores malformed progress and does not restore a nonexistent cycle',()=>{
  expect(readRound({history:[null],number:2})).toEqual(readRound(null))
  const r=readRound({number:2,history:[],pending:{skill:'SUB',index:0,assisted:true,originalCycle:8}})
  const task=resumeExercise(r,controlCore('HALT').run!(0),0)
  expect(task.original).toBe(false)
  expect(task.skill).toBe('SUB')
})
