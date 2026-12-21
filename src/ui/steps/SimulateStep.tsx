import { useEffect, useMemo, useRef, useState } from 'react'
import CpuDebugger from '../CpuDebugger'
import { projects } from '../../library'
import { analyze } from '../../engine/analysis'
import { describeChanges, executedLines, readSignal } from '../../engine/simulator'
import { parseNumber, parseTests, runTest } from '../../engine/testbench'
import { buildView } from '../../engine/view'
import { formatSignal, maskFor, type NamedSignal } from '../../types/netlist'
import type { LineMarks } from '../CodeEditor'
import SourceEditor from '../SourceEditor'
import Chip3D from '../chip3d/Chip3D'
import CommandBar, { isHalted, isProcessor } from '../CommandBar'
import { plural, useLang } from '../lang'
import Schematic, { type Mark } from '../Schematic'
import type { Frame } from '../useStudio'
import { planWave } from '../wave'
import Waveforms from '../Waveforms'
import SignalWatch from '../SignalWatch'
import type { StepProps } from './EditSteps'

type Speed = 'slow' | 'normal' | 'instant' | 'manual'
const durations: Record<Speed, number> = { slow: 1500, normal: 650, instant: 0, manual: 900 }

function InputControl({ signal, value, onChange }: { signal: NamedSignal; value: bigint; onChange(value: bigint): void }) {
  const { t } = useLang(), [text, setText] = useState<string>(), parsed = text === undefined ? undefined : parseNumber(text.trim())
  const bad = text !== undefined && (parsed === undefined || parsed > maskFor(signal.width))
  if (signal.width === 1) return <button className={`switch ${value ? 'on' : ''}`} role="switch" aria-checked={value === 1n} onClick={() => onChange(value ^ 1n)}><span>{signal.name}</span><b>{String(value)}</b></button>
  const commit = () => { if (parsed !== undefined && !bad && parsed !== value) onChange(parsed); setText(undefined) }
  return <label className={`number ${bad ? 'bad' : ''}`}><span>{signal.name}<i>{t(`${signal.width} бит`, `${signal.width} bits`)}</i></span>
    <input value={text ?? String(value)} title={t('Можно 12, 0x0C или 0b1100', 'Try 12, 0x0C or 0b1100')} onFocus={e => e.target.select()} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setText(undefined) }} />
    <button aria-label={t(`Увеличить ${signal.name}`, `Increase ${signal.name}`)} onClick={() => onChange((value + 1n) & maskFor(signal.width))}>+</button></label>
}

export default function SimulateStep({ studio, tutor, onVcd }: StepProps & { onVcd(text: string): void }) {
  const { t, lang } = useLang(), { compiled, plan, frame, previous, frames, cursor, stepClock } = studio, netlist = compiled.netlist!
  const [expanded, setExpanded] = useState(false)
  const [speed, setSpeed] = useState<Speed>('normal'), [playing, setPlaying] = useState(false), [tab, setTab] = useState<'waves' | 'code' | 'cpu'>('waves'), [picture, setPicture] = useState<'schematic' | 'chip'>(studio.guided && !studio.focus ? 'chip' : 'schematic'), solid = picture === 'chip'
  const resume = useRef<Frame>()
  const cpu = !!frame && isProcessor(netlist)
  const control = compiled.top === 'control_cpu' && netlist.signals.phase && netlist.signals.pc
  const stopped = !!frame && (studio.fixed || isHalted(netlist, frame.state) || (control &&
    (!!readSignal(netlist,frame.state,'halted') || !!readSignal(netlist,frame.state,'fault')) && !readSignal(netlist,frame.state,'reset'))) && cursor === frames.length - 1
  const [animation, setAnimation] = useState<{ frame?: Frame; phase: number }>({ phase: Infinity })

  const view = useMemo(() => buildView(netlist, plan!, studio.path), [netlist, plan, studio.path])
  const before = previous?.state, after = frame?.state, wave = useMemo(() => planWave(view, before, after), [view, before, after])
  // A new frame always starts at wave 0; deriving it here avoids flashing the final values first.
  const phase = solid || speed === 'instant' ? Infinity : animation.frame === frame ? animation.phase : 0, settled = phase >= wave.count, duration = durations[speed]
  const finish = () => setAnimation({ frame, phase: Infinity })
  useEffect(() => {
    if (settled || speed === 'manual') return
    const timer = setTimeout(() => setAnimation({ frame, phase: phase + 1 }), duration)
    return () => clearTimeout(timer)
  }, [settled, speed, duration, phase, frame])
  useEffect(() => {
    if (stopped || (studio.breakpoint && resume.current !== frame)) { setPlaying(false); return }
    if (!playing || !settled) return
    const timer = setTimeout(stepClock, solid && speed !== 'instant' ? speed === 'slow' ? 2800 : 1400 : speed === 'instant' ? 220 : 450)
    return () => clearTimeout(timer)
  }, [playing, settled, speed, stepClock, frame, stopped, solid, studio.breakpoint])
  const jump = (index: number) => { setPlaying(false); studio.goTo(index); setAnimation({ frame: frames[Math.max(0, Math.min(frames.length - 1, index))], phase: Infinity }) }

  const changes = useMemo(() => before && after ? describeChanges(netlist, before, after) : [], [netlist, before, after])
  const marks = useMemo(() => { const m = new Map<string, Mark>(); for (const id of studio.focus?.nodeIds ?? []) m.set(id, 'error'); return m }, [studio.focus])
  const lines = useMemo(() => { const m: LineMarks = new Map(); if (before && after && frame?.cause === 'clock') for (const line of executedLines(netlist, plan!, before, after)) m.set(line, 'line-ran'); return m }, [netlist, plan, before, after, frame])
  const reveal = useMemo(() => { const first = [...lines.keys()].sort((a, b) => a - b)[0]; return first ? { line: first, nonce: cursor } : undefined }, [lines, cursor])
  const report = useMemo(() => analyze(netlist, 'fpga'), [netlist]), [dial, setDial] = useState<{ owner: unknown; mhz: number }>()
  const frequency = report.maxFrequency && (dial?.owner === report ? dial.mhz : Math.round(report.maxFrequency * 0.6))
  const recent = useMemo(() => frames.slice(Math.max(0, cursor - 40), cursor + 1).map(f => f.state), [frames, cursor])
  const cases = useMemo(() => parseTests(studio.tests, netlist).tests.filter(test => test.steps.length), [studio.tests, netlist])
  if (!frame || !after) return null

  const signals = Object.values(netlist.signals), inputs = signals.filter(s => s.kind === 'input' && s.name !== netlist.clock), state = signals.filter(s => !s.aliasOf && (s.kind === 'register' || s.kind === 'output' || (s.kind === 'memory' && netlist.nodes.find(n => n.id === s.node)!.memory!.writes > 0))), changed = new Set(changes.map(c => c.name))
  const toggle = (name: string) => { setPlaying(false); studio.setInput(name, (readSignal(netlist, after, name) ?? 0n) ^ 1n) }
  const caption = speed === 'instant' || settled ? undefined : phase === 0 ? frame.cause === 'clock' ? t('Фронт такта: регистры запомнили новые значения', 'Clock edge: the registers captured new values') : t('Вход изменился, сигнал пошёл по схеме', 'An input changed and the signal sets off') : t(`Сигналы бегут через логику: волна ${phase + 1} из ${wave.count}`, `Signals run through the logic: wave ${phase + 1} of ${wave.count}`)
  return <div className="simulate">
    <section className="pane side scroll">
      <SignalWatch studio={studio} jump={jump} pause={() => setPlaying(false)} />
      {control && <div className="chapter" data-testid="control-state">
        <b>PC {String(readSignal(netlist,after,'pc'))} · {readSignal(netlist,after,'fault') ? 'ROM ×' : readSignal(netlist,after,'halted') ? 'HALT' :
          [t('Выборка','Fetch'),t('Декодирование','Decode'),t('Исполнение','Execute')][Number(readSignal(netlist,after,'phase'))]}</b>
        <code>N = {String(readSignal(netlist,after,'n'))} · OUT = {String(readSignal(netlist,after,'out'))}</code>
        {netlist.signals.bank ? <small>{t('bank выбирает программу. 0 — цикл, 1 — аккумулятор, 2 — память. После смены включите reset на один такт.', 'bank selects the program. 0 loop, 1 accumulator, 2 memory. Assert reset for one clock after switching.')}</small> : <small>{t('Три такта на команду. Для суммы выберите N от 1 до 5.', 'Three cycles per instruction. Choose N from 1 to 5 to sum.')}</small>}
      </div>}
      {inputs.length > 0 && <><h2>{t('Входы', 'Inputs')}</h2><div className="inputs">{inputs.map(s => <InputControl key={s.name} signal={s} value={readSignal(netlist, after, s.name) ?? 0n} onChange={v => { setPlaying(false); studio.setInput(s.name, v) }} />)}</div></>}
      {cpu && <p className="lesson">{t('«Такт» выполняет одну команду. pc — её адрес, regs — ячейки, где процессор держит числа.', 'Step clock runs one instruction. pc is its address; regs are the cells where the processor keeps numbers.')}</p>}
      {studio.source === projects.find(p => p.id === 'counter')?.source && <p className="lesson">{readSignal(netlist, after, 'reset') ? t('Выключите reset, иначе счётчик сбрасывается.', 'Turn reset off to stop clearing the count.') : readSignal(netlist, after, 'enable') ? t('Теперь каждый такт прибавляет 1.', 'Each clock now adds 1.') : t('Включите enable и нажмите «Такт». Пока enable равен 0, счётчик стоит.', 'Turn on enable and step the clock. At 0, the counter holds its value.')}</p>}
      <h2>{frame.cause === 'clock' ? t(`Такт ${after.cycle}`, `Cycle ${after.cycle}`) : frame.cause === 'input' ? t('Вы изменили вход', 'You changed an input') : t('Начальное состояние', 'Power-up state')}</h2>
      {changes.length ? <ul className="changes">{changes.slice(0, 14).map(c => <li key={c.name}><span>{c.name}</span><b>{formatSignal(c.before, c.width)}</b>→<b className="new">{formatSignal(c.after, c.width)}</b></li>)}</ul>
        : <p className="quiet">{frame.cause === 'start' ? t('Схема только что включилась. Задайте входы и сделайте такт.', 'The circuit has just powered up. Set the inputs and step the clock.') : t('Регистры и выходы не изменились. Попробуйте другие входы.', 'Registers and outputs did not change. Try different inputs.')}</p>}
      <h2>{t('Состояние', 'State')}</h2>
      <ul className="state">{state.map(s => s.kind === 'memory'
        ? <li key={s.name} className="memory"><span>{s.name}</span><div>{after.memories[s.node].slice(0, 32).map((w, i) => <b key={i} title={`${s.name}[${i}]`} className={changed.has(`${s.name}[${i}]`) ? 'new' : ''}>{formatSignal(w, s.width).replace('0x', '')}</b>)}{after.memories[s.node].length > 32 && '…'}</div></li>
        : <li key={s.name}><span>{s.name}</span><b className={changed.has(s.name) ? 'new' : ''}>{formatSignal(readSignal(netlist, after, s.name) ?? 0n, s.width)}</b><i>{String(readSignal(netlist, after, s.name) ?? 0n)}</i></li>)}</ul>
    </section>
    <section className="pane stage">
      <div className="transport">
        <button onClick={() => { setPlaying(false); studio.resetSimulation() }}>{t('Сначала', 'Restart')}</button>
        <button onClick={() => jump(cursor - 1)} disabled={cursor === 0}>{t('Назад', 'Back')}</button>
        <button className="primary" data-testid="step" onClick={() => { setPlaying(false); if (!settled && speed === 'manual') setAnimation({ frame, phase: phase + 1 }); else if (!settled) finish(); else stepClock() }}>{!settled && speed === 'manual' ? t('Следующая волна', 'Next wave') : t('Такт', 'Step clock')}</button>
        <button disabled={stopped} onClick={() => { resume.current = frame; setPlaying(p => !p) }}>{playing ? t('Пауза', 'Pause') : t('Пуск', 'Play')}</button>
        <label>{t('Скорость', 'Speed')} <select value={speed} onChange={e => { setSpeed(e.target.value as Speed); finish() }}><option value="slow">{t('медленно', 'slow')}</option><option value="normal">{t('обычно', 'normal')}</option><option value="instant">{t('сразу результат', 'instant')}</option>{!solid && <option value="manual">{t('по волнам вручную', 'wave by wave')}</option>}</select></label>
        {cases.length > 0 && <label>{t('Сценарий', 'Scenario')} <select value="" onChange={e => { const test = cases[Number(e.target.value)]; if (!test) return; setPlaying(false); studio.loadTrace(runTest(netlist, test).trace) }}><option value="">{t('вручную', 'manual')}</option>{cases.map((c, i) => <option key={i} value={i}>{c.name}</option>)}</select></label>}
        <div className="segmented"><button aria-pressed={picture === 'schematic'} onClick={() => { finish(); setPicture('schematic') }}>{t('Схема', 'Schematic')}</button><button aria-pressed={solid} onClick={() => { if (speed === 'manual') setSpeed('normal'); setPicture('chip') }}>{t('3D-чип', '3D chip')}</button></div>
      </div>
      {cpu && <CommandBar netlist={netlist} state={after} />}
      <div className="stage-canvas">
        {solid ? <Chip3D studio={studio} tutor={tutor} report={report} trace={recent} before={before} after={after} frequency={frequency} onFrequency={mhz => setDial({ owner: report, mhz })} onToggle={toggle} />
          : <Schematic netlist={netlist} plan={plan!} path={studio.path} onPath={studio.setPath} before={before} after={after} phase={phase} duration={duration} marks={marks} selected={studio.selected} onSelect={studio.setSelected} onToggle={toggle} />}
        {caption && picture === 'schematic' && <p className="caption" role="status">{caption}</p>}
      </div>
      <div className={expanded ? 'dock expanded' : solid ? 'dock compact' : 'dock'}>
        <div className="segmented"><button aria-pressed={tab === 'waves'} onClick={() => setTab('waves')}>{t('Диаграмма', 'Waveforms')}</button><button aria-pressed={tab === 'code'} onClick={() => setTab('code')}>{t('Какой код сработал', 'Which code ran')}</button>{cpu && <button data-testid="debug-cpu" aria-pressed={tab === 'cpu'} onClick={() => setTab('cpu')}>{studio.breakpoint ? '● ' : ''}{t('Отладчик CPU', 'CPU debugger')}</button>}<span className="quiet">{lang === 'ru' ? `${frames.length} ${plural(frames.length, 'момент', 'момента', 'моментов')} записано` : `${frames.length} ${frames.length === 1 ? 'moment' : 'moments'} recorded`}</span>
          <button className="resize-wave" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? t('Свернуть','Restore') : t('Развернуть','Expand')}</button>
        </div>
        <div className="wave-host" hidden={tab !== 'waves'}><Waveforms netlist={netlist} frames={frames} cursor={cursor} onCursor={jump} onVcd={onVcd} active={tab === 'waves'} onInspect={s => {
          studio.reveal([s.node], [s.span.line, s.span.line])
          studio.setStep('code')
        }} /></div>
        {tab === 'cpu' && cpu && <CpuDebugger key={studio.projectSession} studio={studio} jump={jump} pause={() => setPlaying(false)} />}
        {tab === 'code' && <SourceEditor source={studio.source} marks={lines} reveal={reveal} label={t('Сработавший код', 'Executed code')} />}
      </div>
    </section>
  </div>
}
