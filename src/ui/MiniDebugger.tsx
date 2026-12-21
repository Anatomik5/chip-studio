import {useState} from 'react'
import {watchValues,type compileMiniC} from '../engine/miniC'
import {useLang} from './lang'

type Build=ReturnType<typeof compileMiniC>
export default function MiniDebugger({frames,stops,points,toggle,cycle,seek}:{
  frames:NonNullable<NonNullable<Build['run']>['frames']>
  stops:NonNullable<Build['stops']>
  points:number[]
  toggle:(line:number)=>void
  cycle:number
  seek:(cycle:number)=>void
}){
  const {t}=useLang()
  const [watch,setWatch]=useState('r1')
  const bank=watch.startsWith('r')?'regs':'ram'
  const {values,changes}=watchValues(frames,bank,Number(watch.slice(1)))
  const back=stops.filter(s=>s.cycle<cycle).at(-1)?.cycle??0
  const end=frames.length-1
  const next=stops.find(s=>s.cycle>cycle)?.cycle??end
  const hits=stops.filter(s=>points.includes(s.line))
  const previous=hits.filter(s=>s.cycle<cycle).at(-1)
  const forward=hits.find(s=>s.cycle>cycle)
  const current=stops.find(s=>s.cycle===cycle)
  const earlier=changes.filter(i=>i<cycle).at(-1)
  const later=changes.find(i=>i>cycle)
  return <div className="mini-debug">
    <div className="mini-nav">
      <button data-testid="debug-back" disabled={!cycle} onClick={()=>seek(back)}>← {t('Строка','Line')}</button>
      <b data-testid="debug-position">{current?'#'+current.line:'·'} / T{cycle}</b>
      <button data-testid="debug-next" disabled={cycle===end} onClick={()=>seek(next)}>{t('Строка','Line')} →</button>
    </div>
    <small>{t('Нажмите номер строки в Mini C, чтобы поставить или снять точку останова.','Click a Mini C line number to toggle a breakpoint.')}</small>
    <div className="mini-array">
      {points.map(n=><button key={n} aria-pressed={current?.line===n} onClick={()=>toggle(n)}>● {n} ×</button>)}
      <select aria-label={t('Добавить точку','Add breakpoint')} value="" onChange={e=>toggle(+e.target.value)}>
        <option value="" disabled>{t('+ Точка','+ Breakpoint')}</option>
        {[...new Set(stops.map(s=>s.line))].sort((a,b)=>a-b).filter(n=>!points.includes(n)).map(n=><option key={n} value={n}>#{n}</option>)}
      </select>
    </div>
    {!!points.length&&<div className="mini-nav">
      <button disabled={!previous} onClick={()=>previous&&seek(previous.cycle)}>← {t('Точка','Stop')}</button>
      <button disabled={!forward} data-testid="debug-run" onClick={()=>forward&&seek(forward.cycle)}>{t('До точки','To stop')} →</button>
    </div>}
    <div className="mini-nav">
      <select data-testid="debug-watch" aria-label={t('Наблюдать','Watch')} value={watch} onChange={e=>setWatch(e.target.value)}>
        {frames[0].regs.map((_,i)=><option key={i} value={'r'+i}>r{i}</option>)}
        {frames[0].ram?.map((_,i)=><option key={i} value={'m'+i}>RAM[{i}]</option>)}
      </select>
      <code data-testid="debug-value">{changes.includes(cycle)&&values[cycle-1]+' → '}{values[cycle]}</code>
    </div>
    <div className="mini-nav">
      <button disabled={earlier===undefined} onClick={()=>earlier!==undefined&&seek(earlier)}>←</button>
      <small>{t('Изменения','Changes')} · {changes.length}</small>
      <button data-testid="debug-change" disabled={later===undefined} onClick={()=>later!==undefined&&seek(later)}>→</button>
    </div>
  </div>
}
