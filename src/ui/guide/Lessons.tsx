import { useMemo, useState } from 'react'
import { compile } from '../../engine/compile'
import { schedule } from '../../engine/schedule'
import { parseTests, runTest } from '../../engine/testbench'
import { lessons } from '../../library/lessons'
import CodeEditor from '../CodeEditor'
import { useLang } from '../lang'
import Schematic from '../Schematic'
import type { Guide } from './useGuide'

const noop = () => undefined
const Rich = ({ text }: { text: string }) => <>{text.split(/(`[^`]+`)/g).map((part, i) => part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part)}</>

/** Interactive introduction to Verilog: one idea, one small task, checked by the real compiler and simulator. */
export default function Lessons({ guide, onFinish, create }: { guide: Guide; onFinish(): void; create(title: string, source: string, tests: string): void }) {
  const { t, pick } = useLang(), [index, setIndex] = useState(() => guide.firstLesson ? 0 : Math.max(0, lessons.findIndex(l => !guide.lessons.includes(l.id)))), lesson = lessons[index]
  const [drafts, setDrafts] = useState<Record<string, string>>({}), code = drafts[lesson.id] ?? lesson.starter
  const write = (text: string) => setDrafts(d => ({ ...d, [lesson.id]: text }))
  const compiled = useMemo(() => compile(code), [code]), plan = useMemo(() => compiled.netlist && schedule(compiled.netlist), [compiled])
  const check = useMemo(() => {
    if (!compiled.ok) return { pass: false, reason: undefined, problem: undefined }
    const { tests, problems } = parseTests(lesson.tests, compiled.netlist), reason = tests.flatMap(test => runTest(compiled.netlist!, test).checks).find(c => !c.pass)
    return { pass: !problems.length && !reason, reason, problem: problems[0] }
  }, [compiled, lesson])
  const error = compiled.diagnostics.find(d => d.severity === 'error'), shown = useMemo(() => compiled.diagnostics.filter(d => d.severity !== 'info'), [compiled])
  const last = index === lessons.length - 1, advance = () => { if (last) onFinish(); else setIndex(index + 1) }
  const state = check.pass ? t('Верно! Схема делает то, что нужно.', 'Correct! The circuit does what it should.')
    : error ? pick(error.message)
    : check.reason ? t(`Пока не так: ${check.reason.name} равно ${check.reason.actual}, а нужно ${check.reason.expected}.`, `Not yet: ${check.reason.name} is ${check.reason.actual}, but should be ${check.reason.expected}.`)
    : check.problem ? pick(check.problem.message) : ''
  return <div className="lessons" role="dialog" aria-modal="true" aria-label={t('Введение в Verilog', 'Introduction to Verilog')}>
    <header>
      <h2>{t('Уроки Verilog', 'Verilog lessons')}</h2>
      <ol>{lessons.map((l, i) => <li key={l.id}><button aria-current={i === index ? 'step' : undefined} className={guide.lessons.includes(l.id) ? 'done' : ''} onClick={() => setIndex(i)}>{i + 1}. {pick(l.title)}</button></li>)}</ol>
      <button data-testid="lessons-close" onClick={guide.closeLessons}>{t('Закрыть уроки', 'Close lessons')}</button>
    </header>
    <div className="lesson-body">
      <section className="lesson-text">
        <h1>{pick(lesson.title)}</h1>
        {lesson.idea.map((p, i) => <p key={i}><Rich text={pick(p)} /></p>)}
        <div className="task"><h3>{t('Задание', 'Task')}</h3><p><Rich text={pick(lesson.task)} /></p></div>
        <p className={`lesson-state ${check.pass ? 'good' : error ? 'bad' : ''}`} role="status" data-testid="lesson-state">{state}</p>
        <div className="row">
          {check.pass ? <button className="primary" data-testid="lesson-next" onClick={() => { guide.finishLesson(lesson.id); advance() }}>{last ? t('Закончить и выбрать схему', 'Finish and pick a design') : t('Следующий урок', 'Next lesson')}</button>
            : <button onClick={advance}>{last ? t('Закончить', 'Finish') : t('Пропустить урок', 'Skip this lesson')}</button>}
          {!check.pass && <button className="link" data-testid="lesson-solve" onClick={() => write(lesson.solution)}>{t('Показать решение', 'Show the solution')}</button>}
          {code !== lesson.starter && <button className="link" onClick={() => write(lesson.starter)}>{t('Начать заново', 'Start over')}</button>}
          {check.pass && <button data-testid="lesson-project" onClick={() => {
            guide.finishLesson(lesson.id)
            create(pick(lesson.title), code, lesson.tests)
          }}>{t('Открыть решение в IDE', 'Open solution in IDE')} →</button>}
        </div>
      </section>
      <section className="lesson-code"><CodeEditor key={lesson.id} value={code} onChange={write} diagnostics={shown} label={t('Код урока', 'Lesson code')} hints /></section>
      <section className="lesson-picture">{compiled.netlist && plan && <Schematic netlist={compiled.netlist} plan={plan} path="" onPath={noop} />}</section>
    </div>
  </div>
}
