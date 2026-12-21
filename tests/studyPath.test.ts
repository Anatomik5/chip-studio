import {it,expect} from 'vitest'
import {nextStudy,readBookmark} from '../src/ui/guide/studyPath'
import {namedCopy,readRecent} from '../src/ui/recentProjects'
import {chapters} from '../src/engine/courseProject'
import {topics,experiment} from '../src/engine/practice'
import {buildRisc} from '../src/engine/riscDesign'

it('resumes a chapter, a practice variant and then design',()=>{
  const finished={done:[...chapters]}
  const b=readBookmark('{"topic":"branch","variant":2}')
  expect(nextStudy({last:'alu',done:[]},[],b).chapter).toBe('alu')
  expect(nextStudy(finished,[],b)).toMatchObject({phase:'practice',topic:'branch',variant:2})
  expect(nextStudy(finished,['branch'],b)).toMatchObject({topic:'bits',variant:0})
  expect(nextStudy(finished,[...topics],b).phase).toBe('design')
  expect(readBookmark('{"topic":"branch","variant":3}')).toBeUndefined()
  expect(readBookmark('broken')).toBeUndefined()
})

it('copies six runnable exercises into the designer without changing their results',()=>{
  for(const id of topics.slice(0,6))for(const variant of [0,1,2]){
    const task=experiment(id,variant)
    const result=buildRisc(task.design!)
    const end=result.frames!.at(-1)!
    expect(end.halted&&!end.fault).toBe(true)
    const actual=id==='encoding'?parseInt(result.rows![0].hex[2],16):
      id==='branch'?end.discarded:id==='throughput'?end.cycle:end.out
    expect(actual).toBe(task.answer)
  }
})
it('keeps named copies beyond five recent entries and refuses duplicate names',()=>{
  const draft={title:'Core',source:'module top; endmodule',tests:'test t',pcf:'pin',target:'70'}
  const copies=Array.from({length:7},(_,i)=>({...draft,title:'Core '+i}))
  const next=namedCopy(copies,draft,'  Test  ')!
  expect(readRecent(JSON.stringify(next),Infinity)).toEqual([{...draft,title:'Test'},...copies])
  expect(readRecent(JSON.stringify(next))).toHaveLength(5)
  expect(namedCopy(next,draft,'test')).toBeUndefined()
})
