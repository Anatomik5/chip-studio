import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { StepId } from '../agent/tutor'
import { compile } from '../engine/compile'
import { atBreakpoint } from '../engine/cpuDebug'
import { useBuild } from './useBuild'
import { readRecent, recentKey, switchDrafts } from './recentProjects'
import { lineLabel, splitFiles, unix } from '../engine/files'
import { schedule } from '../engine/schedule'
import { CircuitSimulator } from '../engine/simulator'
import { measureCoverage, parseTests, randomRun, runTest, type Coverage, type TestProblem, type TestResult } from '../engine/testbench'
import type { Project } from '../library'
import type { ClockCycleState, Diagnostic, Lang } from '../types/netlist'

export const stepOrder: StepId[] = ['start', 'code', 'schematic', 'simulate', 'verify', 'chip']
export interface Frame { state: ClockCycleState; cause: 'start' | 'clock' | 'input' }
/** Something the user should look at: blocks in the schematic and lines in the code. */
export interface Focus { nodeIds: string[]; lines?: [number, number]; nonce: number }
export interface Fault { line: number; before: string; after: string; nodeIds: string[] }
export interface Verification { results: TestResult[]; problems: TestProblem[]; coverage: Coverage; random: boolean }
export interface ProjectFile { title: string; source: string; tests: string; pcf?: string; target?: string }
interface Saved extends ProjectFile { step: StepId; projectId?: string }
interface History { owner?: CircuitSimulator; frames: Frame[]; cursor: number; fixed?: boolean }

const STORAGE = 'chip-studio-project', MAX_FRAMES = 2000

function load(): Saved | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as Saved | null
    return saved && typeof saved.source === 'string' && typeof saved.tests === 'string' && stepOrder.includes(saved.step) ? saved : undefined
  } catch { return undefined }
}
const framesOf = (trace: ClockCycleState[]): Frame[] => trace.map((state, i) => ({ state, cause: i === 0 ? 'start' : state.cycle !== trace[i - 1].cycle ? 'clock' : 'input' }))

/** All project state. Components read it and call its actions; the engine does every computation. */
export function useStudio(lang: Lang) {
  const [saved] = useState(load)
  const [recent, setRecent] = useState(() => {
    try { return readRecent(localStorage.getItem(recentKey)) } catch { return [] }
  })
  const [temporary, setTemporary] = useState(false)
  const [pcf, setPcf] = useState(typeof saved?.pcf === 'string' ? saved.pcf : '')
  const [target, setTarget] = useState(typeof saved?.target === 'string' ? saved.target : '50')
  const [title, setTitle] = useState(saved?.title ?? ''), [source, setSourceState] = useState(saved?.source ?? ''), [tests, setTests] = useState(saved?.tests ?? ''), [projectId, setProjectId] = useState(saved?.projectId)
  const [step, setStep] = useState<StepId>(saved?.source ? saved.step : 'start'), [settled, setSettled] = useState(source)
  const [path, setPath] = useState(''), [selected, setSelected] = useState<string>(), [focus, setFocus] = useState<Focus>()

  const build = useBuild(source, tests, target, pcf)
  const [activeFile, setActiveFile] = useState('')
  const [projectSession, nextSession] = useState(0)
  // Compiling takes milliseconds, but waiting for a pause in typing keeps half-written lines from flashing errors.
  useEffect(() => {
    if (source === settled) return
    const timer = setTimeout(() => setSettled(source), 250)
    return () => clearTimeout(timer)
  }, [source, settled])
  const compiled = useMemo(() => compile(settled, undefined, true), [settled, projectSession]), { netlist } = compiled
  const plan = useMemo(() => netlist && schedule(netlist), [netlist])
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify({ title, source, tests, step, projectId, pcf, target } satisfies Saved))
      localStorage.setItem(recentKey, JSON.stringify(recent))
      setTemporary(false)
    } catch { setTemporary(true) }
  }, [title, source, tests, step, projectId, pcf, target, recent])
  useEffect(() => { if (path && !netlist?.instances.some(i => i.path === path)) setPath('') }, [netlist, path])
  useEffect(() => setSelected(undefined), [netlist, path])

  const files = useMemo(() => splitFiles(settled), [settled])
  const where = useCallback((line: number) => lineLabel(files, line), [files])

  // ---------- simulation history ----------
  const sim = useMemo(() => compiled.ok ? new CircuitSimulator(compiled.netlist!) : undefined, [compiled])
  const [history, setHistory] = useState<History>({ frames: [], cursor: 0 })
  const fresh = useMemo<History>(() => ({ owner: sim, frames: sim ? [{ state: sim.state(), cause: 'start' }] : [], cursor: 0 }), [sim])
  const live = history.owner === sim && history.frames.length ? history : fresh
  const [points, setPoints] = useState<{ owner?: CircuitSimulator; addresses: Set<number> }>()
  const breakpoints = points && points.owner === sim ? points.addresses : new Set<number>()
  const toggleBreakpoint = (address?: number) => {
    const addresses = new Set(breakpoints)
    if (address === undefined) addresses.clear()
    else if (!addresses.delete(address)) addresses.add(address)
    setPoints({ owner: sim, addresses })
  }
  const breakpoint = !!sim && atBreakpoint(sim.netlist, live.frames[live.cursor].state, breakpoints)
  const current = useRef(live)
  current.current = live
  const commit = useCallback((frames: Frame[], cursor: number, fixed = false) => {
    // Test traces already exist in memory. Keep the start and failure frame reachable.
    const trimmed = fixed ? frames : frames.slice(-MAX_FRAMES)
    const next = { owner: sim, frames: trimmed, cursor: Math.max(0, cursor - (frames.length - trimmed.length)), fixed }
    current.current = next
    setHistory(next)
  }, [sim])
  const extend = useCallback((cause: 'clock' | 'input', change: (sim: CircuitSimulator) => void) => {
    if (!sim) return
    const { frames, cursor } = current.current
    sim.restore(frames[cursor].state)
    change(sim)
    commit([...frames.slice(0, cursor + 1), { state: sim.state(), cause }], cursor + 1)
  }, [sim, commit])
  const stepClock = useCallback(() => {
    const { frames, cursor } = current.current
    if (cursor < frames.length - 1) commit(frames, cursor + 1, current.current.fixed)
    else extend('clock', s => s.step())
  }, [commit, extend])
  const setInput = useCallback((name: string, value: bigint) => extend('input', s => s.setInput(name, value)), [extend])
  const goTo = useCallback((cursor: number) => {
    const { frames } = current.current
    commit(frames, Math.max(0, Math.min(frames.length - 1, cursor)), current.current.fixed)
  }, [commit])
  const resetSimulation = useCallback(() => {
    if (!sim) return
    sim.reset()
    commit([{ state: sim.state(), cause: 'start' }], 0)
  }, [sim, commit])
  const loadTrace = useCallback((trace: ClockCycleState[], cursor = 0) => {
    if (trace.length) commit(framesOf(trace), Math.max(0, Math.min(cursor, trace.length - 1)), true)
  }, [commit])
  const appendClocks = useCallback((states: ClockCycleState[]) => {
    const frames = current.current.frames
    commit([...frames, ...states.map(state => ({ state, cause: 'clock' as const }))], frames.length + states.length - 1)
  }, [commit])

  // ---------- tests ----------
  const needsTests = step === 'verify' || step === 'chip' || step === 'simulate'
  const verification = useMemo<Verification | undefined>(() => {
    if (!needsTests || !compiled.ok) return undefined
    const { tests: cases, problems } = parseTests(tests, compiled.netlist), results = cases.map(t => runTest(compiled.netlist!, t)), random = !results.some(r => r.trace.length > 1)
    return { results, problems, random, coverage: measureCoverage(compiled.netlist!, random ? [randomRun(compiled.netlist!)] : results.map(r => r.trace)) }
  }, [needsTests, compiled, tests])

  /** Result of the fault finder; it belongs to one exact version of the code. */
  const [foundFault, setFoundFault] = useState<{ owner: unknown; fault: Fault }>()
  const fault = foundFault?.owner === compiled ? foundFault.fault : undefined
  const setFault = useCallback((value: Fault) => setFoundFault({ owner: compiled, fault: value }), [compiled])

  // ---------- project actions ----------
  const setSource = useCallback((text: string) => { setSourceState(unix(text)); setFocus(undefined) }, [])
  const [guided, setGuided] = useState(false)
  const [startupInput, setStartupInput] = useState<{n:number; bank?:number}>()
  useEffect(() => {
    if (startupInput === undefined || !sim) return
    if (compiled.top === 'control_cpu' && compiled.netlist?.signals.n?.kind === 'input') {
      setInput('n', BigInt(startupInput.n))
      if (startupInput.bank !== undefined && compiled.netlist.signals.bank?.kind === 'input') setInput('bank',BigInt(startupInput.bank))
    }
    setStartupInput(undefined)
  }, [sim, compiled, startupInput, setInput])
  const open = useCallback((project: ProjectFile & { id?: string }, next: StepId = 'code', input?: number, bank?: number) => {
    setStartupInput(input === undefined ? undefined : {n:input,bank})
    setRecent(previous => switchDrafts(previous, {title, source, tests, pcf, target, id: projectId}, project))
    setPoints(undefined)
    setSelected(undefined)
    setGuided(next === 'simulate' && input === undefined)
    setHistory({ frames: [], cursor: 0 })
    setTitle(project.title)
    setActiveFile('')
    nextSession(n => n + 1)
    setSourceState(unix(project.source))
    setSettled(unix(project.source))
    setTests(project.tests)
    setPcf(project.pcf ?? '')
    setTarget(project.target ?? '50')
    setProjectId(project.id)
    setPath('')
    setFocus(undefined)
    setStep(next)
  }, [title, source, tests, pcf, target, projectId])
  const openProject = useCallback((project: Project) => open({ title: project.title[lang], source: project.source, tests: project.tests, id: project.id }), [open, lang])
  const applyChange = useCallback((nextSource: string, nextTests?: string) => {
    setSourceState(unix(nextSource))
    setSettled(unix(nextSource))
    if (nextTests !== undefined) setTests(nextTests)
    setFocus(undefined)
  }, [])
  const reveal = useCallback((nodeIds: string[], lines?: [number, number]) => {
    setFocus({ nodeIds, lines, nonce: Date.now() })
    const node = netlist?.nodes.find(n => nodeIds.includes(n.id))
    if (node) setPath(node.path)
  }, [netlist])
  const revealDiagnostic = useCallback((d: Diagnostic) => reveal(d.nodeIds, [d.span.line, Math.min(d.span.endLine, d.span.line + 8)]), [reveal])

  return {
    recent, temporary, fixed: !!live.fixed, appendClocks, build, activeFile, setActiveFile, projectSession, breakpoints, toggleBreakpoint, breakpoint,
    title, setTitle, source, setSource, tests, setTests, step, setStep, projectId, compiled, pending: source !== settled, plan, pcf, setPcf, target, setTarget,
    path, setPath, selected, setSelected, focus, setFocus, reveal, revealDiagnostic,
    frames: live.frames, cursor: live.cursor, frame: live.frames[live.cursor] as Frame | undefined, previous: live.frames[live.cursor - 1] as Frame | undefined,
    files, where, guided, fault, setFault, stepClock, setInput, goTo, resetSimulation, loadTrace, verification, open, openProject, applyChange,
    /** Index of the last step that can be entered: code errors block everything after the editor. */
    reach: compiled.ok ? stepOrder.length - 1 : source.trim() ? 1 : 0,
  }
}
export type Studio = ReturnType<typeof useStudio>
