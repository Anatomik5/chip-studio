import { expect, it } from 'vitest'
import { readRecent, switchDrafts } from '../src/ui/recentProjects'

const a = { title:'A', source:'module a;', tests:'test A', pcf:'pins', target:'25' }
const b = { ...a, title:'B', tests:'test B' }
it('switches drafts without losing tests, pins or target', () => {
  expect(switchDrafts([b,a],a,b)).toEqual([a])
  expect(switchDrafts([b],a,a)).toEqual([b])
  expect(readRecent(JSON.stringify([b,a]))).toEqual([b,a])
})
it('filters malformed data and keeps five most recent drafts', () => {
  expect(readRecent(']')).toEqual([])
  expect(readRecent(JSON.stringify([a, null, {...a,pcf:5}]))).toEqual([a])
  const drafts = Array.from({length:6}, (_, i) => ({...a,title:String(i)}))
  expect(switchDrafts(drafts,b,a)).toEqual([b,...drafts.slice(0,4)])
})
