import { useState } from 'react'
import { useLang } from './lang'
import Implementation from './Implementation'
import { Stage } from './BuildLog'
import type { Studio } from './useStudio'
import { checkPins, pinNames } from '../engine/pins'

export default function HdlChecks({ studio, canTest }: { studio: Studio; canTest: boolean }) {
  const { target, setTarget, pcf, setPcf } = studio
  const names = pinNames(studio.compiled.netlist!)
  const pins = checkPins(names, pcf)
  const manual = !!pcf.trim()
  const [notice, setNotice] = useState('')
  const { t } = useLang()
  const { reports, busy, run } = studio.build
  const api = window.chipStudio
  if (!api?.runHdl) return null

  function invalidate() {
    setNotice('')
  }
  async function save(binary?: Uint8Array) {
    try {
      const file = binary ? await api!.saveBitstream(binary) : await api!.saveFile({ suggestedName: 'pins.pcf', text: pcf })
      setNotice(file ? t('Сохранено: ', 'Saved: ') + file.name : '')
    } catch (error) { setNotice(String(error)) }
  }

  return <section className="hdl-checks">
    <h2>{t('Независимая проверка', 'Independent verification')}</h2>
    {(['icarus', 'yosys', 'fpga'] as const).map(tool => {
      const sim = tool === 'icarus', report = reports[tool]
      const fpga = tool === 'fpga', frequency = Number(target)
      const cells = Object.entries(report?.cells ?? {}).sort((a, b) => b[1] - a[1])
      const count = cells.reduce((sum, [, n]) => sum + n, 0)
      return <div key={tool} className="hdl-tool">
        <div className="hdl-action">
          <div><b>{sim ? 'Icarus Verilog' : fpga ? 'nextpnr · iCE40 HX8K' : 'Yosys'}</b>
            <p className="fine">{fpga ? t('Разместить логику на FPGA и проверить частоту.', 'Place and route the design and check timing.') : sim ? canTest
              ? t('Повторить ваши тесты в другом симуляторе.', 'Repeat your tests in another simulator.')
              : t('Добавьте expect и исправьте ошибки тестов.', 'Add expect checks and fix test errors.')
              : t('Собрать схему из базовых логических ячеек.', 'Map the design to generic logic cells.')}</p>
          </div>
          {fpga && <label>{t('Цель', 'Target')} <input style={{ width: 76 }} type="number" min={1} max={500} disabled={!!busy} value={target}
            onChange={e => { setTarget(e.target.value); invalidate() }} /> MHz</label>}
          {busy === tool ? <button onClick={studio.build.cancel}>{t('Отменить', 'Cancel')}</button>
            : <button data-testid={'run-' + tool} disabled={!!busy || (sim && !canTest) || (fpga && ((manual && !pins.valid) || !Number.isInteger(frequency) || frequency < 1 || frequency > 500))} onClick={() => { setNotice(''); void run(tool) }}>
              {fpga ? t('Трассировка', 'Route') : sim ? t('Проверить', 'Run tests') : t('Синтез', 'Synthesize')}</button>}
        </div>
        {fpga && <details className="pin-editor">
          <summary>{t('Выводы CT256', 'CT256 pins')} · {manual ? pins.count + ' / ' + names.length + (pins.valid ? ' ✓' : ' ⚠') : t('Авто · без .bin', 'Auto · no .bin')}</summary>
          <p className="fine">{t('Вставьте PCF или создайте шаблон. Замените ? номерами выводов по схеме платы. Очистите поле для автоматического размещения.', 'Paste PCF or generate a template. Replace ? with pins from the board schematic. Clear the field for automatic placement.')}</p>
          <div className="row">
            {!manual && <button disabled={!!busy} data-testid="pins-template" onClick={() => { invalidate(); setPcf(names.map(n => 'set_io ' + n + ' ?').join('\n')) }}>{t('Шаблон по портам', 'Use port template')}</button>}
            <label>{t('Импорт', 'Import')} <input type="file" accept=".pcf" disabled={!!busy} onChange={async e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              if (file.size > 65536) return setNotice(t('Максимум 64 КБ', '64 KB maximum'))
              try { const content = await file.text(); invalidate(); setPcf(content) } catch (error) { setNotice(String(error)) }
            }} /></label>
            {manual && <button onClick={() => void save()}>↓ PCF</button>}
          </div>
          <textarea aria-label="PCF" rows={6} disabled={!!busy} spellCheck={false} maxLength={65536} value={pcf}
            placeholder="set_io signal PIN" onChange={e => { invalidate(); setPcf(e.target.value) }} />
          {manual && <div role="status">
            {pins.errors.slice(0, 5).map(e => <p key={e.line} style={{ color: 'var(--bad)' }}>#{e.line} · {t(e.ru, e.en)}</p>)}
            {!!pins.missing.length && <p>{t('Не назначены', 'Unassigned')} · {pins.missing.slice(0, 10).join(', ')}{pins.missing.length > 10 && '…'}</p>}
            {pins.valid && t('Список заполнен. Доступность выводов проверит nextpnr.', 'Complete. nextpnr will check pin availability.')}
          </div>}
        </details>}
        {fpga && notice && <p role="status">{notice}</p>}
        <div role="status">{busy === tool && <Stage build={studio.build} />}
          {report && <b data-testid={tool + '-result'} data-ok={report.ok}>
            {report.cancelled ? t('Остановлено', 'Cancelled') : !report.ok ? t('Проверка не пройдена', 'Check failed') : fpga ? report.placement?.clocks.some(c => c.slack < 0)
              ? <span style={{color:'var(--bad)'}}>{t('Трассировка завершена · частота ниже цели', 'Routed · timing failed')}</span>
              : t('Трассировка завершена', 'Routing complete') : sim
              ? t('Проверок пройдено: ', 'Checks passed: ') + report.checks
              : t('Синтез завершён · ячеек: ', 'Synthesis complete · cells: ') + count}
          </b>}
        </div>
        {(report?.graphs || report?.placement) && <Implementation report={report} />}
        {report?.bitstream && <div className="pin-export">
          <button onClick={() => void save(report.bitstream)}>↓ hx8k-ct256.bin · {report.bitstream.byteLength} B</button>
          <p className="fine">{t('Перед прошивкой сверьте распиновку, напряжения и частоту с документацией платы. Приложение только сохраняет файл.', 'Check pins, voltages and clock against board documentation before programming. This only saves a file.')}</p>
        </div>}
        {report?.placement?.constrained && !report.bitstream && <p>{t('Нет .bin — проверьте запас времени и наличие тактового пути.', 'No .bin — check timing margin and clock paths.')}</p>}
        {!!cells.length && <details><summary>{t('Состав схемы', 'Cell breakdown')}</summary>
          {cells.map(([name, n]) => <div className="hdl-cell" key={name}>
            <code>{name.replace(/^\$_|_$/g, '')}</code><progress max={count} value={n} /><span>{n}</span>
          </div>)}
          <p className="fine">{t('До привязки к конкретной микросхеме. DFF хранит бит, MUX выбирает сигнал.', 'Before device mapping. A DFF stores a bit, a MUX selects a signal.')}</p>
        </details>}
        {report && <details open={!report.ok}><summary>{t('Журнал', 'Log')}</summary><pre>{report.log}</pre></details>}
      </div>
    })}
  </section>
}
