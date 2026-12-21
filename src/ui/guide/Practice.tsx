import { useEffect, useRef, useState } from 'react'
import { experiment, topics, type Topic } from '../../engine/practice'
import { course } from '../../library/practice'
import { useLang } from '../lang'
import './practice.css'
import type { Bookmark } from './studyPath'
import type {RiscDesign} from '../../types/netlist'

export const practiceKey = 'chip-practice-v1'
export function completedTopics() {
  try {
    const saved = JSON.parse(localStorage.getItem(practiceKey) ?? '[]')
    if (Array.isArray(saved)) return topics.filter(id => saved.includes(id))
  } catch { /* session only */ }
  return []
}

export default function Practice({ done, finish, close, design, lessons, initial, bookmark, explore }: {
  initial?:Bookmark; bookmark(b:Bookmark):void; explore(design:RiscDesign,topic:Topic,variant:number):void
  done: Topic[]; finish(ids: Topic[]): void; close(): void; design(): void; lessons(): void
}) {
  const { t } = useLang(), units = course(t)
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  const [id, select] = useState<Topic>(() => initial?.topic ?? topics.find(x => !done.includes(x)) ?? 'bits')
  const [variant, setVariant] = useState(initial?.variant??0)
  const [run, setRun] = useState(() => experiment(id, variant))
  const [input, write] = useState(''), [feedback, show] = useState<'wrong' | 'pass' | 'review'>()
  const [title, theory, question, hint] = units[id]
  const reviewed = feedback === 'pass' || feedback === 'review'
  const next = topics.find(x => !done.includes(x) && x !== id)
  function open(topic: Topic, v = 0) {
    bookmark({topic,variant:v})
    select(topic); setVariant(v); write(''); show(undefined); setRun(experiment(topic, v))
  }
  return <dialog className="practice" ref={modal} onCancel={close} aria-labelledby="course-title">
    <header><h2 id="course-title">{t('Архитектура компьютера', 'Computer architecture')}</h2>
      <span>{done.length} / {topics.length}</span>
      <button onClick={close} aria-label={t('Закрыть', 'Close')}>×</button></header>
    <div className="practice-body">
      <aside>
        <button onClick={lessons}>{t('Основы логики и Verilog', 'Logic and Verilog basics')} ↗</button>
        {topics.map((x, i) => <button key={x} data-testid={'unit-' + x} onClick={() => open(x)}
          aria-current={x === id ? 'step' : undefined}>{done.includes(x) ? '✓' : i + 1} · {units[x][0]}</button>)}
        <button onClick={design}>{t('Своя архитектура', 'Custom architecture')} ↗</button>
      </aside>
      <section key={id + variant}>
        <small>{id === 'cache' || id === 'timing' ? t('Учебная модель', 'Teaching model') :
          id === 'encoding' ? t('Ассемблер', 'Assembler') : t('Симуляция Verilog', 'Verilog simulation')} · {variant + 1}/3</small>
        <h2>{title}</h2><p>{theory}</p>
        <pre>{run.program}</pre>
        <form onSubmit={event => {
          event.preventDefault()
          if (Number(input) !== run.answer) return show('wrong')
          show('pass')
          if (done.includes(id)) return
          const ids = [...done, id]
          finish(ids)
          try { localStorage.setItem(practiceKey, JSON.stringify(ids)) } catch { /* session only */ }
        }}>
          <label htmlFor="prediction">{question}</label>
          <div className="row"><input id="prediction" type="number" step="1" required value={input} disabled={reviewed}
            onChange={e => { write(e.target.value); show(undefined) }}/>
            {!reviewed && <button className="primary" data-testid="predict">{t('Проверить', 'Check')}</button>}
          </div>
        </form>
        <div role="status">{feedback === 'wrong' && <p>{t('Попробуйте ещё раз. ', 'Try again. ')}{hint}</p>}
          {reviewed && <strong>{feedback === 'pass' ? t('Верно', 'Correct') : t('Разбор без зачёта', 'Review only')} · {run.answer}</strong>}</div>
        {reviewed ? <>
          <pre>{run.evidence.join('\n')}</pre>
          <div className="row">
            {feedback === 'pass' && (next ? <button className="primary" onClick={() => open(next)}>{units[next][0]} →</button>
              : <button className="primary" onClick={design}>{t('Создать своё ядро', 'Design a core')} →</button>)}
            <button data-testid="practice-variant" onClick={() => open(id, (variant + 1) % 3)}>{t('Другой вариант', 'New variant')}</button>
          </div>
          {run.design && <button data-testid="practice-explore" onClick={()=>explore(run.design!,id,variant)}>
            {t('Открыть эту программу в конструкторе','Open this program in the designer')} →</button>}
        </> : <>
          <details><summary>{t('Подсказка', 'Hint')}</summary>{hint}</details>
          <button className="link" onClick={() => show('review')}>{t('Показать разбор без зачёта', 'Review without credit')}</button>
        </>}
      </section>
    </div>
  </dialog>
}
