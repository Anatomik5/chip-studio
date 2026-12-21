import { useMemo, useState } from 'react'
import { analyze, technologies, type ChipReport, type TechId } from '../../engine/analysis'
import type { CheckResult, TestResult } from '../../engine/testbench'
import type { Lang } from '../../types/netlist'
import CodeEditor, { type LineMarks } from '../CodeEditor'
import Chip3D from '../chip3d/Chip3D'
import { plural, useLang } from '../lang'
import CommandBar, { isProcessor } from '../CommandBar'
import RunBar from '../RunBar'
import { useRepair } from '../useRepair'
import type { Studio, Verification } from '../useStudio'
import { Problems, type StepProps } from './EditSteps'
import HdlChecks from '../HdlChecks'

// ---------- step 5: verify ----------
export function VerifyStep({ studio, tutor }: StepProps) {
  const { t, pick, lang } = useLang(), { searching, repair } = useRepair(studio, tutor), { verification } = studio, netlist = studio.compiled.netlist!
  const marks = useMemo(() => {
    const lines: LineMarks = new Map()
    for (const result of verification?.results ?? []) for (const check of result.checks) if (lines.get(check.line) !== 'line-error') lines.set(check.line, check.pass ? 'line-pass' : 'line-error')
    for (const problem of verification?.problems ?? []) lines.set(problem.line, 'line-warning')
    return lines
  }, [verification])
  if (!verification) return null
  const { results, problems, coverage, random } = verification, failed = results.filter(r => !r.pass)
  const show = (result: TestResult, check: CheckResult) => {
    const signal = netlist.signals[check.name.replace(/\[\d+\]$/, '')]
    studio.loadTrace(result.trace, check.frame)
    if (signal) studio.reveal([signal.node, ...(signal.kind === 'output' ? [`out:${signal.name}`] : [])])
    studio.setStep('simulate')
  }
  return <div className="split">
    <section className="pane code-pane" aria-label={t('Тесты', 'Tests')}>
      <div className="pane-head"><h2>{t('Тесты', 'Tests')}</h2><code>{t('вход=число · clock 3 · expect выход=число', 'input=number · clock 3 · expect output=number')}</code></div>
      <CodeEditor value={studio.tests} onChange={studio.setTests} marks={marks} label={t('Сценарий тестов', 'Test script')} plain />
    </section>
    <section className="pane scroll verify-results">
      <div className={`banner ${failed.length || problems.length ? 'bad' : results.length ? 'good' : ''}`}>
        <b data-testid="verdict">{!results.length ? t('Тестов пока нет', 'There are no tests yet') : failed.length ? t(`Не проходит: ${failed.length} из ${results.length}`, `Failing: ${failed.length} of ${results.length}`) : lang === 'ru' ? `Все ${results.length} ${plural(results.length, 'тест', 'теста', 'тестов')} проходят` : `All ${results.length} tests pass`}</b>
        {failed.length > 0 && <div className="row"><button className="primary" disabled={searching} onClick={() => void repair()}>{searching ? t('Ищу…', 'Searching…') : t('Найти неисправность', 'Find the fault')}</button></div>}
      </div>
      {problems.length > 0 && <ul className="problems">{problems.map(p => <li key={p.line} className="warning"><div className="problem-main"><b>{t('Тесты, строка', 'Tests, line')} {p.line}</b><span>{pick(p.message)}</span></div></li>)}</ul>}
      <ul className="results">{results.map(r => <li key={r.line} className={r.pass ? 'pass' : 'fail'}><b>{r.name}</b><span>{r.checks.length ? t(`${r.checks.filter(c => c.pass).length} из ${r.checks.length} проверок`, `${r.checks.filter(c => c.pass).length} of ${r.checks.length} checks`) : t('нет ни одной проверки expect', 'no expect checks')}</span>
        {r.checks.filter(c => !c.pass).map((c, i) => <div key={i} className="failure"><span>{t(`Такт ${c.cycle}: `, `Cycle ${c.cycle}: `)}<code>{c.name}</code>{t(` равно ${c.actual}, а ожидалось ${c.expected}`, ` is ${c.actual}, expected ${c.expected}`)}</span><button className="link" onClick={() => show(r, c)}>{t('Показать на схеме', 'Show in the schematic')}</button></div>)}</li>)}</ul>
      {!studio.pending && studio.compiled.ok && <HdlChecks key={JSON.stringify([studio.source, studio.tests])}
        studio={studio} canTest={!problems.length && results.some(r => r.checks.length > 0)} />}
      <h2>{t('Насколько схема проверена', 'How much was exercised')}</h2>
      <div className="meter"><progress value={coverage.toggled} aria-label={t('Покрытие', 'Coverage')} /><b>{Math.round(coverage.toggled * 100)}%</b></div>
      <p className="fine">{random ? t('Тестов с тактами нет, поэтому схема прогнана на 200 случайных тактах. Показана доля битов, которые побывали и в 0, и в 1.', 'No test runs the circuit, so it was exercised with 200 random cycles. The bar shows the share of bits seen at both 0 and 1.') : t('Доля битов, которые во время тестов побывали и в 0, и в 1. Непроверенное место может скрывать ошибку.', 'Share of bits seen at both 0 and 1 during the tests. An untested spot can hide a mistake.')}</p>
      {coverage.stuck.length > 0 && <details><summary>{t(`Ни разу не менялись: ${coverage.stuck.length}`, `Never changed: ${coverage.stuck.length}`)}</summary><ul className="chips">{coverage.stuck.slice(0, 40).map(s => <li key={s.name}><button onClick={() => { studio.reveal([s.nodeId], [s.line, s.line]); studio.setStep('code') }}>{s.name} = {s.value}</button></li>)}</ul></details>}
      {coverage.untaken.length > 0 && <details><summary>{t(`Ветки if/case, куда не заходили: ${coverage.untaken.length}`, `if/case branches never taken: ${coverage.untaken.length}`)}</summary><ul className="chips">{coverage.untaken.slice(0, 40).map((u, i) => <li key={i}><button onClick={() => { studio.reveal([u.nodeId], [u.line, u.line]); studio.setStep('code') }}>{u.label} ({t('строка', 'line')} {studio.where(u.line)})</button></li>)}</ul></details>}
      <h2>{t('Замечания компилятора', 'Compiler notes')}</h2>
      <Problems studio={studio} tutor={tutor} empty={t('Замечаний нет.', 'None.')} />
    </section>
  </div>
}

// ---------- step 6: chip ----------
const number = (value: number, digits = 0) => value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }).replace(/,/g, ' ')
const powerText = (mw: number) => mw >= 1 ? `${number(mw, 1)} mW` : mw >= 0.001 ? `${number(mw * 1000, 1)} µW` : `${number(mw * 1e6, 0)} nW`

/** Markdown summary the user can keep or share. */
function reportText(studio: Studio, report: ChipReport, verification: Verification, frequency: number, lang: Lang): string {
  const t = (ru: string, en: string) => lang === 'ru' ? ru : en, passed = verification.results.filter(r => r.pass).length
  return [`# ${studio.title || studio.compiled.netlist!.name}`, '',
    `- ${t('Технология', 'Technology')}: ${report.tech.name}`, `- ${t('Тесты', 'Tests')}: ${passed} / ${verification.results.length}`, `- ${t('Покрытие переключений', 'Toggle coverage')}: ${Math.round(verification.coverage.toggled * 100)}%`,
    report.tech.fpga ? `- LUT: ${report.luts}, FF: ${report.flipFlops}, DSP: ${report.dsps}` : `- ${t('Вентили', 'Gates')}: ${report.gates} GE, ${t('площадь', 'area')} ${number(report.coreArea!)} µm²`, `- ${t('Память', 'Memory')}: ${report.memoryBits} bit`,
    `- ${t('Самая длинная цепь', 'Longest path')}: ${report.delay.toFixed(2)} ns`, ...(report.maxFrequency ? [`- ${t('Предельная частота', 'Maximum frequency')}: ${number(report.maxFrequency)} MHz`, `- ${t('Мощность переключений', 'Switching power')} @ ${frequency} MHz: ${powerText(report.power(frequency))}`] : []),
    '', `## ${t('Критический путь', 'Critical path')}`, '', ...report.critical.map((s, i) => `${i + 1}. ${s.label}: +${s.delay.toFixed(2)} ns (${t('строка', 'line')} ${studio.where(s.line)})`),
    '', t('Все числа — оценка по формулам до синтеза, а не результат САПР.', 'All numbers are pre-synthesis estimates, not the output of an EDA tool.'), '', '## Verilog', '', '```verilog', studio.source.trim(), '```', '', `## ${t('Тесты', 'Tests')}`, '', '```', studio.tests.trim(), '```', ''].join('\n')
}

export function ChipStep({ studio, tutor, onExport }: StepProps & { onExport(text: string): void }) {
  const { t } = useLang(), [tech, setTech] = useState<TechId>('fpga'), [frequency, setFrequency] = useState(50), { verification } = studio, netlist = studio.compiled.netlist!
  const report = useMemo(() => analyze(netlist, tech, verification?.coverage.activity), [netlist, tech, verification])
  const trace = useMemo(() => verification?.results.map(r => r.trace).sort((a, b) => b.length - a.length)[0] ?? [], [verification])
  const { frames, cursor, frame, previous } = studio, running = frames.length > 1
  const recent = useMemo(() => running ? frames.slice(Math.max(0, cursor - 40), cursor + 1).map(f => f.state) : trace, [running, frames, cursor, trace])
  if (!verification) return null
  const failed = verification.results.filter(r => !r.pass).length, warnings = studio.compiled.diagnostics.filter(d => d.severity === 'warning').length
  const verdict = failed ? { tone: 'bad', text: t('Рано: часть тестов не проходит', 'Not ready: some tests fail') } : !verification.results.length ? { tone: '', text: t('Не проверено: тестов нет', 'Not checked: there are no tests') } : warnings ? { tone: '', text: t('Тесты проходят, но есть замечания компилятора', 'Tests pass, but the compiler has warnings') } : { tone: 'good', text: t('Все тесты проходят, замечаний нет', 'Every test passes, no warnings') }
  const facts: [string, string, string][] = [
    ...(report.tech.fpga ? [['LUT', number(report.luts), t('логические ячейки FPGA', 'FPGA logic cells')], [t('Триггеры', 'Flip-flops'), number(report.flipFlops), t('биты в регистрах', 'bits held in registers')], ...(report.dsps ? [['DSP', number(report.dsps), t('готовые умножители', 'hard multipliers')] as [string, string, string]] : [])] as [string, string, string][]
      : [[t('Вентили', 'Gates'), number(report.gates), t('в пересчёте на 2И-НЕ', 'NAND2 equivalents')], [t('Площадь ядра', 'Core area'), report.coreArea! > 1e5 ? `${number(report.coreArea! / 1e6, 2)} mm²` : `${number(report.coreArea!)} µm²`, t('без контактных площадок', 'without bonding pads')]] as [string, string, string][]),
    ...(report.memoryBits ? [[t('Память', 'Memory'), `${number(report.memoryBits)} bit`, ''] as [string, string, string]] : []),
    [t('Самая длинная цепь', 'Longest path'), `${report.delay.toFixed(2)} ns`, t('столько сигнал бежит от регистра до регистра', 'time for a signal to run between registers')],
    ...(report.maxFrequency ? [[t('Предельная частота', 'Maximum clock'), `${number(report.maxFrequency)} MHz`, t('быстрее такт не успеет', 'a faster clock would miss the signal')] as [string, string, string]] : []),
  ]
  return <div className="split chip-step">
    <section className="pane floor-pane">
      <RunBar studio={studio} scenario={trace} />
      {frame && isProcessor(netlist) && <CommandBar netlist={netlist} state={frame.state} />}
      <div className="stage-canvas"><Chip3D studio={studio} tutor={tutor} report={report} trace={recent} before={running ? previous?.state : undefined} after={running ? frame?.state : undefined} frequency={report.maxFrequency ? frequency : undefined} onFrequency={setFrequency} /></div>
    </section>
    <section className="pane scroll">
      <div className={`banner ${verdict.tone}`}><b data-testid="chip-verdict">{verdict.text}</b></div>
      <label className="field">{t('Технология', 'Technology')} <select value={tech} onChange={e => setTech(e.target.value as TechId)}>{Object.values(technologies).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <table className="facts"><tbody>{facts.map(([name, value, note]) => <tr key={name}><th scope="row">{name}</th><td>{value}</td><td className="note">{note}</td></tr>)}
        {report.maxFrequency && <tr><th scope="row">{t('Мощность', 'Power')}</th><td>{powerText(report.power(frequency))}</td><td className="note"><label>{t('при', 'at')} <input type="number" min={1} max={5000} value={frequency} onChange={e => setFrequency(Math.max(1, Math.min(5000, Number(e.target.value) || 1)))} /> MHz</label></td></tr>}</tbody></table>
      {report.maxFrequency && frequency > report.maxFrequency && <p className="verdict bad">{t(`На ${frequency} MHz схема не успеет: предел ${number(report.maxFrequency)} MHz.`, `The circuit cannot keep up at ${frequency} MHz: the limit is ${number(report.maxFrequency)} MHz.`)}</p>}
      <p className="fine">{t('Это прикидка по формулам, а не результат синтеза. Реальные числа могут отличаться в 2–3 раза, мощность — ещё сильнее. Сравнивайте варианты одной схемы между собой.', 'These are formula estimates, not synthesis results. Real numbers can differ by 2–3 times, power by more. Use them to compare versions of the same design.')}</p>
      <h2>{t('Критический путь', 'Critical path')}</h2>
      <p>{t('Самая медленная цепочка. Она задаёт предельную частоту, а если разогнать такт выше предела, эти блоки загорятся красным.', 'The slowest chain. It sets the maximum clock and these blocks turn red when you push the clock beyond it.')}</p>
      <ol className="path">{report.critical.map((s, i) => <li key={i}><button onClick={() => { studio.reveal([s.nodeId], [s.line, s.line]); studio.setStep('code') }}><span>{s.label}</span><i style={{ width: `${Math.max(3, (s.delay / report.delay) * 100)}%` }} /><b>+{s.delay.toFixed(2)} ns</b></button></li>)}</ol>
      <button onClick={() => onExport(reportText(studio, report, verification, frequency, t('ru', 'en') as Lang))}>{t('Сохранить отчёт', 'Save the report')}</button>
    </section>
  </div>
}
