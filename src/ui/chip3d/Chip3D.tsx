import { useEffect, useMemo, useRef, useState } from 'react'
import { describeElement } from '../../agent/explain'
import type { ChipReport } from '../../engine/analysis'
import { blockHeat, chipModel, type ChipLink, type ChipModel } from '../../engine/chip'
import { buildView } from '../../engine/view'
import type { ClockCycleState } from '../../types/netlist'
import Floorplan from '../Floorplan'
import { useLang } from '../lang'
import { useRepair } from '../useRepair'
import type { Studio } from '../useStudio'
import type { Tutor } from '../useTutor'
import { planWave } from '../wave'
import type { ChipLook, ChipScene } from './scene'

type SceneModule = typeof import('./scene')
let loading: Promise<SceneModule> | undefined
/** three.js is large, so it is loaded the first time a 3D view opens. */
const loadScene = () => loading ??= Promise.all([import('./scene'), document.fonts.load('600 40px "IBM Plex Mono"')]).then(([module]) => module)

interface Issue { key: string; severity: 'error' | 'warning'; title: string; text: string; nodeIds: string[]; line?: number; show?: () => void }
interface Props {
  studio: Studio; tutor: Tutor; report: ChipReport
  /** Recent snapshots; block heat is measured from them. */
  trace: ClockCycleState[]
  /** The current cycle, when the simulation drives the picture. */
  before?: ClockCycleState; after?: ClockCycleState
  frequency?: number; onFrequency?(mhz: number): void
  onToggle?(input: string): void
}
let introduced = ''

export default function Chip3D({ studio, tutor, report, trace, before, after, frequency, onFrequency, onToggle }: Props) {
  const { t, pick } = useLang(), host = useRef<HTMLDivElement>(null), scene = useRef<ChipScene | undefined>(undefined), [ready, setReady] = useState(0), [failed, setFailed] = useState(false)
  const netlist = studio.compiled.netlist!, plan = studio.plan!, { path } = studio
  const [mode, setMode] = useState<'activity' | 'heat'>('activity'), [lid, setLid] = useState(true), [apart, setApart] = useState(false), [selected, setSelected] = useState<string>(), [hovered, setHovered] = useState<string>()
  const { searching, repair } = useRepair(studio, tutor)
  const model = useMemo<ChipModel>(() => chipModel(netlist, plan, report, path), [netlist, plan, report, path])
  const speed = frequency && report.maxFrequency ? frequency / report.maxFrequency : 1
  const heat = useMemo(() => { const raw = blockHeat(netlist, report, model.blocks, trace, after ? 0.85 : 1); return new Map([...raw].map(([id, v]) => [id, v * speed])) }, [netlist, report, model, trace, after, speed])

  // ---------- problems ----------
  const issues = useMemo<Issue[]>(() => {
    const list: Issue[] = studio.compiled.diagnostics.filter(d => d.severity !== 'info').map((d, i) => ({ key: `d${i}`, severity: d.severity as 'error' | 'warning', title: t(`Ошибка в коде, строка ${studio.where(d.span.line)}`, `Code problem, line ${studio.where(d.span.line)}`), text: pick(d.message), nodeIds: d.nodeIds, line: d.span.line }))
    if (studio.fault) list.push({ key: 'fault', severity: 'error', title: t(`Неисправность, строка ${studio.where(studio.fault.line)}`, `Fault, line ${studio.where(studio.fault.line)}`), text: `${studio.fault.before} → ${studio.fault.after}`, nodeIds: studio.fault.nodeIds, line: studio.fault.line })
    for (const result of studio.verification?.results ?? []) {
      const check = result.checks.find(c => !c.pass), signal = check && netlist.signals[check.name.replace(/\[\d+\]$/, '')]
      if (check && signal) list.push({ key: `t${result.line}`, severity: 'warning', title: t(`Неверное значение: ${check.name}`, `Wrong value: ${check.name}`), text: t(`Такт ${check.cycle}: получилось ${check.actual}, нужно ${check.expected} (тест «${result.name}»)`, `Cycle ${check.cycle}: got ${check.actual}, expected ${check.expected} (test "${result.name}")`), nodeIds: [signal.node, ...(signal.kind === 'output' ? [`out:${signal.name}`] : [])], show: studio.step === 'simulate' ? () => studio.loadTrace(result.trace, check.frame) : undefined })
    }
    if (speed > 1) list.push({ key: 'timing', severity: 'error', title: t('Не успевает за тактом', 'Too slow for this clock'), text: t(`Сигналу нужно ${report.delay.toFixed(1)} нс, а такт длится ${(1000 / frequency!).toFixed(1)} нс. Снизьте частоту.`, `The signal needs ${report.delay.toFixed(1)} ns but a cycle lasts ${(1000 / frequency!).toFixed(1)} ns. Lower the clock.`), nodeIds: report.critical.map(c => c.nodeId) })
    const hot = model.blocks.filter(b => (heat.get(b.id) ?? 0) > 1).sort((a, b) => heat.get(b.id)! - heat.get(a.id)!)
    if (hot.length) list.push({ key: 'heat', severity: 'warning', title: t('Перегрев', 'Overheating'), text: `${hot.slice(0, 4).map(b => `${b.label} ${Math.round(heat.get(b.id)! * 100)}%`).join(', ')}${hot.length > 4 ? '…' : ''}. ${t('Снизьте частоту.', 'Lower the clock.')}`, nodeIds: hot.flatMap(b => b.nodeIds) })
    return list
    // `t` and `pick` change only with the language, which remounts the text through `studio` updates anyway.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studio.compiled, studio.fault, studio.verification, studio.step, netlist, model, heat, speed, report, t('ru', 'en')])
  const placeOf = (nodeIds: string[]) => [...model.blocks.filter(b => b.nodeIds.some(id => nodeIds.includes(id))).map(b => b.id), ...model.pins.filter(p => nodeIds.includes(p.id)).map(p => p.id)]
  const marks = useMemo(() => { const result: ChipLook['marks'] = new Map(); for (const issue of issues) for (const id of placeOf(issue.nodeIds)) if (result.get(id) !== 'error') result.set(id, issue.severity); return result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issues, model])

  // ---------- scene ----------
  const choose = useRef<{ select(id: string | undefined): void; open(id: string): void }>({ select: () => undefined, open: () => undefined })
  choose.current = {
    select: id => { const pin = model.pins.find(p => p.id === id); if (pin && onToggle && !path && pin.side === 'input' && pin.width === 1) onToggle(pin.name); setSelected(id) },
    open: id => { if (model.blocks.find(b => b.id === id)?.kind === 'module') studio.setPath(id) },
  }
  const title = netlist.name
  useEffect(() => {
    let alive = true
    void loadScene().then(({ ChipScene }) => {
      if (!alive || !host.current) return
      try { scene.current = new ChipScene(host.current, { onSelect: id => choose.current.select(id), onOpen: id => choose.current.open(id), onHover: setHovered }, { title }) } catch { setFailed(true); return }
      // The lid lifts off once per design; coming back to the view shows the open chip at once.
      scene.current.setLid(true, introduced === title)
      introduced = title
      setReady(n => n + 1)
    }, () => { if (alive) setFailed(true) })
    return () => { alive = false; scene.current?.dispose(); scene.current = undefined }
  }, [title])
  useEffect(() => { scene.current?.setModel(model); setSelected(undefined); setHovered(undefined) }, [model, ready])
  const changed = useRef<ClockCycleState | undefined>(undefined)
  useEffect(() => {
    const view = buildView(netlist, plan, path), wave = planWave(view, before, after), pulses = new Map<ChipLink, number>(), active = new Set<string>(), high = new Set<string>()
    for (const link of model.links) { const ranks = link.keys.flatMap(k => wave.ranks.get(k) ?? []); if (ranks.length) { pulses.set(link, Math.min(...ranks)); active.add(link.from) } }
    if (after) for (const pin of model.pins) if (after.signals[pin.key]) high.add(pin.id)
    scene.current?.setLook({ mode, heat, marks, pulses, active, high, selected }, changed.current !== after)
    changed.current = after
  }, [ready, model, netlist, plan, path, before, after, mode, heat, marks, selected])
  useEffect(() => scene.current?.setLid(lid), [lid, ready])
  useEffect(() => { scene.current?.setSpread(apart); if (ready) scene.current?.home() }, [apart]) // eslint-disable-line react-hooks/exhaustive-deps
  // Lets the app test click real blocks inside the canvas.
  useEffect(() => { if (host.current) Object.assign(host.current, { chipPosition: (id: string) => scene.current?.screenPosition(id) }) }, [ready])

  const reveal = (issue: Issue) => {
    issue.show?.()
    const here = placeOf(issue.nodeIds)[0]
    if (here) { setSelected(here); setLid(true); scene.current?.focus(here); return }
    const node = netlist.nodes.find(n => issue.nodeIds.includes(n.id))
    if (node) studio.setPath(node.path)
  }
  const shown = selected ?? hovered, block = model.blocks.find(b => b.id === shown), pin = model.pins.find(p => p.id === shown), info = block ? describeElement(netlist, block.kind === 'module' ? block.path : block.id) : undefined
  const total = model.blocks.reduce((s, b) => s + b.gates, 0) || 1, warm = block ? Math.round((heat.get(block.id) ?? 0) * 100) : 0, own = issues.filter(i => shown && placeOf(i.nodeIds).includes(shown)), crumbs = path ? path.split('.') : []
  const failing = studio.verification?.results.some(r => !r.pass)
  if (failed) return <Floorplan netlist={netlist} blocks={model.blocks} path={path} onPath={studio.setPath} marked={new Set(issues.flatMap(i => i.nodeIds))} />
  return <div className="chip3d" data-mode={mode} data-ready={ready > 0} data-marks={[...marks].map(([id, m]) => `${id}=${m}`).join(' ')}>
    <div className="chip3d-canvas" ref={host} />
    {!ready && <p className="canvas-note">{t('Собираю модель…', 'Building the model…')}</p>}
    <nav className="crumbs"><button disabled={!path} onClick={() => studio.setPath('')}>{netlist.name}</button>{crumbs.map((name, i) => <button key={i} disabled={i === crumbs.length - 1} onClick={() => studio.setPath(crumbs.slice(0, i + 1).join('.'))}>{name}</button>)}</nav>
    <div className="chip3d-tools">
      <div className="segmented"><button aria-pressed={mode === 'activity'} onClick={() => setMode('activity')}>{t('Работа', 'Activity')}</button><button aria-pressed={mode === 'heat'} onClick={() => setMode('heat')}>{t('Нагрев', 'Heat')}</button></div>
      <button aria-pressed={!lid} onClick={() => setLid(v => !v)}>{lid ? t('Закрыть крышку', 'Close the lid') : t('Открыть крышку', 'Open the lid')}</button>
      <button aria-pressed={apart} onClick={() => { setLid(true); setApart(v => !v) }}>{apart ? t('Собрать', 'Assemble') : t('Разобрать', 'Take apart')}</button>
      <button onClick={() => scene.current?.home()}>{t('Весь чип', 'Whole chip')}</button>
    </div>
    {(issues.length > 0 || failing) && <section className="chip3d-issues" aria-label={t('Проблемы', 'Problems')}>
      <h3>{t('Проблемы', 'Problems')}</h3>
      <ul>{issues.slice(0, 5).map(i => <li key={i.key} className={i.severity}><button onClick={() => reveal(i)}><b>{i.title}</b><span>{i.text}</span></button></li>)}</ul>
      {failing && !studio.fault && <button className="primary" disabled={searching} onClick={() => void repair()}>{searching ? t('Ищу…', 'Searching…') : t('Найти виновный блок', 'Find the guilty block')}</button>}
    </section>}
    {(block || pin) && <section className="chip3d-card">
      <h3>{block?.label ?? pin!.name}</h3>
      <p>{info ? pick(info.text) : pin ? pin.side === 'input' ? t('Вход чипа.', 'An input of the chip.') : t('Выход чипа.', 'An output of the chip.') : ''}</p>
      {block && <dl><dt>{t('Площадь', 'Area')}</dt><dd>{Math.round((block.gates / total) * 100)}%</dd><dt>{t('Нагрев', 'Heat')}</dt><dd>{warm}%</dd></dl>}
      {own.map(i => <p key={i.key} className={`own ${i.severity}`}>{i.title}</p>)}
      {selected && block && <div className="row">{block.kind === 'module' && <button onClick={() => studio.setPath(block.path)}>{t('Заглянуть внутрь', 'Look inside')}</button>}{info && <button onClick={() => { studio.setFocus({ nodeIds: [], lines: [info.line, info.endLine], nonce: Date.now() }); studio.setStep('code') }}>{t('Показать код', 'Show the code')}</button>}</div>}
    </section>}
    <div className="chip3d-bottom">
      {frequency && report.maxFrequency && onFrequency && <label className={`clock-dial ${speed > 1 ? 'over' : ''}`}>{t('Частота такта', 'Clock speed')}<input type="range" min={1} max={Math.round(report.maxFrequency * 1.8)} value={Math.round(frequency)} onChange={e => onFrequency(Number(e.target.value))} /><b>{Math.round(frequency)} MHz</b><span>{t(`предел ${Math.round(report.maxFrequency)}`, `limit ${Math.round(report.maxFrequency)}`)}</span></label>}
      {mode === 'heat' ? <p className="heat-key"><span>0%</span><i /><span>125%</span> {t('Сравнение блоков, не градусы: настоящий чип такого размера почти не греется.', 'A comparison between blocks, not degrees: a real chip this small barely warms up.')}</p>
        : <p className="heat-key">{t('Крутите мышью, колесо приближает. Нажмите на блок, чтобы узнать о нём; двойной щелчок открывает модуль.', 'Drag to rotate, scroll to zoom. Click a block to learn about it; double-click opens a module.')}</p>}
    </div>
  </div>
}
