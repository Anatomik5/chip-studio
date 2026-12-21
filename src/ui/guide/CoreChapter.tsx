import { useComplete } from './courseProgress'
import type { KitDesign, RiscDesign } from '../../types/netlist'
import { checkTrace, target, transferCore } from '../../engine/firstCore'
import type { buildKit } from '../../engine/cpuKit'
import { useLang } from '../lang'

export function CoreChapter({ stage, design, cursor, frames, advance, transfer, playing, nextChapter }: {
  nextChapter?(): void
  stage: number; design: KitDesign; cursor: number; frames: ReturnType<typeof buildKit>['frames']
  advance(stage: number, draft: KitDesign): void; transfer(core: RiscDesign): void; playing: boolean
}) {
  const { t } = useLang()
  const titles = [t('Путь команды', 'Instruction path'), t('Куда делась единица?', 'Where did the carry go?'),
    t('Больше места для числа', 'A wider register'), t('Ваша программа', 'Your program')]
  const copy = [
    t('Соберите четыре блока. Счётчик выбирает адрес, память выдаёт команду, вычислитель готовит число. На фронте такта регистр запоминает его и возвращает вычислителю.', 'Place four blocks. The counter selects an address, memory supplies an instruction and the calculator prepares a value. On the clock edge the register saves it and feeds it back.'),
    t('Нажмите «Шаг» дважды. После первого такта сравните число в регистре и выход вычислителя. После второго посмотрите, какие биты сохранились.', 'Step twice. After one cycle compare the register and calculator. After two, inspect the stored bits.'),
    t('Оставьте команды прежними. Измените разрядность с 4 на 8 бит над схемой и запустите программу. Сможет ли регистр сохранить 19?', 'Keep the instructions. Change the width above the board from 4 to 8 bits and run. Can the register hold 19?'),
    t('Измените три команды справа. Получите 12, затем 19, затем 16. Проверьте программу до остановки. В команде можно указать число только от 0 до 15.', 'Edit the three instructions. Produce 12, then 19, then 16. Run until halt. Each immediate is limited to 0 through 15.'),
  ]
  const frame = frames?.[cursor]
  const grade = stage === 3 && frames && frame?.halted ? checkTrace(frames) : undefined
  useComplete('kit', !!grade?.passed)
  const ready = stage === 0 ? !!frames : stage === 1 ? frame?.halted && frame.out === 3 :
    stage === 2 ? frame?.halted && design.width === 8 && frame.out === 19 : grade?.passed
  return <div className="chapter" data-testid="chapter">
    <small>{t('Лабораторная работа', 'Core lab')} · {stage + 1} / 4</small>
    <h3>{titles[stage]}</h3><p>{copy[stage]}</p>
    {stage === 1 && frame?.halted && <div>
      <code>1111 + 0100 = <s>1</s>0011</code>
      <p>{t('Из пяти бит остались четыре младших. 0011 — это 3.', 'Only the low four bits fit. 0011 is 3.')}</p>
    </div>}
    {stage === 2 && ready && <code>00001111 + 00000100 = 00010011 · 19</code>}
    {stage === 3 && <>
      <div className="chapter-trace">{target.map((value, i) => {
        const actual = cursor > i ? frames?.[i + 1].out : undefined
        return <span key={i} data-wrong={actual !== undefined && actual !== value}>
          T{i + 1} · {actual ?? '…'} / {value}
        </span>
      })}</div>
      <p role="status">{grade?.passed
        ? t('Все три значения совпали. На следующем ядре роль регистра возьмёт r1. Сравните число тактов для той же задачи.', 'All three values match. The next core uses r1 as the accumulator. Compare clock counts for the same task.')
        : grade ? t('Первое расхождение на такте ', 'First mismatch at cycle ') + (grade.mismatch + 1)
        : t('Показаны результат и цель каждого такта.', 'Each cycle shows actual / target.')}</p>
      <details><summary>{t('Подсказка', 'Hint')}</summary>{t('Запишите первое число. Найдите разницу между соседними целями и выберите сложение или вычитание.', 'Load the first value. Use the difference between adjacent targets to choose addition or subtraction.')}</details>
    </>}
    {ready && <button className="primary" data-testid="chapter-next" disabled={playing} onClick={() => {
      if (stage === 3) {
        const core = transferCore(design)
        if (core) transfer(core)
      } else advance(stage + 1, stage === 2 ? { ...design, program: [...design.program, { op: 'add', value: 1 }] } : design)
    }}>{stage === 3 ? t('Перенести на 16-битное ядро', 'Transfer to 16-bit core') : titles[stage + 1]} →</button>}
    {grade?.passed && nextChapter && <button onClick={nextChapter}>{t('Глава 2 · Своя ALU', 'Chapter 2 · Build an ALU')} →</button>}
  </div>
}
