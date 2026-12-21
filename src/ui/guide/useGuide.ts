import { useEffect, useState } from 'react'
import type { StepId } from '../../agent/tutor'

/** What the person has seen. Everything here can be skipped, switched off and brought back. */
export interface GuideState { welcomed: boolean; hints: boolean; seen: StepId[]; lessons: string[] }
const KEY = 'chip-studio-guide'

function load(): GuideState {
  let saved: Partial<GuideState> = {}
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {} } catch { /* damaged storage only means the guide starts over */ }
  return { welcomed: saved.welcomed === true, hints: saved.hints !== false, seen: Array.isArray(saved.seen) ? saved.seen : [], lessons: Array.isArray(saved.lessons) ? saved.lessons : [] }
}

export function useGuide() {
  const [state, setState] = useState(load), [lessonsOpen, setLessonsOpen] = useState(false)
  const [firstLesson, startFirst] = useState(false)
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* the guide simply shows again next time */ } }, [state])
  return {
    ...state, lessonsOpen, firstLesson,
    openLessons: (first = false) => { startFirst(first); setLessonsOpen(true) },
    intro: () => setState(s => ({ ...s, welcomed: false })),
    closeLessons: () => setLessonsOpen(false),
    welcome: (hints: boolean) => setState(s => ({ ...s, welcomed: true, hints })),
    markSeen: (step: StepId) => setState(s => s.seen.includes(step) ? s : { ...s, seen: [...s.seen, step] }),
    replay: (step: StepId) => setState(s => ({ ...s, hints: true, seen: s.seen.filter(x => x !== step) })),
    setHints: (hints: boolean) => setState(s => ({ ...s, hints, seen: hints ? [] : s.seen })),
    finishLesson: (id: string) => setState(s => s.lessons.includes(id) ? s : { ...s, lessons: [...s.lessons, id] }),
  }
}
export type Guide = ReturnType<typeof useGuide>
