import type { CircuitNode, LocalizedText, Netlist, OpCode } from '../types/netlist'

const operations: Record<OpCode, LocalizedText> = {
  ADD: { ru: 'Сумматор: складывает два числа. Если результат не помещается в шину, старшие биты теряются.', en: 'Adder: sums two numbers. If the result does not fit the bus, the upper bits are lost.' },
  SUB: { ru: 'Вычитатель: A минус B. Если B больше, результат «переваливается» через ноль.', en: 'Subtractor: A minus B. If B is larger, the result wraps around zero.' },
  MUL: { ru: 'Умножитель. Занимает заметно больше места, чем сумматор.', en: 'Multiplier. Takes noticeably more area than an adder.' },
  DIV: { ru: 'Делитель. Очень большая и медленная схема; в процессорах её обычно растягивают на много тактов.', en: 'Divider. A very large and slow circuit; processors usually spread it over many cycles.' },
  MOD: { ru: 'Остаток от деления. Такой же дорогой, как делитель.', en: 'Remainder of a division. As expensive as a divider.' },
  NEG: { ru: 'Меняет знак числа.', en: 'Negates a number.' },
  AND: { ru: 'Логическое И: единица только там, где единицы на обоих входах.', en: 'AND gate: 1 only where both inputs are 1.' },
  OR: { ru: 'Логическое ИЛИ: единица, если она есть хотя бы на одном входе.', en: 'OR gate: 1 where at least one input is 1.' },
  XOR: { ru: 'Исключающее ИЛИ: единица там, где входы различаются.', en: 'XOR gate: 1 where the inputs differ.' },
  NOT: { ru: 'Инвертор: 0 превращает в 1, а 1 в 0.', en: 'Inverter: turns 0 into 1 and 1 into 0.' },
  EQ: { ru: 'Сравнение на равенство. Выдаёт 1, если значения одинаковы.', en: 'Equality check. Outputs 1 when the values match.' },
  NE: { ru: 'Проверка на неравенство. Выдаёт 1, если значения различаются.', en: 'Inequality check. Outputs 1 when the values differ.' },
  LT: { ru: 'Сравнение: 1, если A меньше B.', en: 'Comparison: 1 when A is less than B.' },
  LE: { ru: 'Сравнение: 1, если A меньше или равно B.', en: 'Comparison: 1 when A is at most B.' },
  GT: { ru: 'Сравнение: 1, если A больше B.', en: 'Comparison: 1 when A is greater than B.' },
  GE: { ru: 'Сравнение: 1, если A больше или равно B.', en: 'Comparison: 1 when A is at least B.' },
  SHL: { ru: 'Сдвиг влево: каждый шаг умножает число на 2.', en: 'Left shift: each step multiplies by 2.' },
  SHR: { ru: 'Сдвиг вправо: каждый шаг делит число на 2.', en: 'Right shift: each step divides by 2.' },
  SAR: { ru: 'Сдвиг вправо с сохранением знака.', en: 'Right shift that keeps the sign.' },
  RAND: { ru: 'Проверяет, что все биты равны 1.', en: 'Checks that every bit is 1.' },
  ROR: { ru: 'Проверяет, что хотя бы один бит равен 1.', en: 'Checks that at least one bit is 1.' },
  RXOR: { ru: 'Чётность: 1, если число единиц нечётное.', en: 'Parity: 1 when the number of ones is odd.' },
}

export interface ElementInfo { title: string; text: LocalizedText; line: number; endLine: number }

/** Offline description of one schematic element in plain words. `id` is a node id or an instance path. */
export function describeElement(netlist: Netlist, id: string): ElementInfo | undefined {
  const instance = netlist.instances.find(i => i.path === id)
  if (instance) return { title: instance.name, line: instance.span.line, endLine: instance.span.endLine, text: { ru: `Готовый блок, модуль ${instance.module}. Внутри своя схема: откройте её двойным щелчком.`, en: `A ready-made block: module ${instance.module}. It has its own schematic inside; double-click to open it.` } }
  const node = netlist.nodes.find(n => n.id === id)
  if (!node) return undefined
  const span = node.spans[node.kind === 'register' && node.spans.length > 1 ? 1 : 0]
  return { title: node.names[0] ?? node.label, line: span.line, endLine: Math.min(span.endLine, span.line + 12), text: textFor(node) }
}

function textFor(node: CircuitNode): LocalizedText {
  switch (node.kind) {
    case 'input': return { ru: 'Вход: значение приходит снаружи схемы. На шаге «Симуляция» его задаёте вы.', en: 'Input: the value comes from outside. You set it yourself in the Simulate step.' }
    case 'output': return { ru: 'Выход: результат, который схема отдаёт наружу.', en: 'Output: a result the circuit hands to the outside.' }
    case 'port': return node.pin === 'input'
      ? { ru: 'Вход блока: сюда приходит сигнал от внешней схемы.', en: 'Block input: a signal arrives here from the surrounding circuit.' }
      : { ru: 'Выход блока: этот сигнал уходит во внешнюю схему.', en: 'Block output: this signal leaves for the surrounding circuit.' }
    case 'register': return { ru: `Регистр на ${node.ports[0].width} бит, ячейка памяти. По фронту такта запоминает вход D и держит его на выходе Q до следующего такта.`, en: `A ${node.ports[0].width}-bit register: a memory cell. On the clock edge it captures input D and holds it at output Q until the next edge.` }
    case 'memory': return { ru: `Память: ${node.memory!.depth} ячеек по ${node.memory!.width} бит. Чтение мгновенное по адресу, запись по фронту такта, когда we = 1.`, en: `Memory: ${node.memory!.depth} words of ${node.memory!.width} bits. Reads are immediate; writes happen on the clock edge when we = 1.` }
    case 'mux': return node.cases!.length > 1
      ? { ru: 'Переключатель с несколькими входами. Значение sel решает, какой вход пройдёт на выход. Так выглядит case в железе.', en: 'A switch with many inputs. The value of sel decides which one reaches the output. This is what case looks like in hardware.' }
      : { ru: 'Мультиплексор: выбирает один из двух входов по сигналу sel. Так выглядит if/else в железе.', en: 'Multiplexer: picks one of two inputs using sel. This is what if/else looks like in hardware.' }
    case 'concat': return { ru: 'Объединение шин: несколько проводов собраны в одну шину. Логики здесь нет.', en: 'Bus join: several wires gathered into one bus. There is no logic here.' }
    case 'error': return { ru: 'Этот фрагмент кода не удалось превратить в схему. Исправьте ошибку в указанной строке.', en: 'This piece of code could not be turned into a circuit. Fix the error on the given line.' }
    case 'op': return operations[node.op!]
    default: return { ru: 'Часть шины.', en: 'Part of a bus.' }
  }
}
