import type {fiveStage} from '../engine/fiveStage'
import type {PipelineCycle} from '../types/netlist'
import {useLang} from './lang'

type Run=ReturnType<typeof fiveStage>
export default function BranchPanel({runs,selected,frame,select,seek}:{
  runs:Run[];selected:number;frame:PipelineCycle;select(i:number):void;seek(i:number):void
}){
  const {t}=useLang()
  const run=runs[selected], branch=frame.branch
  const difference=runs[0].cycles.length-runs[1].cycles.length
  const direction=(taken:boolean)=>taken?t('переход','taken'):t('дальше','fall through')
  const bits=(value:number)=>value.toString(2).padStart(2,'0')
  function next(miss:boolean){
    const events=run.cycles.filter(c=>c.branch&&(!miss||c.flush))
    const target=events.find(c=>c.cycle>frame.cycle)??events[0]
    if(target) seek(target.cycle-1)
  }
  return <section className="bp">
    <div className="pl-modes">
      {runs.map(({prediction:p,done,cycles,fault},i)=><button key={i} data-testid={'bp-mode-'+i} aria-pressed={i===selected} onClick={()=>select(i)}>
        <b>{i?t('Двухбитный прогноз','Two-bit predictor'):t('Всегда дальше','Always fall through')} · {done?cycles.length+' '+t('такт.','cycles'):fault?t('Ошибка','Fault'):t('Лимит','Limit')}</b>
        <span>{t('Ошибки','Misses')} {p.misses} / {p.total}　{t('Точность','Accuracy')} {p.accuracy===undefined?'—':p.accuracy+'%'}</span>
      </button>)}
      {runs.every(r=>r.done)&&<strong data-testid="bp-gain">{t('Экономия','Savings')} · {difference} {t('такт.','cycles')}</strong>}
    </div>
    {!run.prediction.total?<p>{t('В этой трассе нет условных переходов. Попробуйте пример с циклом.','No branches in this trace. Try the loop example.')}</p>:<>
      <div className="pl-nav">
        <button data-testid="bp-next" onClick={()=>next(false)}>{t('Следующий переход','Next branch')} →</button>
        <button data-testid="bp-miss" disabled={!run.prediction.misses} onClick={()=>next(true)}>{t('К ошибке','Next miss')} →</button>
        {branch&&<span data-testid="bp-event" className="bp-event" data-miss={frame.flush}>
          PC {frame.pcs[2]} · {t('Прогноз','Prediction')} {direction(branch.predicted)} · {t('Факт','Actual')} {direction(branch.taken)} → PC {branch.next}
        </span>}
      </div>
      {selected===1&&<div className="pl-nav">
        {branch&&<><span>{t('Счётчик','Counter')} #{branch.slot}</span>
          {[0,1,2,3].map(n=><code className="bp-bit" data-active={branch.after===n} key={n}>{bits(n)}</code>)}
          <b data-testid="bp-bits">{bits(branch.before)} → {bits(branch.after)}</b>
          {branch.fetched!==branch.before&&<span>IF · {bits(branch.fetched)}</span>}</>}
        <small>{t('00 и 01 — дальше, 10 и 11 — переход. При переходе счётчик растёт, иначе уменьшается.','00 and 01 predict fall-through, 10 and 11 predict taken. Taken increments the counter, otherwise it decreases.')}</small>
      </div>}
    </>}
  </section>
}
