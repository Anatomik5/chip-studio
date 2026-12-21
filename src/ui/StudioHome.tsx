import { useState } from 'react'
import { projects, type Project } from '../library'
import { topics } from '../engine/practice'
import { lessons } from '../library/lessons'
import type { RiscDesign } from '../types/netlist'
import type { Guide } from './guide/useGuide'
import type { StepProps } from './steps/EditSteps'
import { useLang } from './lang'
import HeroChip from './chip3d/HeroChip'
import ProjectShelf from './ProjectShelf'
import CpuLab from './CpuLab'
import CpuKit from './CpuKit'
import Architecture from './Architecture'
import InstructionLab from './InstructionLab'
import Practice, { completedTopics,practiceKey } from './guide/Practice'
import CourseTransfer from './guide/CourseTransfer'
import AluChapter from './guide/AluChapter'
import MemoryChapter from './guide/MemoryChapter'
import ControlChapter from './guide/ControlChapter'
import { useCourse } from './guide/courseProgress'
import { chapters } from '../engine/courseProject'
import {bookmarkKey,nextStudy,readBookmark,type Bookmark} from './guide/studyPath'
import {course as practiceUnits} from '../library/practice'
import type { CourseChapter as Chapter } from '../types/netlist'
import CourseWorkspace, { type CoreView } from './guide/CourseWorkspace'
import './studioHome.css'

type Panel = Chapter | 'workspace' | 'practice' | 'isa' | 'transfer' | 'blocks' | 'riscv' | 'instruction'
const modes = ['learn','design','simulate'] as const
export default function StudioHome({ studio, tutor, guide, setIde, save, onOpenFile,quickCpu,onQuickClose }: StepProps & {
  quickCpu:boolean;onQuickClose():void
  guide: Guide; onOpenFile(): void; setIde(value: boolean): void; save(name: string, text: string): Promise<void>
}) {
  const { t, pick } = useLang()
  const [mode, switchMode] = useState<typeof modes[number]>(() => studio.source.trim() ? 'design' : 'learn')
  const [panel, show] = useState<Panel|undefined>(quickCpu?'riscv':undefined)
  const [coreView, setCoreView] = useState<CoreView>({bank:0,cursor:0,block:'rom'})
  const { course, patch, temporary,replace } = useCourse()
  const [done, finish] = useState(completedTopics)
  const [bookmark,remember]=useState(()=>{
    try {return readBookmark(localStorage.getItem(bookmarkKey))} catch {return undefined}
  })
  const [lab,setLab]=useState<RiscDesign>()
  const [prototype,inspect]=useState<RiscDesign>()
  const [practiceStart,startAt]=useState<Bookmark>()
  function mark(b:Bookmark){
    remember(b)
    try {localStorage.setItem(bookmarkKey,JSON.stringify(b))} catch { /* session only */ }
  }
  const [idea, setIdea] = useState('')
  const [translation, transfer] = useState<RiscDesign>()
  const gates = course.alu.gates
  const [returnToCore, back] = useState(false)
  const close = () => { show(returnToCore ? 'workspace' : undefined); back(false) }
  function learn(id: Chapter) {
    if (panel === 'workspace') back(true)
    patch({ last:id })
    show(id)
  }
  const enterIde = () => setIde(true)
  const project = (title: string) => (source: string, tests: string) => {
    enterIde()
    studio.open({title, source, tests})
  }
  const card = (p: Project) => <button key={p.id} className="project" onClick={() => studio.openProject(p)}><b>{pick(p.title)}</b><span>{pick(p.summary)}</span></button>
  const names = [t('Первый процессор','First CPU'),t('Своя ALU','Build an ALU'),t('Память','Memory'),t('Управление','Control')]
  const modeNames = [t('Изучать','Learn'), t('Проектировать','Design'), t('Симулировать','Simulate')]
  const {chapter:resume,topic,variant,phase}=nextStudy(course,done,bookmark)
  function practice(){
    const position=topic?{topic,variant}:bookmark
    startAt(position)
    if(position)mark(position)
    show('practice')
  }
  const studyNames=practiceUnits(t)
  const active = !!studio.source.trim()
  const ready = studio.compiled.ok && !studio.pending
  const demo = () => {
    const cpu = projects.find(p => p.id === 'cpu')!
    setIde(false)
    studio.open({ ...cpu, title: pick(cpu.title) }, 'simulate')
  }
  const title = studio.title || studio.compiled.top || t('Без названия','Untitled')
  return <div className="start studio-home">
    <nav className="home-modes" aria-label={t('Режим работы','Studio mode')}>
      {modes.map((id,i) => <button key={id} data-testid={'home-'+id} aria-pressed={mode===id} onClick={() => switchMode(id)}>{modeNames[i]}</button>)}
    </nav>
    {active && <div className="current-design">
      <div><small>{t('Текущий проект','Current project')}</small><strong>{title}</strong></div>
      <span>{ready ? t('Такт ','Cycle ') + (studio.frame?.state.cycle ?? 0) : studio.pending ? t('Сборка','Building') : t('Ошибка сборки','Build error')}</span>
      <button data-testid="resume-code" onClick={() => studio.setStep('code')}>{t('Код','Code')}</button>
      <button data-testid="resume-sim" className="primary" disabled={!ready} onClick={() => studio.setStep('simulate')}>{t('Симуляция','Simulate')} →</button>
    </div>}
    {temporary && <p role="alert">{t('Учебный проект не удалось сохранить на устройстве.', 'Could not save your course project on this device.')}</p>}
    {course.last && <div className="current-design">
      <div><small>{t('Учебный процессор','Course processor')}</small><strong>{course.name}</strong></div>
      <span>8 bit · 4 REG · 8 RAM</span>
      <button data-testid="course-workspace" onClick={() => show('workspace')}>{t('Открыть ядро','Open core')} →</button>
    </div>}
    {panel === 'workspace' && <CourseWorkspace view={coreView} setView={setCoreView} close={close} learn={learn} open={(source,tests,simulate,bank) => {
      setIde(!simulate)
      studio.open({title:course.name,source,tests},simulate ? 'simulate' : 'code',course.control.input,bank)
    }}/>}
    <section className="paths">
      <div className="tiny-intro">
        <div>
        {mode === 'learn' ? <>
          <small>{t('Курс','Course')} {course.done.length}/4 · {t('Практикум','Practice')} {done.length}/{topics.length}</small>
          {resume ? <>
          <h1>{names[chapters.indexOf(resume)]}</h1>
          <p>{[
            t('Соедините четыре блока и запустите три команды.','Connect four blocks and run three instructions.'),
            t('Соберите сумматор и проверьте флаги.','Build an adder and check its flags.'),
            t('Сохраните результат ALU в памяти и прочитайте его.','Store an ALU result in memory and read it back.'),
            t('Напишите цикл и проследите за каждым тактом.','Write a loop and follow every clock edge.'),
          ][chapters.indexOf(resume)]}</p>
          <button data-testid="continue-course" onClick={() => learn(resume)}>{course.last ? t('Продолжить курс','Continue course') : t('Начать курс','Start course')} →</button>
          </> : topic ? <>
            <h1>{studyNames[topic][0]}</h1>
            <p>{studyNames[topic][2]}</p>
            <button data-testid="continue-course" onClick={practice}>{t('Продолжить практикум','Continue practice')} →</button>
          </> : <>
            <h1>{t('Свой набор команд','Your instruction set')}</h1>
            <p>{t('Создайте свою команду и проверьте её в трёх режимах исполнения.','Create an instruction and test three execution modes.')}</p>
            <button data-testid="continue-course" onClick={()=>show('instruction')}>{t('Создать команду','Create instruction')} →</button>
          </>}
        </> : mode === 'design' ? <>
          <small>{t('Новый проект','New project')}</small><h1>{t('Своя архитектура','Custom architecture')}</h1>
          <p>{t('Выберите регистры и команды. Проверьте программу и откройте ядро в редакторе.', 'Choose registers and instructions. Test a program and open the core in the editor.')}</p>
          <div className="row">
            <button data-testid="design-map" onClick={() => {setCoreView({bank:3,block:'rom',cursor:0}); show('workspace')}}>{t('Карта процессора','CPU map')} →</button>
            <button data-testid="design-isa" onClick={() => show('isa')}>{t('Конструктор ядра','Core designer')} →</button>
          </div>
        </> : <>
          <small>TINY8 · 8 BIT</small><h1>{t('Процессор в действии','A CPU in action')}</h1>
          <p>{t('Демонстрационный проект. Сделайте один такт и найдите изменившийся регистр.', 'Demo project. Step one clock and find the register that changed.')}</p>
          <button data-testid="demo-run" onClick={demo}>{t('Запустить процессор','Explore processor')} →</button>
        </>}
        </div>
        {!panel && !guide.lessonsOpen && <HeroChip/>}
      </div>
      <div className="home-options">
        {mode === 'learn' ? <>
          <h2>{t('Путь к своему ядру','Build your core')}</h2>
          {chapters.map((id,i) => <button key={id} data-testid={['first-core','alu-chapter','memory-chapter','control-chapter'][i]}
            aria-current={resume === id ? 'step' : undefined} onClick={() => learn(id)}>
            <span>{course.done.includes(id) ? '✓' : '0'+(i+1)}</span>{names[i]}<i>→</i></button>)}
          <button data-testid="practice" aria-current={phase==='practice'?'step':undefined} onClick={practice}>
            <span>{done.length===topics.length?'✓':'05'}</span>{t('Практикум','Practice')} · {done.length}/{topics.length}<i>→</i></button>
          <button data-testid="study-design" aria-current={phase==='design'?'step':undefined} onClick={()=>show('instruction')}>
            <span>06</span>{t('Своя архитектура','Custom architecture')}<i>→</i></button>
        </> : mode === 'design' ? <>
          <h2>{t('Другие способы начать','More ways to start')}</h2>
          <button data-testid="instruction-lab" onClick={()=>show('instruction')}>{t('Создать команду пошагово','Create an instruction step by step')}<i>→</i></button>
          <button data-testid="build-kit" onClick={() => show('blocks')}>{t('Собрать из блоков','Build with blocks')}<i>→</i></button>
          <button data-testid="create-cpu" onClick={() => show('riscv')}>{t('Настроить RISC-V','Configure RISC-V')}<i>→</i></button>
          <button onClick={onOpenFile}>{t('Открыть файл','Open a file')}<i>→</i></button>
        </> : <>
          <h2>{t('Проверить проект','Check a project')}</h2>
          {active && ready && <>
            <button onClick={() => studio.setStep('schematic')}>{t('Рассмотреть схему','Explore schematic')}<i>→</i></button>
            <button onClick={() => studio.setStep('verify')}>{t('Проверить тесты','Verify tests')}<i>→</i></button>
          </>}
          <button onClick={onOpenFile}>{t('Открыть свой проект','Open your project')}<i>→</i></button>
          <button onClick={() => show('riscv')}>{t('Запустить программу RISC-V','Run a RISC-V program')}<i>→</i></button>
        </>}
      </div>
    </section>
    {mode === 'learn' && <section className="row study-links">
      <button onClick={guide.intro}>{t('Первая схема','First circuit')}</button>
      <button data-testid="study" onClick={() => guide.openLessons()}>Verilog · {guide.lessons.length}/{lessons.length}</button>
    </section>}
    {mode==='learn'&&<CourseTransfer names={names} save={save} current={{course,practice:done,bookmark}}
      restore={data=>{
        replace(data.course);finish(data.practice);remember(data.bookmark)
        setCoreView({bank:0,cursor:0,block:'rom'})
        try{
          localStorage.setItem(practiceKey,JSON.stringify(data.practice))
          localStorage.setItem(bookmarkKey,JSON.stringify(data.bookmark??null))
          return true
        }catch{return false}
      }}/>}
    <ProjectShelf studio={studio}/>
    {studio.recent.length > 0 && <details className="start-extra">
      <summary data-testid="recent">{t('Недавние проекты','Recent projects')} · {studio.recent.length}</summary>
      <section className="home-options">{studio.recent.map((p,i) => <button key={i} data-testid={'recent-'+i} onClick={() => studio.open(p)}>
        <span>{i+1}</span>{p.title || 'Verilog'}<i>{p.source.split('\n').length} {t('стр.','lines')} →</i></button>)}</section>
    </details>}
    {panel === 'practice' && <Practice initial={practiceStart} bookmark={mark} explore={design=>setLab(design)}
      done={done} finish={finish} close={close} lessons={() => { close(); guide.openLessons() }} design={() => { switchMode('design'); show('isa') }} />}
    {panel==='practice' && lab && <Architecture initial={lab} exercise studio={studio} save={save} close={()=>setLab(undefined)} enterIde={enterIde}/>}
    {panel==='instruction'&&<InstructionLab close={close} open={inspect}/>}
    {panel==='instruction'&&prototype&&<Architecture initial={prototype} exercise studio={studio} save={save} close={()=>inspect(undefined)} enterIde={enterIde}/>}
    {(panel === 'isa' || panel === 'transfer') && <Architecture initial={panel === 'transfer' ? translation : undefined} studio={studio} save={save} close={() => panel === 'transfer' ? show('kit') : close()} enterIde={enterIde} />}
    {panel === 'control' && <ControlChapter gates={gates} close={close} open={project('Control-4')} workspace={() => { back(false); setCoreView({bank:0,block:'rom',cursor:0}); show('workspace') }} simulate={(source,tests,n) => {
      setIde(false)
      studio.open({title:'Control-4',source,tests},'simulate',n)
    }}/>}
    {panel === 'memory' && <MemoryChapter gates={gates} close={close} next={() => learn('control')} open={project('Memory-4')}/>}
    {panel === 'alu' && <AluChapter close={close} next={() => learn('memory')} open={project('ALU-4')}/>}
    {panel === 'kit' && <CpuKit studio={studio} close={close} enterIde={enterIde} nextChapter={() => learn('alu')} transfer={value => { transfer(value); show('transfer') }}/>}
    {panel === 'riscv' && <CpuLab preview={quickCpu} studio={studio} close={()=>{onQuickClose();close()}} enterIde={()=>{onQuickClose();enterIde()}}/>}
    {panel === 'blocks' && <CpuKit studio={studio} close={close} enterIde={enterIde}/>}
    <details className="start-extra">
      <summary data-testid="examples">{t('Готовые примеры и задачи', 'Examples and challenges')}</summary>
      <section><h2>{t('Примеры', 'Examples')}</h2><div className="projects">{projects.filter(p => !p.challenge).map(card)}</div></section>
      <section><h2>{t('Найдите ошибку', 'Find the bug')}</h2><div className="projects">{projects.filter(p => p.challenge).map(card)}</div></section>
    </details>
    {mode === 'design' && <details className="start-extra">
      <summary>{t('Инструменты разработчика', 'Developer tools')}</summary>
      <section className="row">
      <button onClick={onOpenFile}>{t('Открыть проект или файлы', 'Open project or files')}</button>
      <button data-testid="design-rtl" onClick={() => { setIde(true); studio.openProject(projects.find(p => p.id === 'riscv')!) }}>{t('Исходники RISC-V', 'RISC-V sources')}</button>
      <button onClick={() => { setIde(true); studio.open({ title: t('Новый модуль', 'New module'), source: 'module my_design(input a, input b, output y);\n  assign y = a & b;\nendmodule\n', tests: 'test AND\na=1 b=1\nexpect y=1\na=1 b=0\nexpect y=0\n' }) }}>{t('Новый модуль Verilog', 'New Verilog module')}</button>
    </section>
    <section className="start-idea">
      <h1>{t('Что соберём?', 'What shall we build?')}</h1>
      <p>{t('Опишите схему обычными словами. Наставник напишет код, а компилятор его проверит.', 'Describe a circuit in plain words. The tutor writes the code and the compiler checks it.')}</p>
      <form onSubmit={e => { e.preventDefault(); if (idea.trim()) { void tutor.ask(t('Создай схему: ', 'Create a circuit: ') + idea.trim(), true); setIdea('') } }}>
        <textarea value={idea} onChange={e => setIdea(e.target.value)} rows={3} aria-label={t('Описание схемы', 'Circuit description')} placeholder={t('Например: таймер, который считает от 9 до 0 и включает выход done', 'For example: a timer that counts from 9 to 0 and turns on the output done')} />
        <button className="primary" disabled={!idea.trim() || !!tutor.draft}>{tutor.draft ? t('Наставник работает…', 'The tutor is working…') : t('Создать с ИИ', 'Create with AI')}</button>
      </form>
    </section>
    </details>}
  </div>
}
