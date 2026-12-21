import { useEffect, useMemo, useRef, useState } from 'react'
import type { HdlProgress, HdlReport, HdlTool } from '../types/desktop'

type Reports = Partial<Record<HdlTool, HdlReport>>

// Only visible log readers need to re-render when a worker writes output.
function progressStore() {
  let value: HdlProgress | undefined
  const listeners = new Set<() => void>()
  return {
    read: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    publish(next?: HdlProgress) { value = next; listeners.forEach(fn => fn()) },
  }
}

/** Navigation does not invalidate a run. Edits invalidate its snapshot immediately. */
export function useBuild(source: string, tests: string, target: string, pcf: string) {
  const revision = useMemo(() => ({}), [source, tests])
  const hardware = useMemo(() => ({}), [target, pcf])
  const [results, setResults] = useState<{ revision: object; hardware: object; reports: Reports }>({ revision, hardware, reports: {} })
  const reports: Reports = results.revision !== revision ? {} : results.hardware !== hardware ? { ...results.reports, fpga: undefined } : results.reports
  const [busy, setBusy] = useState<HdlTool>()
  const [last, setLast] = useState<HdlTool>()
  const [startedAt, setStartedAt] = useState(0)
  const [progress] = useState(progressStore)
  const active = useRef<{ tool: HdlTool; cancelled: boolean }>()
  function cancel() {
    if (!active.current || active.current.cancelled) return
    active.current.cancelled = true
    progress.publish()
    window.chipStudio?.cancelHdl()
  }
  useEffect(() => cancel, [revision])
  useEffect(() => () => { if (active.current?.tool === 'fpga') cancel() }, [hardware])

  async function run(tool: HdlTool) {
    const api = window.chipStudio
    if (!api || active.current) return
    const request = { tool, cancelled: false }
    active.current = request
    const started = performance.now()
    setStartedAt(started)
    progress.publish({ stage: 'compile', log: '' })
    setBusy(tool)
    setLast(tool)
    const update = (report?: HdlReport) => {
      if (report) report = { ...report, elapsedMs: Math.round(performance.now() - started) }
      setResults({ revision, hardware, reports: { ...reports, [tool]: report } })
    }
    update()
    try {
      const report = await api.runHdl({ tool, source, tests, mhz: tool === 'fpga' ? Number(target) : undefined, pcf: tool === 'fpga' ? pcf : undefined },
        snapshot => { if (active.current === request && !request.cancelled) progress.publish(snapshot) })
      update(request.cancelled ? { ok: false, cancelled: true, log: report.log } : report)
    } catch (error) {
      update({ ok: false, log: String(error) })
    } finally {
      active.current = undefined
      progress.publish()
      setBusy(undefined)
    }
  }
  return { reports, busy, last, run, cancel, progress, startedAt }
}
