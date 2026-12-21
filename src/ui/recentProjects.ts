import type { ProjectFile } from './useStudio'

export type DraftProject = ProjectFile & { id?: string }
export const recentKey = 'chip-recent-projects-1'

export function readRecent(raw: string | null,limit=5): DraftProject[] {
  try {
    const data = JSON.parse(raw ?? '[]')
    if (Array.isArray(data)) return data.filter(p => p && typeof p.source === 'string' &&
      typeof p.title === 'string' && typeof p.tests === 'string' &&
      ['pcf','target','id'].every(k => p[k] === undefined || typeof p[k] === 'string')).slice(0,limit)
  } catch { /* ignore corrupt storage */ }
  return []
}

export function namedCopy(list:DraftProject[],project:DraftProject,name:string){
  const title=name.trim()
  if(!title||!project.source.trim()||list.some(p=>p.title.toLowerCase()===title.toLowerCase()))return
  return [{...project,title},...list]
}

function same(a: DraftProject, b: DraftProject) {
  return a.title === b.title && a.source === b.source && a.tests === b.tests &&
    (a.pcf ?? '') === (b.pcf ?? '') && (a.target ?? '50') === (b.target ?? '50')
}

export function switchDrafts(recent: DraftProject[], current: DraftProject, next: DraftProject) {
  const all = current.source.trim() || current.tests.trim() ? [current, ...recent] : recent
  return all.filter((p,i) => !same(p,next) && all.findIndex(other => same(p,other)) === i).slice(0,5)
}
