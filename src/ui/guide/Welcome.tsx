import { useMemo, useState } from 'react'
import { compile } from '../../engine/compile'
import { CircuitSimulator } from '../../engine/simulator'
import { lessons } from '../../library/lessons'
import { useLang } from '../lang'
import type { Guide } from './useGuide'
import './firstCircuit.css'

/** Run the starter and solution from the first lesson without touching the open project. */
export default function Welcome({ guide, startCpu }: { guide: Guide; startCpu():void }) {
  const { t } = useLang()
  const [inputs, setInputs] = useState([false, false])
  const [either, setEither] = useState(false)
  const [solved, setSolved] = useState(false)
  const sim = useMemo(() => new CircuitSimulator(compile(either ? lessons[0].solution : lessons[0].starter).netlist!), [either])
  function toggle(index: number) {
    const next = inputs.map((v, i) => i === index ? !v : v)
    sim.setInput('left', BigInt(next[0]))
    sim.setInput('right', BigInt(next[1]))
    setInputs(next)
    if (sim.read('light')) setSolved(true)
  }
  const lit = !!sim.read('light')
  const leave = () => guide.welcome(false)
  const message = either
    ? lit ? t('Теперь достаточно одного выключателя. Это правило «ИЛИ».', 'Now one switch is enough. This is OR logic.')
      : t('Попробуйте включить только один выключатель.', 'Try turning on just one switch.')
    : lit ? t('Получилось! Для правила «И» нужны оба сигнала. В процессоре так проверяют сразу два условия.', 'It works! AND needs both signals. A processor uses it to check two conditions at once.')
      : inputs.some(Boolean) ? t('Один сигнал уже есть. Включите второй выключатель.', 'One signal is on. Turn on the other switch.')
      : t('Нажмите на любой из двух выключателей.', 'Press either switch to begin.')
  return <main className="first-circuit">
    <section className="welcome">
      <small>{t('Первая схема', 'First circuit')}</small>
      <h1>{t('Зажгите лампочку', 'Light up the bulb')}</h1>
      <p role="status">{message}</p>
      <div className="first-board">
        <div>{inputs.map((on, i) => <button key={i} role="switch" aria-checked={on} data-testid={'switch-' + i}
          aria-label={i ? t('Второй выключатель', 'Second switch') : t('Первый выключатель', 'First switch')}
          onClick={() => toggle(i)}><i/>{on ? t('Вкл', 'On') : t('Выкл', 'Off')}</button>)}</div>
        <svg viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true">
          <path data-on={inputs[0]} d="M0 24 H45 V46 H100"/>
          <path data-on={inputs[1]} d="M0 96 H45 V74 H100"/>
        </svg>
        <b>{either ? t('ИЛИ', 'OR') : t('И', 'AND')}</b>
        <svg viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true"><path data-on={lit} d="M0 60 H100"/></svg>
        <svg data-testid="lamp" data-on={lit} role="img" aria-label={lit ? t('Горит', 'On') : t('Не горит', 'Off')} viewBox="0 0 64 80">
          <path d="M23 56 C23 44 10 43 10 27 A22 22 0 1 1 54 27 C54 43 41 44 41 56 Z"/>
          <path d="M24 63 H40 M28 70 H36"/>
        </svg>
      </div>
      {solved && <div className="row">
        <button className="primary" data-testid="try-logic" onClick={() => { setInputs([false, false]); setEither(!either) }}>
          {either ? t('Вернуть «И»', 'Try AND again') : t('Попробовать «ИЛИ»', 'Try OR')}</button>
        <button data-level="new" onClick={() => { guide.welcome(true); guide.openLessons(true) }}>{t('Как это записать в коде?', 'How does this look in code?')}</button>
      </div>}
      <div className="welcome-paths">
        <button data-testid="welcome-cpu" onClick={startCpu}>{t('Запустить первый процессор','Run your first CPU')} →</button>
        <button className="link" data-level="pro" onClick={leave}>{t('Перейти в мастерскую', 'Open workspace')} →</button>
      </div>
    </section>
  </main>
}
