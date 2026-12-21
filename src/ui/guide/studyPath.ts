import {topics,type Topic} from '../../engine/practice'
import {chapters} from '../../engine/courseProject'
import type {CourseProject} from '../../types/netlist'

export type Bookmark={topic:Topic;variant:number}
export const bookmarkKey='chip-study-position-1'
export function readBookmark(raw:string|null):Bookmark|undefined {
  try {
    const b=JSON.parse(raw??'null')
    if(b && topics.includes(b.topic)&&[0,1,2].includes(b.variant))return {topic:b.topic,variant:b.variant}
  } catch { /* Continue from the first unfinished exercise. */ }
}
export function nextStudy(course:Pick<CourseProject,'done'|'last'>,done:Topic[],bookmark?:Bookmark){
  const chapter=course.last&&!course.done.includes(course.last)?course.last:chapters.find(c=>!course.done.includes(c))
  const topic=bookmark&&!done.includes(bookmark.topic)?bookmark.topic:topics.find(t=>!done.includes(t))
  const variant=bookmark?.topic===topic?bookmark?.variant??0:0
  return {chapter,topic,variant,phase:chapter?'course':topic?'practice':'design'}
}
