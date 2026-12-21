import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { normalizeCourse } from '../../engine/courseProject'
import type { CourseChapter as Chapter, CourseProject } from '../../types/netlist'

const key = 'chip-course-project-1'
function read(id: string) {
  try { return JSON.parse(localStorage.getItem(id) ?? 'null') } catch { return null }
}
function load() {
  const saved = read(key)
  return normalizeCourse(saved ?? {
    ...read('chip-course-progress-1'), kit:read('chip-first-core-v1'), alu:read('chip-alu-course-1'),
    memory:read('chip-memory-chapter-1'), control:read('chip-control-v1'),
  })
}

export function useCourseState() {
  const [course, update] = useState(load)
  const [temporary, warn] = useState(false)
  const patch = useCallback((part: Partial<CourseProject>) => update(old => ({ ...old, ...part })), [])
  const complete = useCallback((id: Chapter) => update(old => old.done.includes(id) ? old : {...old, done:[...old.done,id]}), [])
  useEffect(() => {
    try { localStorage.setItem(key,JSON.stringify(course)); warn(false) } catch { warn(true) }
  }, [course])
  return { course, patch, complete, temporary,replace:update }
}

export const CourseContext = createContext<ReturnType<typeof useCourseState> | null>(null)
export function useCourse() {
  const store = useContext(CourseContext)
  if (!store) throw Error('Missing course provider')
  return store
}
export function useComplete(chapter: Chapter, passed: boolean) {
  const { complete } = useCourse()
  useEffect(() => { if (passed) complete(chapter) }, [complete, chapter, passed])
}
