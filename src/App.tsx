import {readPreference,writePreference} from './ui/preferences'
import { useEffect, useRef, useState } from 'react'
import WorkspacePanels, { EditorHandle, useWorkspace } from './ui/Workspace'
import type { StepId } from './agent/tutor'
import { compile } from './engine/compile'
import { exportForTools } from './engine/toolchain'
import { freeName, isTestbench, joinFiles, modulesIn, splitFiles, topOf, unix } from './engine/files'
import type { OpenedFile } from './types/desktop'
import type { Lang } from './types/netlist'
import Lessons from './ui/guide/Lessons'
import Tour from './ui/guide/Tour'
import { useGuide } from './ui/guide/useGuide'
import Welcome from './ui/guide/Welcome'
import ThemeToggle, { useTheme } from './ui/ThemeToggle'
import { LangContext, WhereContext } from './ui/lang'
import { ChipStep, VerifyStep } from './ui/steps/ResultSteps'
import { CourseContext, useCourseState } from './ui/guide/courseProgress'
import StartStep from './ui/StudioHome'
import { CodeStep, SchematicStep } from './ui/steps/EditSteps'
import SimulateStep from './ui/steps/SimulateStep'
import TutorPanel from './ui/TutorPanel'
import { stepOrder, useStudio, type ProjectFile } from './ui/useStudio'
import { useTutor } from './ui/useTutor'
import ProjectFlow from './ui/ProjectFlow'
import { strToU8, zipSync } from 'fflate'

const steps: Record<StepId, { ru: string; en: string }> = {
  start: { ru: 'Главная', en: 'Home' }, code: { ru: 'Код', en: 'Code' }, schematic: { ru: 'Схема', en: 'Schematic' }, simulate: { ru: 'Симуляция', en: 'Simulate' }, verify: { ru: 'Проверка', en: 'Verify' }, chip: { ru: 'Кристалл', en: 'Chip' },
}
/** Files are read and written by the desktop app, or by the browser when the page runs on its own. */
async function openFiles(): Promise<OpenedFile[]> {
  if (window.chipStudio) return window.chipStudio.openFiles()
  return new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: '.v,.sv,.vh,.svh,.hex,.mem,.s,.asm,.chip' })
    input.onchange = async () => resolve(await Promise.all([...input.files ?? []].map(async f => ({ name: f.name, text: await f.text() }))))
    input.oncancel = () => resolve([])
    input.click()
  })
}
async function saveFile(suggestedName: string, text: string): Promise<boolean> {
  if (window.chipStudio) return !!await window.chipStudio.saveFile({ suggestedName, text })
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text])), download: suggestedName })
  link.click()
  URL.revokeObjectURL(link.href)
  return true
}
/** Verilog files as project files; testbenches are kept but left out of the build. */
const toSources = (files: OpenedFile[]) => files.map(f => { const text = unix(f.text); return { name: f.name, text, off: isTestbench(text) } })
function readProject(files: OpenedFile[]): ProjectFile {
  const saved = files.find(f => /\.chip$/i.test(f.name))
  if (saved) {
    const data = JSON.parse(saved.text) as Partial<ProjectFile>
    if (typeof data.source !== 'string') throw new Error('no source')
    return { title: typeof data.title === 'string' ? data.title : saved.name.replace(/\.\w+$/, ''), source: data.source, tests: typeof data.tests === 'string' ? data.tests : '',
      pcf: typeof data.pcf === 'string' ? data.pcf : '', target: typeof data.target === 'string' ? data.target : '50' }
  }
  const sources = toSources(files)
  if (files.length === 1) sources[0].off = false // a lone testbench should show its errors, not an empty project
  const source = joinFiles(sources)
  return { title: files.length === 1 ? files[0].name.replace(/\.\w+$/, '') : compile(source).top ?? files[0].name, source, tests: '' }
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => (new URLSearchParams(location.search).get('lang') ?? readPreference('chip-studio-lang')) === 'en' ? 'en' : 'ru'), [tutorOpen, setTutorOpen] = useState(false), [notice, setNotice] = useState(''), [help, setHelp] = useState(false), [exporting, setExporting] = useState(false), [theme, setTheme] = useTheme(), guide = useGuide()
  const course = useCourseState()
  const [quickCpu,startCpu]=useState(false)
  const studio = useStudio(lang), tutor = useTutor(studio, lang), t = (ru: string, en: string) => lang === 'ru' ? ru : en
  const index = stepOrder.indexOf(studio.step), main = useRef<HTMLElement>(null)
  // Code can become broken while a later step is open (for example after undoing an AI change).
  const step = index > studio.reach ? stepOrder[studio.reach] : studio.step, position = stepOrder.indexOf(step)
  const ws = useWorkspace(), ide = ws.enabled && step !== 'start'
  const showTutor = ide ? ws.assistant : tutorOpen, changeTutor = ide ? ws.toggleAssistant : setTutorOpen
  useEffect(() => { if (tutor.draft) changeTutor(true) }, [!!tutor.draft, changeTutor])
  useEffect(() => { if (step !== studio.step) studio.setStep(step) }, [step, studio])
  useEffect(() => { document.documentElement.lang = lang; writePreference('chip-studio-lang', lang) }, [lang])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer) }, [notice])
  const go = (next: StepId) => { studio.setFocus(undefined); studio.setStep(next); main.current?.scrollTo(0, 0) }

  const unreadable = () => setNotice(t('Не удалось прочитать файл. Подходят .v, .sv, .vh и проекты .chip до 2 МБ.', 'The file could not be read. Use .v, .sv, .vh or .chip projects up to 2 MB.'))
  const tellSkipped = (files: { name: string; off: boolean }[]) => {
    const off = files.filter(f => f.off).map(f => f.name)
    if (off.length) setNotice(t(`Тестбенч не участвует в сборке: ${off.join(', ')}`, `Testbench left out of the build: ${off.join(', ')}`))
  }
  const open = async () => {
    try {
      const files = await openFiles()
      if (!files.length) return
      const project = readProject(files)
      studio.open(project)
      tellSkipped(splitFiles(project.source))
    } catch { unreadable() }
  }
  const addFiles = async () => {
    try {
      const picked = (await openFiles()).filter(f => !/\.chip$/i.test(f.name))
      if (!picked.length) return
      const list: { name: string; text: string; off: boolean }[] = splitFiles(studio.source).map(f => ({ ...f, name: f.name || `${modulesIn(f.text)[0] ?? 'main'}.v` }))
      for (const f of toSources(picked)) list.push({ ...f, name: freeName(list, f.name) })
      studio.setSource(joinFiles(list, topOf(studio.source)))
      tellSkipped(list.slice(-picked.length))
    } catch { unreadable() }
  }
  const save = async (name: string, text: string) => {
    try { if (await saveFile(name, text)) setNotice(t('Сохранено', 'Saved')) } catch { setNotice(t('Не удалось сохранить файл. Проверьте, есть ли доступ к папке.', 'The file could not be saved. Check that the folder is writable.')) }
  }
  const fileName = (studio.title || studio.compiled.top || 'design').replace(/[\\/:*?"<>|]/g, ' ').trim()
  const saveProject = () => void save(fileName + '.chip', JSON.stringify({ format: 'chip-studio', version: 1,
    title: studio.title, source: studio.source, tests: studio.tests, pcf: studio.pcf, target: studio.target }, null, 2))
  /** One file is saved as it is; a project of several files goes into a folder. */
  const exportVerilog = async () => {
    const files = splitFiles(studio.source), [first] = files
    if (files.length === 1) { await save(first.name || `${fileName}.v`, first.text); return }
    await writeFolder(files.map(f => ({ name: f.name || 'main.v', text: f.text })))
  }
  const exportTools = async () => {
    if (studio.pending || !studio.compiled.ok) return
    try {
      const files = exportForTools(splitFiles(studio.source), studio.compiled.netlist!, studio.tests, Number(studio.target))
      if (studio.pcf.trim()) files.push({ name: 'pins.pcf', text: studio.pcf })
      await writeFolder(files)
    } catch { setNotice(t('Проверьте частоту (1–500 МГц), программу и тесты проекта.', 'Check the target (1–500 MHz), program and project tests.')) }
  }
  const writeFolder = async (files: OpenedFile[]) => {
    try {
      const seen = new Set<string>()
      for (const { name } of files) {
        if (!name || /[\\/:\x00-\x1f]/.test(name) || /^\.+$/.test(name) || seen.has(name.toLowerCase())) throw Error('Invalid file name')
        seen.add(name.toLowerCase())
      }
      if (!window.chipStudio) {
        const zip = zipSync(Object.fromEntries(files.map(f => [f.name, strToU8(f.text)])))
        const url = URL.createObjectURL(new Blob([new Uint8Array(zip)], { type: 'application/zip' }))
        Object.assign(document.createElement('a'), { href: url, download: fileName + '.zip' }).click()
        setTimeout(() => URL.revokeObjectURL(url), 10000)
        return
      }
      const done = await window.chipStudio.exportFiles(files, { message: t('В папке уже есть файлы с такими именами. Заменить их?', 'The folder already has files with these names. Replace them?'), yes: t('Заменить', 'Replace'), no: t('Отмена', 'Cancel') })
      if (done) setNotice(t(`Сохранено файлов: ${done.count}, папка ${done.folder}`, `Saved ${done.count} files to ${done.folder}`))
    } catch { setNotice(t('Не удалось сохранить файлы. Проверьте имена файлов и доступ к папке.', 'The files could not be saved. Check the file names and that the folder is writable.')) }
  }
  const errors = studio.compiled.diagnostics.filter(d => d.severity === 'error').length, blocked = position + 1 > studio.reach
  const hint: Record<StepId, string> = {
    start: t('Выберите схему или опишите свою.', 'Pick a design or describe your own.'),
    code: errors ? t(`Исправьте ошибки (${errors}), чтобы идти дальше. Красным отмечены и код, и место на схеме.`, `Fix the errors (${errors}) to continue. Red marks both the code and the place in the schematic.`) : t('Код собирается. Справа видно, какую схему он описывает.', 'The code builds. The circuit it describes is on the right.'),
    schematic: t('Разберитесь, из чего состоит схема. Потом запустим такты.', 'See what the circuit is made of. Next we run the clock.'),
    simulate: t('Меняйте входы, делайте такты и следите, как бегут значения.', 'Change inputs, step the clock and watch the values move.'),
    verify: t('Тесты показывают, делает ли схема то, что задумано.', 'Tests show whether the circuit does what you intended.'),
    chip: t('Сколько места займёт схема и как быстро сможет работать.', 'How much space the circuit takes and how fast it can run.'),
  }
  if (!guide.welcomed) return <LangContext.Provider value={lang}>
    <div className="intro-shell">
      <header className="top"><b className="brand">Chip Studio</b><span className="spring" />
        <ThemeToggle theme={theme} onChange={setTheme} />
        <button onClick={() => setLang(lang === 'ru' ? 'en' : 'ru')}>{lang === 'ru' ? 'EN' : 'RU'}</button>
      </header>
      <Welcome guide={guide} startCpu={()=>{go('start');guide.welcome(false);startCpu(true)}} />
    </div>
  </LangContext.Provider>
  return <LangContext.Provider value={lang}><WhereContext.Provider value={studio.where}><div style={ide ? ws.style : undefined} className={`app ${showTutor ? '' : 'no-tutor'} ${ide ? 'ide' : ''} ${step === 'start' ? 'home' : ''}`}>
    <header className="top">
      <b className="brand">Chip Studio</b>
      {step !== 'start' && <input className="title" value={studio.title} onChange={e => studio.setTitle(e.target.value)} aria-label={t('Название проекта', 'Project name')} placeholder={t('Без названия', 'Untitled')} />}
      <span className="spring" />
      {studio.temporary && <span role="alert" className="bad">{t('Нет автосохранения · сохраните .chip','Autosave unavailable · save .chip')}</span>}
      {notice && <span className="notice" role="status">{notice}</span>}
      <button onClick={() => void open()}>{t('Открыть', 'Open')}</button>
      {step !== 'start' && <><button onClick={saveProject}>{t('Сохранить проект', 'Save project')}</button><div className="help" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setExporting(false) }} onKeyDown={e => { if (e.key === 'Escape') setExporting(false) }}>
        <button aria-expanded={exporting} onClick={() => setExporting(v => !v)}>{t('Экспорт', 'Export')}</button>
        {exporting && <div className="help-menu export-menu">
          <button onClick={() => { setExporting(false); void exportVerilog() }}><b>{t('Только Verilog', 'Verilog only')}</b><span>{t('Файлы проекта как есть', 'The project files as they are')}</span></button>
          <button disabled={!studio.compiled.ok} onClick={() => { setExporting(false); void exportTools() }}><b>Vivado, Quartus, Icarus</b><span>{studio.compiled.ok ? t('Плюс тестбенч из ваших тестов и скрипты запуска', 'Plus a testbench from your tests and start scripts') : t('Сначала исправьте ошибки в коде', 'Fix the errors in the code first')}</span></button>
        </div>}
      </div></>}
      <div className="help" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setHelp(false) }} onKeyDown={e => { if (e.key === 'Escape') setHelp(false) }}>
        <button aria-expanded={help} onClick={() => setHelp(v => !v)}>{t('Помощь', 'Help')}</button>
        {help && <div className="help-menu">
          <button onClick={() => { setHelp(false); guide.openLessons() }}>{t('Уроки Verilog', 'Verilog lessons')}</button>
          <button onClick={() => { setHelp(false); ws.enable(false); guide.replay(step) }}>{t('Что на этом экране', 'What is on this screen')}</button>
          <button onClick={() => { setHelp(false); guide.setHints(!guide.hints) }}>{guide.hints ? t('Выключить подсказки', 'Turn hints off') : t('Включить подсказки', 'Turn hints on')}</button>
        </div>}
      </div>
      <ThemeToggle theme={theme} onChange={setTheme} />
      <button onClick={() => setLang(lang === 'ru' ? 'en' : 'ru')} aria-label={t('Switch to English', 'Переключить на русский')}>{lang === 'ru' ? 'EN' : 'RU'}</button>
      {!showTutor && <button className="primary" onClick={() => changeTutor(true)}>{t('Наставник', 'Tutor')}</button>}
    </header>
    <nav className="stepper" aria-label={t('Шаги', 'Steps')}><ol>{stepOrder.map((id, i) => <li key={id} className={`${i < position ? 'done' : ''} ${i === position ? 'current' : ''} ${id === 'code' && errors && studio.source.trim() ? 'failing' : ''}`}><button data-step={id} disabled={i > studio.reach} aria-current={i === position ? 'step' : undefined} onClick={() => go(id)}><i>{i + 1}</i><span>{steps[id][lang]}</span></button></li>)}</ol>{step !== 'start' && <div className="mode-tabs"><ProjectFlow studio={studio} exportTools={exportTools} save={save} /><button data-testid="learn-mode" aria-pressed={!ide} onClick={() => ws.enable(false)}>{t('Простой вид', 'Simple view')}</button><button data-testid="ide-mode" aria-pressed={ide} onClick={() => ws.enable(true)}>IDE</button></div>}</nav>
    <main ref={main} className={`work step-${step}`}>
      {step === 'start' && <CourseContext.Provider value={course}><StartStep quickCpu={quickCpu} onQuickClose={()=>startCpu(false)} studio={studio} tutor={tutor} guide={guide} setIde={ws.enable} save={save} onOpenFile={() => void open()} /></CourseContext.Provider>}
      {step === 'code' && <CodeStep key={studio.projectSession} studio={studio} tutor={tutor} onAddFiles={() => void addFiles()} hints={!ide && guide.hints} divider={ide ? <EditorHandle ws={ws} /> : null} />}
      {step === 'schematic' && <SchematicStep studio={studio} tutor={tutor} />}
      {step === 'simulate' && <SimulateStep studio={studio} tutor={tutor} onVcd={text => void save(`${fileName}.vcd`, text)} />}
      {step === 'verify' && <VerifyStep studio={studio} tutor={tutor} />}
      {step === 'chip' && <ChipStep studio={studio} tutor={tutor} onExport={text => void save(`${fileName} report.md`, text)} />}
    </main>
    {showTutor && <TutorPanel key={studio.projectSession} studio={studio} tutor={tutor} onClose={() => changeTutor(false)} />}
    {ide ? <WorkspacePanels studio={studio} ws={ws} save={saveProject} add={() => void addFiles()} /> : <footer className="bottom">
      <button disabled={position === 0} onClick={() => go(stepOrder[position - 1])}>{position > 0 ? t(`Назад: ${steps[stepOrder[position - 1]].ru}`, `Back: ${steps[stepOrder[position - 1]].en}`) : t('Назад', 'Back')}</button>
      <p className={step === 'code' && errors ? 'bad' : ''}>{hint[step]}</p>
      {position < stepOrder.length - 1 && <button className="primary" data-testid="next" disabled={blocked || studio.pending} onClick={() => go(stepOrder[position + 1])}>{t(`Дальше: ${steps[stepOrder[position + 1]].ru}`, `Next: ${steps[stepOrder[position + 1]].en}`)}</button>}
    </footer>}
    {guide.lessonsOpen && <Lessons guide={guide} onFinish={() => { guide.closeLessons(); go('start') }} create={(title, source, tests) => {
      guide.closeLessons()
      ws.enable(true)
      studio.open({ title, source, tests })
    }} />}
    {!ide && guide.welcomed && guide.hints && !guide.lessonsOpen && !guide.seen.includes(step) && <Tour key={step} step={step} guide={guide} />}
  </div></WhereContext.Provider></LangContext.Provider>
}
