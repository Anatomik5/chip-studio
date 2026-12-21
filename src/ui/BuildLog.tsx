import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { HdlTool } from '../types/desktop'
import type { Studio } from './useStudio'
import { useLang } from './lang'

type Props = { build: Studio['build'] }
const titles = { yosys: 'Yosys', icarus: 'Icarus', fpga: 'FPGA' }

export function Stage({ build }: Props) {
  const { t } = useLang()
  const current = useSyncExternalStore(build.progress.subscribe, build.progress.read)
  const labels = {
    compile: t('Проверка кода', 'Checking source'), icarus: t('Icarus · симуляция', 'Icarus · simulation'),
    yosys: t('Yosys · синтез', 'Yosys · synthesis'), nextpnr: t('nextpnr · трассировка', 'nextpnr · routing'),
    icepack: t('IcePack · упаковка', 'IcePack · packing'),
  }
  const elapsed = () => Math.floor((performance.now() - build.startedAt) / 1000)
  const [seconds, tick] = useState(elapsed)
  useEffect(() => {
    const timer = setInterval(() => tick(elapsed()), 1000)
    return () => clearInterval(timer)
  }, [build.startedAt])
  return <span data-stage={current?.stage}>{current ? labels[current.stage] : t('Остановка', 'Stopping')} · {seconds} s</span>
}

export default function BuildLog({ build }: Props) {
  const { t } = useLang()
  const current = useSyncExternalStore(build.progress.subscribe, build.progress.read)
  const [choice, choose] = useState<HdlTool>()
  const [query, search] = useState('')
  const [follow, setFollow] = useState(true)
  const [notice, setNotice] = useState('')
  const output = useRef<HTMLPreElement>(null)
  const tool = choice ?? build.last
  const live = !!tool && tool === build.busy
  const report = tool && build.reports[tool]
  const log = ((live ? current?.log : report?.log) ?? '').replace(/\u001b\[[0-9;]*m/g, '')
  const needle = query.trim().toLowerCase()
  const lines = needle ? log.split('\n').filter(line => line.toLowerCase().includes(needle)) : []
  const failed = report && (!report.ok || report.placement?.clocks.some(c => c.slack < 0))
  const status = report?.cancelled ? t('Остановлено', 'Cancelled') : failed ? t('✕ Проверка не пройдена', '✕ Check failed') : t('✓ Выполнено', '✓ Completed')
  const duration = ((report?.elapsedMs ?? 0) / 1000).toFixed(2) + ' s'
  useEffect(() => {
    if (follow && output.current) output.current.scrollTop = output.current.scrollHeight
  }, [follow, log, query, report])
  async function save() {
    try {
      const file = await window.chipStudio?.saveFile({ suggestedName: tool + '.log', text: log })
      setNotice(file ? t('Сохранено', 'Saved') : '')
    } catch { setNotice(t('Ошибка записи', 'Save failed')) }
  }
  return <>
    <div className="build-tools">
      <select aria-label={t('Инструмент', 'Tool')} value={tool ?? ''} onChange={e => {
        choose(e.target.value as HdlTool); search(''); setNotice(''); setFollow(true)
      }}>
        {!tool && <option value="">—</option>}
        {(['icarus', 'yosys', 'fpga'] as const).map(id => <option key={id} disabled={!build.reports[id] && build.busy !== id} value={id}>{titles[id]}</option>)}
      </select>
      {live && <Stage build={build} />}
      {report && <span className={failed && !report.cancelled ? 'build-failed' : ''}>{status} · {duration}</span>}
      <span className="spring" />
      {notice && <span role="status">{notice}</span>}
      <input type="search" aria-label={t('Фильтр журнала', 'Log filter')} placeholder={t('Фильтр строк', 'Filter lines')} value={query} onChange={e => search(e.target.value)} />
      {needle && <span>{lines.length}</span>}
      <button aria-pressed={follow} onClick={() => setFollow(v => !v)}>{t('↓ Следить', '↓ Follow')}</button>
      <button disabled={!log} onClick={() => void save()}>↓ .log</button>
    </div>
    <pre ref={output} role="log" aria-live="off" data-live={live}
      onWheel={e => { if (e.deltaY < 0) setFollow(false) }}>
      {needle ? lines.join('\n') || t('Нет совпадений', 'No matches') : log || (live ? '…' : t('Запустите проверку, синтез или трассировку.', 'Run tests, synthesis or routing.'))}
      {!needle && report && '\n' + status + ' · ' + duration}
    </pre>
  </>
}
