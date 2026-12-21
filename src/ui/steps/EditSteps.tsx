import { useMemo, useRef, useState } from 'react'
import { describeElement } from '../../agent/explain'
import type { Diagnostic } from '../../types/netlist'
import { analyze } from '../../engine/analysis'
import Chip3D from '../chip3d/Chip3D'
import type { LineMarks } from '../CodeEditor'
import SourceEditor from '../SourceEditor'
import { useLang } from '../lang'
import Schematic, { type Mark } from '../Schematic'
import type { Studio } from '../useStudio'
import type { Tutor } from '../useTutor'

export interface StepProps { studio: Studio; tutor: Tutor }

// ---------- shared ----------
export function diagnosticMarks(diagnostics: Diagnostic[]): { nodes: Map<string, Mark>; lines: LineMarks } {
  const nodes = new Map<string, Mark>(), lines: LineMarks = new Map()
  for (const d of diagnostics) {
    if (d.severity === 'info') continue
    for (const id of d.nodeIds) if (nodes.get(id) !== 'error') nodes.set(id, d.severity)
    const last = Math.min(d.span.endLine, d.span.line + 8)
    for (let line = d.span.line; line <= last; line++) if (lines.get(line) !== 'line-error') lines.set(line, `line-${d.severity}`)
  }
  return { nodes, lines }
}
export function Problems({ studio, tutor, empty }: StepProps & { empty: string }) {
  const { t, pick } = useLang(), list = studio.compiled.diagnostics
  if (!list.length) return <p className="quiet">{empty}</p>
  const names = { error: t('Ошибка', 'Error'), warning: t('Внимание', 'Warning'), info: t('Заметка', 'Note') }
  return <ul className="problems">{list.map((d, i) => <li key={i} className={d.severity}>
    <button className="problem-main" onClick={() => studio.revealDiagnostic(d)}><b>{names[d.severity]}, {t('строка', 'line')} {studio.where(d.span.line)}</b><span>{pick(d.message)}</span>{d.hint && <span className="hint">{pick(d.hint)}</span>}</button>
    {d.severity !== 'info' && <button className="link" disabled={!!tutor.draft} onClick={() => void tutor.ask(t(`Объясни проблему в строке ${d.span.line} простыми словами: ${d.message.ru}`, `Explain the problem on line ${d.span.line} in plain words: ${d.message.en}`))}>{t('Объяснить', 'Explain')}</button>}
  </li>)}</ul>
}

const noTrace: never[] = []
// ---------- step 2: code ----------
export function CodeStep({ studio, tutor, onAddFiles, hints, divider }: StepProps & { onAddFiles(): void; hints: boolean; divider?: React.ReactNode }) {
  const { t } = useLang(), { compiled, plan, focus } = studio, [solid, setSolid] = useState(false)
  const report = useMemo(() => solid && compiled.netlist ? analyze(compiled.netlist, 'fpga') : undefined, [solid, compiled])
  const marks = useMemo(() => {
    const result = diagnosticMarks(compiled.diagnostics)
    for (const id of focus?.nodeIds ?? []) if (!result.nodes.has(id)) result.nodes.set(id, 'focus')
    if (focus?.lines) for (let l = focus.lines[0]; l <= focus.lines[1]; l++) if (!result.lines.has(l)) result.lines.set(l, 'line-focus')
    return result
  }, [compiled, focus])
  const reveal = useMemo(() => focus?.lines && { line: focus.lines[0], nonce: focus.nonce }, [focus])
  const select = (id: string | undefined) => {
    studio.setSelected(id)
    const info = id && compiled.netlist && describeElement(compiled.netlist, id)
    studio.setFocus(info ? { nodeIds: [], lines: [info.line, info.endLine], nonce: Date.now() } : undefined)
  }
  const errors = compiled.diagnostics.filter(d => d.severity === 'error').length
  return <div className="split">
    <section className="pane code-pane" aria-label={t('Код', 'Code')}>
      <SourceEditor symbols={compiled.symbols} pending={studio.pending} activeFile={studio.activeFile} onFile={studio.setActiveFile} source={studio.source} onChange={studio.setSource} onAddFiles={onAddFiles} diagnostics={studio.pending ? [] : compiled.diagnostics} marks={marks.lines} reveal={reveal} modules={compiled.modules} top={compiled.top} label={t('Код Verilog', 'Verilog code')} hints={hints} />
      <div className={`problem-box ${errors ? 'has-errors' : ''}`}><Problems studio={studio} tutor={tutor} empty={t('Ошибок нет. Можно смотреть схему.', 'No errors. You can look at the schematic.')} /></div>
    </section>
    {divider}
    <section className="pane" aria-label={t('Схема', 'Schematic')}>
      {compiled.netlist && <div className="segmented view-switch"><button aria-pressed={!solid} onClick={() => setSolid(false)}>{t('Схема', 'Schematic')}</button><button aria-pressed={solid} onClick={() => setSolid(true)}>{t('3D-чип', '3D chip')}</button></div>}
      {report && plan ? <Chip3D studio={studio} tutor={tutor} report={report} trace={noTrace} /> : compiled.netlist && plan ? <Schematic netlist={compiled.netlist} plan={plan} path={studio.path} onPath={studio.setPath} marks={marks.nodes} selected={studio.selected} onSelect={select} /> : <p className="canvas-note">{t('Схема появится, когда в коде будет хотя бы один модуль.', 'The schematic appears once the code has at least one module.')}</p>}
    </section>
  </div>
}

// ---------- step 3: schematic ----------
export function SchematicStep({ studio, tutor }: StepProps) {
  const { t, pick } = useLang(), { compiled, plan, selected } = studio, netlist = compiled.netlist!, info = selected ? describeElement(netlist, selected) : undefined
  const asked = useRef<string>(undefined)
  const marks = useMemo(() => {
    const result = diagnosticMarks(compiled.diagnostics).nodes
    for (const id of studio.focus?.nodeIds ?? []) result.set(id, 'focus')
    return result
  }, [compiled, studio.focus])
  const count = { registers: netlist.nodes.filter(n => n.kind === 'register').length, memories: netlist.nodes.filter(n => n.kind === 'memory').length, logic: netlist.nodes.filter(n => n.kind === 'op' || n.kind === 'mux').length }
  return <div className="split wide-right">
    <section className="pane"><Schematic netlist={netlist} plan={plan!} path={studio.path} onPath={studio.setPath} marks={marks} selected={selected} onSelect={studio.setSelected} /></section>
    <section className="pane side scroll">
      {info ? <>
        <h2>{info.title}</h2><p>{pick(info.text)}</p>
        <h3>{t(`В коде: строка ${studio.where(info.line)}`, `In the code: line ${studio.where(info.line)}`)}</h3>
        <pre className="snippet">{studio.source.split('\n').slice(info.line - 1, info.endLine).join('\n')}</pre>
        <div className="row"><button onClick={() => { studio.setFocus({ nodeIds: [], lines: [info.line, info.endLine], nonce: Date.now() }); studio.setStep('code') }}>{t('Открыть в коде', 'Open in the code')}</button>
          <button disabled={!!tutor.draft} onClick={() => { asked.current = selected; void tutor.ask(t(`Зачем здесь нужен блок «${info.title}» (строка ${info.line})?`, `What is the block "${info.title}" (line ${info.line}) for?`)) }}>{t('Спросить наставника', 'Ask the tutor')}</button></div>
      </> : <>
        <h2>{t('Как читать схему', 'How to read the schematic')}</h2>
        <p>{t('Сигналы идут слева направо. Слева входы, справа выходы. Нажмите на любой блок, чтобы узнать, что он делает и какая строка кода его создала.', 'Signals flow from left to right: inputs on the left, outputs on the right. Click any block to see what it does and which line of code created it.')}</p>
        <dl className="key">
          <dt className="key-register">{t('Регистр', 'Register')}</dt><dd>{t(`хранит значение между тактами. Здесь их ${count.registers}.`, `keeps a value between clock cycles. There are ${count.registers} here.`)}</dd>
          <dt className="key-memory">{t('Память', 'Memory')}</dt><dd>{t(`таблица ячеек с адресами. Здесь ${count.memories}.`, `a table of addressed words. There are ${count.memories} here.`)}</dd>
          <dt className="key-logic">{t('Логика', 'Logic')}</dt><dd>{t(`считает и сравнивает сразу, без такта. Здесь ${count.logic}.`, `computes and compares at once, with no clock. There are ${count.logic} here.`)}</dd>
          {netlist.instances.length > 0 && <><dt className="key-module">{t('Модуль', 'Module')}</dt><dd>{t('блок со своей схемой внутри. Откройте двойным щелчком.', 'a block with its own schematic inside. Double-click to open it.')}</dd></>}
        </dl>
        <p className="fine">{t('Толстая линия — шина из нескольких проводов, тонкая — один провод. Тактовый провод не нарисован, чтобы не загромождать схему: он подведён к каждому регистру со значком ▷.', 'A thick line is a bus of several wires, a thin one is a single wire. The clock wire is not drawn, to keep the picture clean: it reaches every register marked ▷.')}</p>
      </>}
    </section>
  </div>
}
