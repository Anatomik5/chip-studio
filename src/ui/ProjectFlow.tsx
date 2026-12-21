import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { fileAt } from '../engine/files'
import { programImage } from '../engine/toolchain'
import type { StepId } from '../agent/tutor'
import type { HdlTool } from '../types/desktop'
import type { Studio } from './useStudio'
import { useLang } from './lang'
import './projectFlow.css'

export default function ProjectFlow({ studio, exportTools, save }: { studio: Studio; exportTools(): Promise<void>; save(name: string, text: string): Promise<void> }) {
  const { t } = useLang()
  const modal = useRef<HTMLDialogElement>(null)
  const { compiled, files, verification, pending, build } = studio
  const desktop = !!window.chipStudio?.runHdl
  const ready = compiled.ok && !pending
  const top = compiled.moduleLines[compiled.modules.indexOf(compiled.top ?? '')]
  const program = files.find(f => !f.off && /\.(s|asm)$/i.test(f.name))
  const image = program?.name.replace(/\.\w+$/, '.hex')
  const shadowed = files.some(f => f.name.toLowerCase() === image?.toLowerCase())
  const go = (step: StepId, file?: string, tool?: HdlTool) => {
    modal.current?.close()
    studio.setFocus(undefined)
    if (file !== undefined) studio.setActiveFile(file)
    studio.setStep(step)
    if (tool) requestAnimationFrame(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid=run-' + tool + ']')
      button?.closest('.hdl-tool')?.scrollIntoView({ block: 'center' })
      button?.focus({ preventScroll: true })
    })
  }
  const status = (tool: HdlTool) => {
    const report = build.reports[tool]
    if (build.busy === tool) return t('Выполняется…', 'Running…')
    if (!report) return t('Открыть настройки', 'Open settings')
    if (report.cancelled) return t('Отменено', 'Cancelled')
    if (!report.ok) return t('Ошибка · журнал', 'Failed · log')
    if (tool !== 'fpga') return t('Готово ✓', 'Complete ✓')
    if (report.placement?.clocks.some(c => c.slack < 0)) return t('Частота ниже цели', 'Timing failed')
    return report.bitstream ? t('Сохранить .bin', 'Save .bin') : t('Размещено · без .bin', 'Routed · no .bin')
  }
  const checks = verification?.results.flatMap(test => test.checks) ?? []
  const tests = !studio.tests.trim() ? t('Добавить тесты', 'Add tests')
    : !verification ? t('Запустить тесты', 'Run tests')
    : verification.problems.length ? t('Ошибка сценария', 'Invalid tests')
    : !checks.length ? t('Добавить expect', 'Add expect')
    : t('Проверки', 'Checks') + ' · ' + checks.filter(c => c.pass).length + '/' + checks.length
  const row = (id: string, label: string, detail: string, action: () => void, disabled = !ready) =>
    <button data-testid={'flow-' + id} disabled={disabled} onClick={action}><b>{label}</b><span>{detail}</span><i>→</i></button>
  const title = t('Карта проекта', 'Project flow')
  return <>
    <button data-testid="project-flow" onClick={() => modal.current?.showModal()}>{title}</button>
    {createPortal(<dialog className="project-flow" ref={modal} aria-label={title}>
      <header><div><small>{title}</small><h2>{studio.title || compiled.top}</h2></div>
        <button aria-label={t('Закрыть', 'Close')} onClick={() => modal.current?.close()}>×</button></header>
      <h3>01 · {t('Проектирование', 'Design')}</h3>
      {row('rtl', t('Архитектура', 'Architecture'), pending ? '…' : compiled.ok ? compiled.top + ' · Verilog' : t('Исправить ошибки', 'Fix errors'), () => go('code', top ? fileAt(files, top).name : undefined), pending)}
      {row('schematic', t('Связи модулей', 'Module connections'), t('Схема', 'Schematic'), () => go('schematic'))}
      {program && row('program', t('Программа', 'Firmware'), program.name, () => go('code', program.name), pending)}
      {program && image && !shadowed && row('hex', t('Образ ROM', 'ROM image'), '↓ ' + image, () => {
        try {
          const output = programImage(program)
          modal.current?.close()
          void save(output.name, output.text)
        } catch { go('code', program.name) }
      })}
      <h3>02 · {t('Отладка', 'Debug')}</h3>
      {row('simulate', t('Симуляция', 'Simulation'), t('Такт', 'Cycle') + ' ' + (studio.frame?.state.cycle ?? 0), () => go('simulate'))}
      {row('tests', t('Проверка поведения', 'Functional verification'), tests, () => go('verify'))}
      {row('chip', t('Кристалл', 'Chip'), t('Оценка ресурсов и частоты', 'Resource and timing estimates'), () => go('chip'))}
      <h3>03 · {t('Реализация', 'Implementation')}</h3>
      {desktop ? <>
        {row('icarus', 'Icarus Verilog', status('icarus'), () => go('verify', undefined, 'icarus'))}
        {row('yosys', t('Синтез · Yosys', 'Synthesis · Yosys'), status('yosys'), () => go('verify', undefined, 'yosys'))}
        {row('fpga', 'FPGA · iCE40 HX8K', status('fpga'), () => go('verify', undefined, 'fpga'))}
      </> : <p>{t('Синтез и трассировка доступны в настольной версии. В браузере скачайте ZIP для внешних инструментов.', 'Use the desktop app for synthesis and routing, or download a ZIP for external tools.')}</p>}
      {row('export', t('Экспорт проекта', 'Export project'), 'Vivado · Quartus · Icarus', () => { modal.current?.close(); void exportTools() })}
    </dialog>, document.body)}
  </>
}
