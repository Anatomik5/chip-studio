import { useEffect, useLayoutEffect, useState } from 'react'
import type { StepId } from '../../agent/tutor'
import type { LocalizedText } from '../../types/netlist'
import { useLang } from '../lang'
import type { Guide } from './useGuide'

interface Stop { target: string; text: LocalizedText }
const stop = (target: string, ru: string, en: string): Stop => ({ target, text: { ru, en } })
/** Two to four short notes per step, shown the first time the step opens. */
const stops: Record<StepId, Stop[]> = {
  start: [
    stop('.home-modes', 'Здесь можно учиться, проектировать и запускать один проект. Смена режима сохраняет текущий такт.', 'Learn, design and simulate. Switching modes keeps your project and clock position.'),
    stop('.home-options', 'Выберите нужный шаг. Главы можно проходить по порядку или открывать отдельно.', 'Choose a starting point. Chapters work in sequence or individually.'),
    stop('[data-testid=examples]', 'Здесь собраны примеры и задачи для отладки.', 'Find examples and debugging challenges here.'),
  ],
  code: [
    stop('.code-pane .code-editor', 'Здесь код схемы. Наведите курсор на слово вроде module или assign, и увидите, что оно значит.', 'This is the code of the circuit. Rest the pointer on a word such as module or assign to see what it means.'),
    stop('.file-bar', 'Проект может состоять из нескольких файлов. Добавьте новый или откройте сразу несколько с диска.', 'A project can have several files. Add a new one, or open several from disk at once.'),
    stop('.code-pane + .pane', 'Та же схема в виде картинки. Нажмите на блок, и подсветится строка, которая его создала.', 'The same circuit as a picture. Click a block to highlight the line that created it.'),
    stop('.problem-box', 'Ошибки появляются здесь, с советом, как их исправить.', 'Problems appear here, with advice on how to fix them.'),
  ],
  schematic: [
    stop('.schematic', 'Сигналы идут слева направо. Колесо мыши меняет масштаб, двойной щелчок открывает модуль.', 'Signals flow left to right. Scroll to zoom; double-click to open a module.'),
    stop('.pane.side', 'Выберите блок, и здесь появится объяснение простыми словами.', 'Select a block and its explanation appears here in plain words.'),
  ],
  simulate: [
    stop('.inputs', 'Входы схемы. Переключайте их и смотрите, что изменится.', 'The inputs of the circuit. Change them and see what happens.'),
    stop('[data-testid=step]', 'Один такт. Все регистры обновляются разом, и новые значения бегут дальше.', 'One clock cycle. All registers update together and the new values run on.'),
    stop('.transport .segmented', 'Переключатель между схемой и 3D-моделью чипа.', 'Switch between the schematic and the 3D model of the chip.'),
    stop('.dock', 'История значений по тактам. Нажмите на любой столбец, чтобы вернуться в тот момент.', 'Values cycle by cycle. Click any column to travel back to that moment.'),
  ],
  verify: [
    stop('.code-pane', 'Тест — это три действия: задать входы, сделать такты (clock), проверить результат (expect).', 'A test is three actions: set inputs, run the clock, check the result (expect).'),
    stop('.banner', 'Здесь видно, проходят ли тесты. Если нет, появится кнопка «Найти неисправность».', 'This shows whether the tests pass. If not, a "Find the fault" button appears.'),
  ],
  chip: [
    stop('.clock-dial', 'Разгоните чип. Выше предела загорятся блоки, которые не успевают.', 'Push the clock. Beyond the limit, the blocks that cannot keep up light up.'),
    stop('.facts', 'Размер и скорость — прикидка по формулам. Она годится, чтобы сравнивать варианты.', 'Size and speed are formula estimates, good for comparing versions.'),
  ],
}
const WIDTH = 330, GAP = 14

/** Points at one element at a time. The page stays usable underneath. */
export default function Tour({ step, guide }: { step: StepId; guide: Guide }) {
  const { t, pick } = useLang(), [index, setIndex] = useState(0), [box, setBox] = useState<DOMRect>(), list = stops[step], current = list[index]
  const finish = () => guide.markSeen(step)
  const next = () => { if (index + 1 < list.length) setIndex(index + 1); else finish() }
  useLayoutEffect(() => {
    let frame = 0, missing = 0
    const follow = () => {
      const rect = document.querySelector(current.target)?.getBoundingClientRect()
      if (rect?.width) { missing = 0; setBox(old => old && old.x === rect.x && old.y === rect.y && old.width === rect.width && old.height === rect.height ? old : rect) }
      else if (++missing > 90) { next(); return } // not on this screen, for example a design without inputs
      frame = requestAnimationFrame(follow)
    }
    document.querySelector(current.target)?.scrollIntoView({ block: 'nearest' })
    follow()
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') finish() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  if (!box) return null
  const clamp = (v: number, max: number) => Math.max(12, Math.min(v, max)), left = clamp(box.left, innerWidth - WIDTH - 12)
  const place = box.bottom + 190 < innerHeight ? { top: box.bottom + GAP, left }
    : box.top > 200 ? { bottom: innerHeight - box.top + GAP, left }
    : { top: clamp(box.top + 70, innerHeight - 210), left: clamp(box.left + box.width / 2 - WIDTH / 2, innerWidth - WIDTH - 12) }
  return <div className="tour">
    <div className="tour-ring" style={{ top: box.top - 5, left: box.left - 5, width: box.width + 10, height: box.height + 10 }} />
    <section className="tour-card" style={{ ...place, width: WIDTH }} role="dialog" aria-label={t('Подсказка', 'Hint')}>
      <p>{pick(current.text)}</p>
      <footer><button className="primary" onClick={next}>{index + 1 < list.length ? t('Дальше', 'Next') : t('Понятно', 'Got it')}</button><button className="link" onClick={finish}>{t('Пропустить', 'Skip')}</button><button className="link" onClick={() => guide.setHints(false)}>{t('Отключить все', 'Turn all off')}</button><span>{index + 1}/{list.length}</span></footer>
    </section>
  </div>
}
