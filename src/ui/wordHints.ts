import { hoverTooltip } from '@codemirror/view'
import type { Lang, LocalizedText } from '../types/netlist'

/** Short explanations shown when the pointer rests on a Verilog word. */
export const words: Record<string, LocalizedText> = {
  module: { ru: 'Начало блока схемы. В скобках — его входы и выходы, в конце endmodule.', en: 'Start of a circuit block. Its inputs and outputs are in the brackets; it ends with endmodule.' },
  endmodule: { ru: 'Конец блока схемы.', en: 'End of a circuit block.' },
  input: { ru: 'Вход: значение приходит снаружи.', en: 'Input: the value comes from outside.' },
  output: { ru: 'Выход: значение уходит наружу.', en: 'Output: the value goes outside.' },
  wire: { ru: 'Провод. Сам ничего не хранит, просто соединяет.', en: 'A wire. It stores nothing; it only connects.' },
  reg: { ru: 'Сигнал, которому присваивают внутри always. Настоящим регистром становится только с @(posedge clk).', en: 'A signal assigned inside always. It becomes a real register only with @(posedge clk).' },
  assign: { ru: 'Постоянное соединение: слева всегда то, что вычислено справа.', en: 'A permanent connection: the left side always equals what the right side computes.' },
  always: { ru: '@(*) — логика, пересчитывается сразу. @(posedge clk) — регистры, меняются по такту.', en: '@(*) is logic and updates at once. @(posedge clk) is registers and changes on the clock.' },
  posedge: { ru: 'Фронт: момент, когда сигнал меняется с 0 на 1.', en: 'Rising edge: the moment a signal goes from 0 to 1.' },
  negedge: { ru: 'Спад: момент, когда сигнал меняется с 1 на 0.', en: 'Falling edge: the moment a signal goes from 1 to 0.' },
  begin: { ru: 'Открывает группу команд, как { в других языках.', en: 'Opens a group of statements, like { in other languages.' },
  end: { ru: 'Закрывает группу, открытую begin.', en: 'Closes a group opened by begin.' },
  if: { ru: 'Выбор. В железе это мультиплексор: считаются обе ветки, а проходит одна.', en: 'A choice. In hardware it is a multiplexer: both branches exist, one gets through.' },
  else: { ru: 'Что делать, если условие не выполнено. В always @(*) без него легко получить защёлку.', en: 'What to do when the condition is false. Without it, always @(*) can create a latch.' },
  case: { ru: 'Выбор из многих вариантов по значению.', en: 'A choice between many options by value.' },
  default: { ru: 'Вариант для всех остальных значений.', en: 'The option for every other value.' },
  endcase: { ru: 'Конец case.', en: 'End of case.' },
  parameter: { ru: 'Настройка модуля, например ширина. Её можно задать при подключении.', en: 'A module setting, such as a width. It can be chosen where the module is used.' },
  localparam: { ru: 'Именованная константа внутри модуля.', en: 'A named constant inside the module.' },
  initial: { ru: 'Значения при включении питания.', en: 'Values at power-up.' },
  for: { ru: 'Копирует железо несколько раз. Это не повторение во времени.', en: 'Copies hardware several times. It does not repeat over time.' },
  signed: { ru: 'Число со знаком: старший бит означает минус.', en: 'A signed number: the top bit means minus.' },
  '<=': { ru: 'В always @(posedge clk): запомнить по такту. В условиях: «меньше или равно».', en: 'In always @(posedge clk): store on the clock edge. In conditions: "less than or equal".' },
  '==': { ru: 'Проверка на равенство. Одно = присваивает, два сравнивают.', en: 'Tests for equality. One = assigns, two compare.' },
  '?': { ru: 'условие ? если да : если нет', en: 'condition ? if true : if false' },
}
export const wordHints = (lang: Lang) => hoverTooltip((view, pos) => {
  const line = view.state.doc.lineAt(pos), at = pos - line.from, comment = line.text.indexOf('//')
  if (comment >= 0 && at >= comment) return null
  for (const m of line.text.matchAll(/[A-Za-z_]\w*|<=|==|\?/g)) if (at >= m.index && at <= m.index + m[0].length && Object.hasOwn(words, m[0])) {
    return { pos: line.from + m.index, end: line.from + m.index + m[0].length, above: true, create: () => { const dom = document.createElement('div'), name = document.createElement('b'); dom.className = 'word-hint'; name.textContent = m[0]; dom.append(name, ` ${words[m[0]][lang]}`); return { dom } } }
  }
  return null
}, { hoverTime: 450 })
