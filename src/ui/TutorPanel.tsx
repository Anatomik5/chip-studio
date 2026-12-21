import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RECOMMENDED_MODEL } from '../agent/llm'
import type { StepId } from '../agent/tutor'
import AiSettings from './AiSettings'
import { CodeDiff } from './CodeEditor'
import { useLang } from './lang'
import type { Studio } from './useStudio'
import type { ChatItem, Tutor } from './useTutor'

const listItem = /^\s*([-*•]|\d+[.)])\s+/
function inline(line: string): ReactNode[] {
  return line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) => {
    if (part.startsWith('`') && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>
    if (part.startsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>
    return part
  })
}
/** Enough Markdown for model answers. Text is inserted as React nodes, never as HTML. */
function Rich({ text }: { text: string }) {
  return <>{text.split(/(```[\s\S]*?(?:```|$))/g).map((block, i) => {
    if (block.startsWith('```')) return <pre key={i}>{block.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')}</pre>
    return block.split(/\n{2,}/).filter(p => p.trim()).map((paragraph, j) => {
      const lines = paragraph.split('\n').filter(l => l.trim())
      if (lines.every(l => listItem.test(l))) return <ul key={`${i}-${j}`}>{lines.map((l, k) => <li key={k}>{inline(l.replace(listItem, ''))}</li>)}</ul>
      return <p key={`${i}-${j}`}>{lines.map((l, k) => <span key={k}>{k > 0 && <br />}{inline(l.replace(/^#+\s*/, ''))}</span>)}</p>
    })
  })}</>
}

function ProposalCard({ item, studio, tutor }: { item: ChatItem; studio: Studio; tutor: Tutor }) {
  const { t } = useLang(), proposal = item.proposal!, { before, after } = proposal
  const codeChanged = proposal.source.trim() !== studio.source.replace(/\r\n/g, '\n').trim()
  const tone = after.total > 0 && !after.failures.length ? 'good' : after.failures.length ? 'bad' : ''
  return <section className="proposal" data-testid="proposal">
    <h3>{t('Предложенная правка', 'Proposed change')}</h3>
    <p className={`verdict ${tone}`}>{after.total === 0 ? t('Код собирается. Тестов пока нет.', 'The code builds. There are no tests yet.') : t(`Код собирается. Тесты: было ${before.passed} из ${before.total}, станет ${after.passed} из ${after.total}.`, `The code builds. Tests: ${before.passed} of ${before.total} before, ${after.passed} of ${after.total} after.`)}</p>
    {after.failures.length > 0 && after.total > 0 && <p className="fine">{proposal.tests !== undefined
      ? t('Часть тестов, написанных ИИ, не проходит. Проверьте, что неверно: тест или схема.', 'Some tests written by the AI fail. Check which is wrong: the test or the circuit.')
      : t('Часть ваших тестов не пройдёт. Если вы намеренно меняете поведение схемы, тесты могли устареть.', 'Some of your tests will fail. If you are changing the behaviour on purpose, they may be outdated.')}</p>}
    {!item.decision && <>
      {codeChanged && <CodeDiff before={studio.source} after={proposal.source} />}
      {proposal.tests !== undefined && <><h4>{t('Тесты', 'Tests')}</h4><CodeDiff before={studio.tests} after={proposal.tests} plain /></>}
      <footer><button className="primary" onClick={() => tutor.decide(item.id, 'applied')}>{t('Применить', 'Apply')}</button><button onClick={() => tutor.decide(item.id, 'rejected')}>{t('Отклонить', 'Reject')}</button></footer>
    </>}
    {item.decision && <footer><span>{item.decision === 'applied' ? t('Применено', 'Applied') : item.decision === 'rejected' ? t('Отклонено', 'Rejected') : t('Отменено', 'Undone')}</span>{item.decision === 'applied' && <button onClick={() => tutor.decide(item.id, 'undone')}>{t('Вернуть как было', 'Undo')}</button>}</footer>}
  </section>
}

function Setup({ tutor }: { tutor: Tutor }) {
  const { t } = useLang(), { status, download } = tutor
  if (download) return <div className="tutor-setup"><p>{download.model}: {download.text} {Math.round(download.share * 100)}%</p><progress value={download.share} /><button onClick={tutor.stop}>{t('Остановить', 'Stop')}</button></div>
  if (!status || (status.running && status.models.length)) return null
  if (tutor.settings && tutor.settings.provider !== 'ollama') {
    const known: Record<string, string> = { key: t('Ключ API не подошёл.', 'The API key was not accepted.'), limit: t('Исчерпан лимит запросов или баланс.', 'The request limit or balance is used up.'), network: t('Нет связи с сервисом.', 'The service cannot be reached.') }
    return <div className="tutor-setup"><p>{status.needsKey ? t('Введите ключ API в настройках.', 'Enter an API key in the settings.') : known[status.error ?? ''] ?? status.error ?? t('Сервис не вернул ни одной модели.', 'The service returned no models.')}</p><button onClick={() => void tutor.refresh()}>{t('Проверить ещё раз', 'Check again')}</button></div>
  }
  if (status.running) return <div className="tutor-setup"><p>{t(`Нужна модель. Рекомендуем ${RECOMMENDED_MODEL}: около 3,4 ГБ, хватит видеокарты на 6 ГБ.`, `A model is needed. We suggest ${RECOMMENDED_MODEL}: about 3.4 GB, fits a 6 GB graphics card.`)}</p><button className="primary" onClick={() => void tutor.pull(RECOMMENDED_MODEL)}>{t('Скачать модель', 'Download the model')}</button></div>
  if (status.installed) return <div className="tutor-setup"><p>{t('Ollama установлена, но не запущена.', 'Ollama is installed but not running.')}</p><button className="primary" disabled={tutor.starting} onClick={() => void tutor.start()}>{tutor.starting ? t('Запускаю…', 'Starting…') : t('Запустить ИИ', 'Start the AI')}</button></div>
  return <div className="tutor-setup"><p>{t('Наставник работает на вашем компьютере через Ollama. Установите её с сайта ollama.com и нажмите «Проверить».', 'The tutor runs on your computer through Ollama. Install it from ollama.com, then press Check.')}</p><button onClick={() => void tutor.refresh()}>{t('Проверить', 'Check')}</button></div>
}

export default function TutorPanel({ studio, tutor, onClose }: { studio: Studio; tutor: Tutor; onClose(): void }) {
  const { t } = useLang(), [text, setText] = useState(''), [setup, setSetup] = useState(false), chat = useRef<HTMLDivElement>(null), { status, draft } = tutor
  useEffect(() => { if (chat.current) chat.current.scrollTop = chat.current.scrollHeight }, [tutor.items, draft?.text, draft?.tool])
  const failing = studio.verification?.results.some(r => !r.pass), broken = !studio.compiled.ok && !!studio.source.trim()
  const suggestions: Record<StepId, string[]> = {
    start: studio.source.trim() ? [t('Что делает мой проект и как его проверить?', 'What does my project do and how can I test it?')] : [t('С чего начать, если я ничего не знаю?', 'Where do I start if I know nothing?')],
    code: broken ? [t('Объясни ошибку простыми словами', 'Explain the error in plain words'), t('Исправь ошибки', 'Fix the errors')] : [t('Объясни, что делает этот код', 'Explain what this code does')],
    schematic: studio.selected ? [t('Зачем нужен выбранный блок?', 'What is the selected block for?')] : [t('Проведи меня по схеме от входа к выходу', 'Walk me through the circuit from input to output')],
    simulate: [t('Что происходит в этом такте?', 'What is happening in this cycle?')],
    verify: failing ? [t('Почему падает тест?', 'Why does the test fail?'), t('Найди причину и исправь', 'Find the cause and fix it')] : [t('Добавь тесты для непроверенных случаев', 'Add tests for the cases not covered')],
    chip: [t('Как ускорить самую медленную цепь?', 'How can I speed up the slowest path?')],
  }
  const send = (question: string) => {
    if (!question.trim() || draft) return
    setText('')
    void tutor.ask(question.trim())
  }
  const working: Record<string, string> = {
    find_fix: t('Ищу неисправность перебором', 'Searching for the fault'), replace_lines: t('Правлю код и проверяю', 'Editing and checking the code'), write_code: t('Пишу код и проверяю', 'Writing and checking the code'),
    write_tests: t('Пишу тесты', 'Writing tests'), simulate: t('Запускаю симуляцию', 'Running a simulation'), inspect_signal: t('Смотрю на сигнал', 'Inspecting a signal'), retry: t('Пробую ещё раз', 'Trying again'),
  }
  return <aside className="tutor" aria-label={t('ИИ-наставник', 'AI tutor')}>
    <header className="tutor-head">
      <h2>{t('Наставник', 'Tutor')}</h2>
      {status?.running && status.models.length > 0 && <select aria-label={t('Модель', 'Model')} value={tutor.model} onChange={e => tutor.setModel(e.target.value)}>{status.models.map(m => <option key={m.name}>{m.name}</option>)}</select>}
      {tutor.settings && <button className="small" data-testid="ai-settings" onClick={() => setSetup(true)}>{t('Сменить ИИ', 'Change AI')}</button>}
      <button className="icon" onClick={onClose} aria-label={t('Скрыть панель', 'Hide panel')}>×</button>
    </header>
    {setup && tutor.settings && <AiSettings tutor={tutor} onClose={() => setSetup(false)} />}
    <Setup tutor={tutor} />
    <div className="chat" aria-live="polite" ref={chat}>
      {studio.source.trim() && <p className="fine">{studio.title || studio.compiled.top} · {t('Такт','Cycle')} {studio.frame?.state.cycle ?? '—'}</p>}
      {!tutor.items.length && !draft && <p className="chat-empty">{t('Спросите что угодно о схеме или попросите её изменить. Я вижу ваш код, ошибки и текущий такт. Любую правку вы сначала увидите и сами решите, принять ли её.', 'Ask anything about the circuit, or ask me to change it. I can see your code, the errors and the current clock cycle. You will see every change first and decide whether to accept it.')}</p>}
      {tutor.items.map(item => <article key={item.id} className={`message ${item.role}`}><Rich text={item.text} />{item.proposal && <ProposalCard item={item} studio={studio} tutor={tutor} />}</article>)}
      {draft && <article className="message assistant">{draft.text ? <Rich text={draft.text} /> : <p className="working">{draft.thinking ? t('Думаю', 'Thinking') : draft.tool ? working[draft.tool] ?? t('Работаю', 'Working') : t('Читаю схему', 'Reading the circuit')}…</p>}</article>}
    </div>
    {!draft && <div className="suggestions">{suggestions[studio.step].map(s => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>}
    <form className="ask" onSubmit={e => { e.preventDefault(); send(text) }}>
      <textarea value={text} onFocus={tutor.warm} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text) } }} placeholder={t('Вопрос или просьба', 'Question or request')} aria-label={t('Вопрос наставнику', 'Question for the tutor')} rows={2} />
      {draft ? <button type="button" onClick={tutor.stop}>{t('Стоп', 'Stop')}</button> : <button className="primary" disabled={!text.trim()}>{t('Спросить', 'Ask')}</button>}
    </form>
    <label className="think"><input type="checkbox" checked={tutor.think} onChange={e => tutor.setThink(e.target.checked)} />{t('Думать дольше: медленнее, но точнее', 'Think longer: slower, more accurate')}</label>
    <p className="fine">{tutor.settings && tutor.settings.provider !== 'ollama' ? tutor.settings.provider === 'claude' ? t('Отвечает Claude: вопросы и код уходят в Anthropic. ', 'Claude answers: questions and code go to Anthropic. ') : t(`Отвечает ${tutor.settings.baseUrl}: туда уходят вопросы и код. `, `${tutor.settings.baseUrl} answers: questions and code go there. `) : t('Модель работает на этом компьютере. ', 'The model runs on this computer. ')}{t('Объяснения могут быть неточными, код проверяет компилятор.', 'Explanations can be inaccurate; the compiler checks the code.')}</p>
  </aside>
}
