import type { CpuReading } from '../types/netlist'
import { useLang } from './lang'

export function canGuide(index: number, input: number, leds: number) {
  return [0, 1, 2].includes(index) && Number.isInteger(input) && input >= 1 && input <= (index === 2 ? leds : 10)
}

interface Props {
  index: number
  input: number
  leds: number
  reading?: CpuReading
  status: string
  playing: boolean
  error?: string
  choose(index: number, input: number): void
  send(action: 'demo' | 'pause' | 'nextOutput'): void
  restart(): void
}

/** Each visible result comes from a write to OUT in the running Verilog circuit. */
export default function CpuWalkthrough({ index, input, leds, reading, playing, status, error, choose, send, restart }: Props) {
  const { t } = useLang()
  const sum = index === 0, lights = index === 2
  const titles = [t('Сложить числа', 'Add numbers'), t('Числа Фибоначчи', 'Fibonacci numbers'), t('Бегущий огонь', 'Chasing lights')]
  const limit = lights ? leds : 10
  const done = reading?.stop === 'halt'
  // Sum repeats its last output after storing it in RAM.
  const history = (reading?.writes ?? []).slice(0, input)
  const last = history.at(-1), previous = history.at(-2)?.value ?? 0
  const equation = last && (sum ? previous + ' + ' + (input - history.length + 1) + ' = ' + last.value
    : lights ? t('Горит лампа №', 'Light #') + history.length
    : history.length < 3 ? '1' : history.at(-3)!.value + ' + ' + previous + ' = ' + last.value)
  const help = sum ? t('Начнём с выбранного числа и прибавим все меньшие числа до единицы.', 'Start with your number and add each smaller number down to one.')
    : lights ? t('На каждом шаге процессор передвигает огонёк на одну позицию влево.', 'Each step moves the light one position to the left.')
    : t('Начнём с двух единиц. Каждое следующее число — сумма двух предыдущих.', 'Start with two ones. Each new number is the sum of the previous two.')
  const failure = error || (reading?.stop && !done && reading.stop !== 'breakpoint' ? status : '')
  return <section className="walk">
    <div className="walk-pick">
      <label>{t('Задача', 'Task')}
        <select data-testid="walk-task" disabled={playing} value={index} onChange={e => {
          const i = Number(e.target.value)
          choose(i, i === 2 ? Math.min(8, leds) : i === 1 ? 7 : 5)
        }}>{titles.map((title, i) => <option key={i} value={i}>{title}</option>)}</select>
      </label>
      <label>{sum ? t('Сумма от 1 до', 'Sum from 1 to') : t('Сколько шагов', 'Number of steps')}
        <select data-testid="walk-input" disabled={playing} value={input} onChange={e => choose(index, +e.target.value)}>
          {Array.from({ length: limit }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
        </select>
      </label>
    </div>
    <p>{help}</p>
    <div className="walk-board" role="status">
      <small>{failure || (done ? t('Готово', 'Complete') : playing ? t('Выполняется', 'Running') : reading?.cycle ? t('Пауза', 'Paused') : t('Результат', 'Result'))}</small>
      <output data-testid="walk-out">{last ? equation : lights ? '—' : sum ? '0' : '1, 1, …'}</output>
      {lights ? <div className="lab-lights">{Array.from({ length: leds }, (_, i) => <i key={i} data-on={!!((reading?.leds ?? 0) & 1 << (leds - i - 1))} />)}</div>
        : <ol aria-label={t('Промежуточные результаты', 'Intermediate results')}>{Array.from({ length: input }, (_, i) =>
          <li key={i} data-active={!!history[i]}>{history[i]?.value ?? '·'}</li>)}</ol>}
      <div>{done ? t('Всего тактов', 'Total cycles') + ' · ' + reading.cycle
        : history.length === input ? t('Осталось завершить программу.', 'One last step to finish the program.')
        : t('Шаг', 'Step') + ' ' + history.length + ' / ' + input}</div>
    </div>
    <div className="lab-actions">
      <button className="primary" data-testid="walk-run" disabled={!reading || !!failure} onClick={() => done ? restart() : send(playing ? 'pause' : 'demo')}>
        {done ? t('Начать заново', 'Start over') : playing ? t('Пауза', 'Pause') : reading?.cycle ? t('Продолжить', 'Resume') : t('Запустить', 'Run')}</button>
      {!done && <button data-testid="walk-next" disabled={!reading || playing || !!failure} onClick={() => send('nextOutput')}>
        {history.length === input ? t('Завершить', 'Finish') : t('Один шаг', 'One step')} →</button>}
    </div>
    <p>{done ? t('Измените задачу или откройте код, чтобы посмотреть, как процессор получил ответ.', 'Change the task or open the code to see how the processor got the answer.')
      : t('Один шаг показывает следующий результат. Для него процессор выполняет несколько команд.', 'One step shows the next result. The processor runs several instructions to get there.')}</p>
  </section>
}
