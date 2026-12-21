import {readPreference,writePreference} from './preferences'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { isData, isHeader, modulesIn } from '../engine/files'
import type { Studio } from './useStudio'
import { useLang } from './lang'
import './workspace.css'
import BuildLog from './BuildLog'

function preference(key: string, initial: number) {
  const raw = readPreference('workspace-' + key)
  return raw && Number.isFinite(+raw) ? +raw : initial
}

export function useWorkspace() {
  const [enabled, enable] = useState(() => preference('mode', 0) === 1)
  const [tree, toggleTree] = useState(() => preference('tree', 1) === 1)
  const [consoleOpen, toggleConsole] = useState(() => preference('console', 0) === 1)
  const [width, resizeTree] = useState(() => preference('width', 210))
  const [height, resizeConsole] = useState(() => preference('height', 186))
  const [split, resizeSplit] = useState(() => preference('split', 48))
  const [log, showLog] = useState(false)
  const [assistant, toggleAssistant] = useState(false)
  useEffect(() => {
    for (const [k, v] of Object.entries({ mode: enabled, tree, console: consoleOpen, width, height, split }))
      writePreference('workspace-' + k, String(Number(v)))
  }, [enabled, tree, consoleOpen, width, height, split])
  const style = {
    '--explorer': tree ? 'clamp(152px, ' + width + 'px, 23vw)' : '0px',
    '--output': consoleOpen ? 'clamp(118px, ' + height + 'px, 38vh)' : '0px',
    '--editor': split + '%',
  } as CSSProperties
  return { enabled, enable, tree, toggleTree, consoleOpen, toggleConsole, width, resizeTree, height, resizeConsole,
    split, resizeSplit, style, log, showLog, assistant, toggleAssistant }
}

type Workspace = ReturnType<typeof useWorkspace>
type Props = { studio: Studio; ws: Workspace; save(): void; add(): void }

function Handle({ label, vertical = true, value, min, max, change, percent }: {
  label: string; vertical?: boolean; value: number; min: number; max: number; change(n: number): void; percent?: boolean
}) {
  const start = useRef({ pos: 0, size: 0, scale: 1 })
  const clamp = (n: number) => Math.round(Math.max(min, Math.min(max, n)))
  return <div className="ide-handle" role="separator" aria-label={label} tabIndex={0}
    aria-orientation={vertical ? 'vertical' : 'horizontal'} aria-valuemin={min} aria-valuemax={max} aria-valuenow={clamp(value)}
    onPointerDown={e => {
      e.currentTarget.setPointerCapture(e.pointerId)
      const parent = e.currentTarget.parentElement!
      start.current = { pos: vertical ? e.clientX : -e.clientY, size: percent ? value : vertical ? parent.offsetWidth : parent.offsetHeight,
        scale: percent ? 100 / parent.offsetWidth : 1 }
    }}
    onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      const { pos, size, scale } = start.current
      change(clamp(size + ((vertical ? e.clientX : -e.clientY) - pos) * scale))
    }}
    onKeyDown={e => {
      const keys = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowDown', 'ArrowUp']
      if (!keys.includes(e.key)) return
      e.preventDefault()
      change(clamp(value + (keys[0] === e.key ? -1 : 1) * (percent ? 2 : 16)))
    }} />
}

export function EditorHandle({ ws }: { ws: Workspace }) {
  const { t } = useLang()
  return <Handle label={t('Ширина редактора', 'Editor width')} value={ws.split} min={34} max={68} percent change={ws.resizeSplit} />
}

export default function WorkspacePanels({ studio, ws, save, add }: Props) {
  const { t, pick } = useLang()
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const { compiled, build, files } = studio
  const file = files.find(f => f.name === studio.activeFile) ?? files[0]
  const list = files.map(f => ({ ...f, label: f.name || (modulesIn(f.text)[0] ?? 'main') + '.v' }))
    .filter(f => f.label.toLowerCase().includes(query.trim().toLowerCase()))
  const open = (name: string) => {
    studio.setFocus(undefined)
    studio.setActiveFile(name)
    studio.setStep('code')
  }
  const canRun = !!window.chipStudio?.runHdl && compiled.ok && !studio.pending && !build.busy
  const synth = () => {
    ws.toggleConsole(true)
    ws.showLog(canRun || !!build.busy)
    if (canRun) void build.run('yosys')
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open], [aria-modal=true]')) return
      switch (e.code) {
        case 'KeyS': save(); break
        case 'KeyB': ws.toggleTree(v => !v); break
        case 'Backquote': ws.toggleConsole(v => !v); break
        case 'KeyP': ws.toggleTree(true); requestAnimationFrame(() => search.current?.select()); break
        case 'Enter': if (!window.chipStudio) return; synth(); break
        default: return
      }
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  useEffect(() => {
    if (build.busy) { ws.showLog(true); ws.toggleConsole(true) }
  }, [build.busy])
  return <>
    {ws.tree && <aside className="ide-tree">
      <Handle label={t('Ширина проекта', 'Project width')} value={ws.width} min={152} max={360} change={ws.resizeTree} />
      <div>
        <h3>{t('Проект', 'Project')}<button onClick={add} title={t('Добавить файлы', 'Add files')}>＋</button></h3>
        <input ref={search} type="search" value={query} placeholder={t('Поиск · Ctrl P', 'Find · Ctrl P')} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && list[0]) open(list[0].name) }} />
        <details open><summary>{t('Исходники', 'Sources')} · {list.length}</summary>
          {list.map(f => <button key={f.from} disabled={studio.pending} title={f.label} onClick={() => open(f.name)}
            aria-pressed={studio.step === 'code' && f.name === file.name}>
            <i>{f.off ? '–' : isData(f.name) ? '#' : isHeader(f.name) ? 'H' : 'V'}</i>{f.label}
          </button>)}
        </details>
        <details open><summary>{t('Модули', 'Modules')} · {compiled.modules.length}</summary>
          {compiled.modules.map((name, i) => <button key={i} title={name} disabled={studio.pending} onClick={() => {
            const line = compiled.moduleLines[i]
            studio.setStep('code')
            studio.reveal([], [line, line])
          }}><i>{name === compiled.top ? '◆' : '◇'}</i>{name}</button>)}
        </details>
      </div>
    </aside>}
    {ws.consoleOpen && <section className="ide-output">
      <Handle vertical={false} label={t('Высота панели', 'Panel height')} value={ws.height} min={118} max={500} change={ws.resizeConsole} />
      <div><button aria-pressed={!ws.log} onClick={() => ws.showLog(false)}>{t('Диагностика', 'Diagnostics')} · {compiled.diagnostics.length}</button>
        <button aria-pressed={ws.log} onClick={() => ws.showLog(true)}>{t('Сборка', 'Build')}</button>
        <span className="spring" />
        {build.busy && <button onClick={build.cancel}>{t('Остановить', 'Stop')}</button>}
        <button onClick={() => ws.toggleConsole(false)} aria-label={t('Скрыть панель', 'Hide panel')}>×</button>
      </div>
      {ws.log ? <BuildLog key={build.startedAt} build={build} />
        : <div className="ide-diagnostics">{compiled.diagnostics.length === 0 && t('Нет замечаний', 'No diagnostics')}
          {compiled.diagnostics.map((d, i) => <button key={i} data-kind={d.severity} onClick={() => {
            studio.setStep('code'); studio.revealDiagnostic(d)
          }}>{studio.where(d.span.line)} · {pick(d.message)}</button>)}</div>}
    </section>}
    <footer className="ide-status">
      <button title="Ctrl+B" aria-pressed={ws.tree} onClick={() => ws.toggleTree(v => !v)}>{t('Проект', 'Project')}</button>
      <button title="Ctrl+`" aria-pressed={ws.consoleOpen} onClick={() => ws.toggleConsole(v => !v)}>{t('Консоль', 'Console')}</button>
      <span>{studio.pending ? '…' : compiled.ok ? '✓ ' + compiled.top : t('Ошибка сборки', 'Build error')}</span>
      <span className="spring" />
      {window.chipStudio && <button disabled={!canRun} onClick={synth} data-testid="ide-synth">{build.busy ? build.busy + ' …' : t('▶ Синтез · Ctrl Enter', '▶ Synthesize · Ctrl Enter')}</button>}
    </footer>
  </>
}
