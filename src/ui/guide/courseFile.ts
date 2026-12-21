import {normalizeCourse} from '../../engine/courseProject'
import {topics,type Topic} from '../../engine/practice'
import type {CourseProject} from '../../types/netlist'
import {readBookmark,type Bookmark} from './studyPath'

export type StudyFile={course:CourseProject;practice:Topic[];bookmark?:Bookmark}
const format='chip-studio-course-v1'
export const maxStudyBytes=128*1024

export function encodeStudy({course,practice,bookmark}:StudyFile){
  return JSON.stringify({format,course,practice,bookmark},null,2)
}

// Compare exact structure, including array order, independent of JSON key order.
function same(a:unknown,b:unknown):boolean{
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(Reflect.get(a,k),Reflect.get(b,k)))
}

export function decodeStudy(raw:string):StudyFile|undefined{
  if(raw.length>maxStudyBytes)return
  try{
    const data=JSON.parse(raw)
    if(data?.format!==format||!data.course||!Array.isArray(data.practice))return
    const practice:Topic[]=data.practice
    if(practice.length>topics.length||new Set(practice).size!==practice.length||practice.some(id=>!topics.includes(id)))return
    const bookmark=readBookmark(JSON.stringify(data.bookmark??null))
    if(data.bookmark!==undefined&&!bookmark)return
    const course=normalizeCourse(data.course)
    // Normalization can reduce the ALU stage if the student is editing a gate.
    // Preserve all actual design fields, never silently replace a broken file.
    if(![0,1,2,3].includes(data.course.alu.stage))return
    if(!Array.isArray(data.course.done)||data.course.done.length!==course.done.length||new Set(data.course.done).size!==course.done.length)return
    const canonical=JSON.parse(JSON.stringify({...course,done:data.course.done,alu:{...course.alu,stage:data.course.alu.stage}}))
    if(!same(data.course,canonical))return
    return {course,practice,bookmark}
  }catch{return}
}
