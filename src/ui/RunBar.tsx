import { useEffect, useRef, useState } from 'react'
import type { ClockCycleState } from '../types/netlist'
import { isHalted } from './CommandBar'
import { useLang } from './lang'
import type { Studio } from './useStudio'

const pauses = { slow: 2600, normal: 1200, fast: 260 }

/** Runs the design under the 3D chip. With tests, Play replays the longest one; without them it simply steps the clock. */
export default function RunBar({ studio, scenario }: { studio: Studio; scenario: ClockCycleState[] }) {
  const { t } = useLang(), { frames, cursor, frame, stepClock } = studio, [playing, setPlaying] = useState(false), [speed, setSpeed] = useState<keyof typeof pauses>('normal'), [scripted, setScripted] = useState(false)
  const last = cursor === frames.length - 1, stopped = last && (scripted || (!!frame && isHalted(studio.compiled.netlist!, frame.state)))
  const resume = useRef(frame)
  useEffect(() => {
    if (!playing) return
    if (stopped || (studio.breakpoint && resume.current !== frame)) { setPlaying(false); return }
    const timer = setTimeout(stepClock, pauses[speed])
    return () => clearTimeout(timer)
  }, [playing, stopped, speed, stepClock, frame, studio.breakpoint])
  const play = () => {
    if (playing) { setPlaying(false); return }
    if (frames.length === 1 && scenario.length > 1) { studio.loadTrace(scenario); setScripted(true) } else if (stopped) studio.goTo(0)
    resume.current = frame
    setPlaying(true)
  }
  const step = () => { setPlaying(false); if (frames.length === 1 && scenario.length > 1) { studio.loadTrace(scenario, 1); setScripted(true) } else { if (last) setScripted(false); stepClock() } }
  return <div className="transport run-bar">
    <button onClick={() => { setPlaying(false); setScripted(false); studio.resetSimulation() }}>{t('Сначала', 'Restart')}</button>
    <button disabled={cursor === 0} onClick={() => { setPlaying(false); studio.goTo(cursor - 1) }}>{t('Назад', 'Back')}</button>
    <button data-testid="chip-step" onClick={step}>{t('Такт', 'Step')}</button>
    <button className="primary" data-testid="chip-play" onClick={play}>{playing ? t('Пауза', 'Pause') : t('Пуск', 'Play')}</button>
    <select aria-label={t('Скорость показа', 'Playback speed')} value={speed} onChange={e => setSpeed(e.target.value as keyof typeof pauses)}><option value="slow">{t('медленно', 'slow')}</option><option value="normal">{t('обычно', 'normal')}</option><option value="fast">{t('быстро', 'fast')}</option></select>
    <span className="quiet">{t(`Такт ${frame?.state.cycle ?? 0}`, `Cycle ${frame?.state.cycle ?? 0}`)}</span>
    {studio.breakpoint && <button onClick={() => { setPlaying(false); studio.toggleBreakpoint() }}>{t('Снять точки', 'Clear stops')} ({studio.breakpoints.size})</button>}
  </div>
}
