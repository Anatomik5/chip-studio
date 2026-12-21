import { useState } from 'react'
import { matches, runUntil } from '../engine/debug'
import { readSignal } from '../engine/simulator'
import { parseNumber } from '../engine/testbench'
import { formatSignal, maskFor } from '../types/netlist'
import { isHalted } from './CommandBar'
import { useLang } from './lang'
import type { Studio } from './useStudio'

export default function SignalWatch({ studio, jump, pause }: {
  studio: Studio; jump(index: number): void; pause(): void
}) {
  const { t } = useLang()
  const { frames, cursor, fixed, frame } = studio, net = studio.compiled.netlist!
  const signals = Object.values(net.signals).filter(s => s.kind !== 'memory' && s.name !== net.clock)
  const [picked, pick] = useState(''), [target, setTarget] = useState('')
  const [notice, setNotice] = useState<{ state: typeof frame; hit: boolean }>()
  const signal = signals.find(s => s.name === picked) ?? signals.find(s => s.kind === 'output' && !s.path) ?? signals[0]
  if (!signal || !frame) return null
  const { name, width } = signal, value = readSignal(net, frame.state, name)!
  const equals = parseNumber(target.trim())
  const invalid = !!target.trim() && (equals === undefined || equals > maskFor(width))
  const watch = { name, equals }
  const seek = (back: boolean) => {
    pause()
    if (back) {
      for (let i = cursor - 1; i >= 0; i--) {
        if (i ? matches(net, watch, frames[i-1].state, frames[i].state) :
          equals !== undefined && readSignal(net, frames[0].state, name) === equals) {
          jump(i)
          setNotice({ state: frames[i], hit: true })
          return
        }
      }
      setNotice({ state: frame, hit: false })
      return
    }
    const result = runUntil(net, frames.map(f => f.state), cursor, watch, fixed, s => isHalted(net, s))
    if (result.added.length) studio.appendClocks(result.added)
    else jump(result.cursor)
    setNotice({ state: result.added.length ? { state: result.added[result.added.length - 1], cause: 'clock' } : frames[result.cursor], hit: result.hit })
  }
  return <details className="watch">
    <summary>{t('Найти по сигналу', 'Find by signal')}</summary>
    <div>
      <p className="fine">{t('Остановитесь, когда сигнал изменится или станет равен заданному числу.', 'Stop when a signal changes or reaches a specific value.')}</p>
      <select aria-label={t('Сигнал','Signal')} value={name} onChange={e => { pick(e.target.value); setTarget(''); setNotice(undefined) }}>
        {signals.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
      </select>
      <output>{formatSignal(value,width)} · {String(value)}</output>
      <input maxLength={1024} aria-label={t('Искомое значение','Target value')} placeholder={t('Пусто = изменение','Blank = any change')} value={target} aria-invalid={invalid} onChange={e => { setTarget(e.target.value); setNotice(undefined) }}/>
      {invalid && <span className="bad">{t('Введите число от 0 до ','Enter a number from 0 to ')}{String(maskFor(width))}</span>}
      <div className="row">
        <button disabled={invalid || !cursor} onClick={() => seek(true)}>{t('Ранее','Earlier')}</button>
        <button className="primary" disabled={invalid} onClick={() => seek(false)}>{t('Вперёд','Forward')}</button>
      </div>
      <p className="fine">{fixed || !net.clock ? t('Поиск только по записи.', 'Recorded history only.') : t('Вперёд — до 256 шагов, включая новые такты.', 'Forward runs up to 256 steps, including new cycles.')}</p>
      <strong role="status">{notice?.state?.state === frame.state && (notice.hit ? t('Найдено · такт ', 'Found · cycle ') + frame.state.cycle : t('Совпадений на этом участке нет.', 'No match in this range.'))}</strong>
    </div>
  </details>
}
