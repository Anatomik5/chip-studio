import { useEffect, useRef, useState } from 'react'
import type { HdlReport, LogicCell, Placement } from '../types/desktop'
import { useLang } from './lang'
import './implementation.css'

function Neighborhood({ nodes, start, title }: { nodes: LogicCell[]; start: number; title: string }) {
  const { t } = useLang()
  const [id, select] = useState(start)
  const [query, search] = useState('')
  const current = nodes[id]
  const label = (n: LogicCell) => n.type.replace(/^\$_?|_$/g, '').toUpperCase()
  if (!current) return null
  const matches = nodes.map((n, i) => ({ n, i })).filter(({ n }) => (n.type + ' ' + n.name).toLowerCase().includes(query.toLowerCase()))
  const move = (i: number) => { select(i); search('') }
  return <section>
    <h3>{title} · {nodes.filter(n => n.type !== 'IN' && n.type !== 'OUT').length}</h3>
    <input type="search" value={query} placeholder={t('Имя или тип ячейки', 'Cell name or type')} onChange={e => search(e.target.value)} />
    <select aria-label={title} value={id} onChange={e => move(Number(e.target.value))}>
      <option value={id}>{label(current)} · {current.name}</option>
      {matches.filter(m => m.i !== id).slice(0, 300).map(({ n, i }) => <option key={i} value={i}>{label(n)} · {n.name}</option>)}
    </select>
    <div className="impl-network">
      {(['inputs', 'outputs'] as const).map((side, col) => <div key={side} style={{ gridColumn: col ? 3 : 1 }}>
        <small>{col ? t('Приёмники', 'Loads') : t('Источники', 'Drivers')} · {current[side].length}</small>
        {current[side].map(i => <button key={i} title={nodes[i].name} onClick={() => move(i)}>
          {label(nodes[i])}<small>{nodes[i].name}</small>
        </button>)}
      </div>)}
      <b>{label(current)}<small>#{id}</small></b>
    </div>
    <code>{current.name}</code>
  </section>
}

function Compare({ graphs }: { graphs: NonNullable<HdlReport['graphs']> }) {
  const { t } = useLang()
  const outputs = graphs.rtl.filter(n => n.type === 'OUT')
  const [port, setPort] = useState(outputs[0]?.name)
  return <>
    <p>{t('Выберите выход и нажимайте на источники слева, чтобы проследить сигнал до входов. Стрелки объединяют связи между парами ячеек.', 'Choose an output and follow drivers on the left back to the inputs. Arrows group connections between cell pairs.')}</p>
    <div className="impl-tabs">{outputs.map(o => <button key={o.name} aria-pressed={port === o.name} onClick={() => setPort(o.name)}>{o.name}</button>)}</div>
    <div className="impl-columns">{(['rtl', 'gates'] as const).map(key => <Neighborhood key={key + port} nodes={graphs[key]}
      start={Math.max(0, graphs[key].findIndex(n => n.type === 'OUT' && n.name === port))}
      title={key === 'rtl' ? t('RTL · операции', 'RTL · operations') : t('После синтеза · ячейки', 'Synthesized · cells')} />)}</div>
  </>
}

function Floorplan({ data }: { data: Placement }) {
  const { t } = useLang()
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState('')
  const path = data.paths[index]
  const active = new Set(path?.steps.map(s => s.cell))
  const tiles = new Map<string, Placement['sites']>()
  for (const site of data.sites) {
    const key = site.x + ',' + site.y
    if (!tiles.has(key)) tiles.set(key, [])
    tiles.get(key)!.push(site)
  }
  const tile = selected || [...tiles].find(([, sites]) => sites.some(s => active.has(s.name)))?.[0] || tiles.keys().next().value
  return <>
    <p>{data.constrained ? t('Выводы по PCF. ', 'PCF pin assignments. ') : t('Выводы назначены автоматически. ', 'Automatic pin assignment. ')}
      {t('Частота рассчитана после трассировки. Оранжевым отмечены ячейки выбранного пути.', 'Frequency is estimated after routing. Orange marks cells on the selected path.')}</p>
    <div className="impl-columns">
      <section>
        <h3>iCE40 HX8K · CT256</h3>
        <svg viewBox="0 0 340 340" className="impl-die" aria-label="FPGA">
          <defs><pattern id="fpga-grid" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="8" height="8" x="1" y="1" rx="1" fill="#213c3c" /></pattern></defs>
          <rect width="340" height="340" fill="url(#fpga-grid)" />
          {[...tiles].map(([key, sites]) => <rect key={key} x={sites[0].x * 10 + 1} y={(33 - sites[0].y) * 10 + 1} width="8" height="8" rx="1"
            fill={sites.some(s => active.has(s.name)) ? '#ffad53' : sites.some(s => s.type === 'SB_IO') ? '#82aaff' : '#42d8a1'}
            stroke={tile === key ? 'white' : 'none'} strokeWidth="2" onClick={() => setSelected(key)}><title>{sites.map(s => s.bel + ' ' + s.name).join('\n')}</title></rect>)}
        </svg>
        <select aria-label={t('Координаты', 'Coordinates')} value={tile} onChange={e => setSelected(e.target.value)}>
          {[...tiles].map(([key, sites]) => <option value={key} key={key}>X{sites[0].x} Y{sites[0].y} · {sites.length}</option>)}
        </select>
        {tile && tiles.get(tile)?.map(s => <code key={s.name}>{s.bel} · {s.name}</code>)}
      </section>
      <section>
        <h3>{t('Запас времени', 'Timing margin')}</h3>
        {!data.clocks.length && <p>{t('Нет тактового пути для расчёта частоты.', 'No clocked path for frequency analysis.')}</p>}
        {data.clocks.map(c => <div key={c.name} className="impl-clock">
          <code>{c.name}</code>
          <b style={{ color: c.slack < 0 ? 'var(--bad)' : 'var(--link)' }}>{c.slack < 0 ? t('Не укладывается', 'Timing failed') : t('В пределах цели', 'Meets target')} · {c.slack.toFixed(2)} ns</b>
          <p>Fmax {c.achieved.toFixed(1)} MHz · {t('цель', 'target')} {c.constraint} MHz</p>
        </div>)}
        {Object.entries(data.utilization).filter(([, u]) => u.used).map(([name, u]) => <div className="impl-resource" key={name}>
          <code>{name}</code><progress max={u.available} value={u.used} />{u.used} / {u.available}
        </div>)}
        {path && <>
          <h3>{t('Критический путь', 'Critical path')} · {path.delay.toFixed(2)} ns</h3>
          <select aria-label={t('Путь', 'Path')} value={index} onChange={e => { setIndex(Number(e.target.value)); setSelected('') }}>
            {data.paths.map((p, i) => <option key={i} value={i}>{p.from} → {p.to}</option>)}
          </select>
          <div className="impl-steps">{path.steps.map((s, i) => {
            const site = data.sites.find(n => n.name === s.cell)
            return <button key={i} disabled={!site} onClick={() => site && setSelected(site.x + ',' + site.y)}>
              <span>{s.type} · {s.delay.toFixed(3)} ns</span><code>{s.cell}.{s.port}</code>
            </button>
          })}</div>
        </>}
      </section>
    </div>
  </>
}

export default function Implementation({ report }: { report: HdlReport }) {
  const { t } = useLang()
  const ref = useRef<HTMLDialogElement>(null)
  const [open, show] = useState(false)
  useEffect(() => { if (open) ref.current?.showModal() }, [open])
  const title = report.graphs ? t('Сравнить RTL и синтез', 'Compare RTL and synthesis') : t('Размещение и задержки', 'Placement and timing')
  return <>
    <button className="primary" data-testid="implementation" onClick={() => show(true)}>{title}</button>
    {open && <dialog ref={ref} className="implementation" aria-label={title} onClose={() => show(false)}>
      <header><h2>{title}</h2><button onClick={() => ref.current?.close()}>{t('Закрыть', 'Close')} ×</button></header>
      {report.graphs && <Compare graphs={report.graphs} />}
      {report.placement && <Floorplan data={report.placement} />}
    </dialog>}
  </>
}
