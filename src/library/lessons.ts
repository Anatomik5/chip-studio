import type { LocalizedText } from '../types/netlist'

/** A two-minute exercise. The starter code compiles but fails `tests`; `solution` passes them. */
export interface Lesson { id: string; title: LocalizedText; idea: LocalizedText[]; task: LocalizedText; starter: string; solution: string; tests: string }

const lesson = (base: Omit<Lesson, 'solution'>, fix: [string, string]): Lesson => ({ ...base, solution: base.starter.replace(fix[0], fix[1]) })

export const lessons: Lesson[] = [
  lesson({
    id: 'wires', title: { ru: 'Провода', en: 'Wires' },
    idea: [
      { ru: 'Verilog описывает не список команд, а схему. `module` — это коробочка с входами `input` и выходами `output`.', en: 'Verilog does not list commands; it describes a circuit. A `module` is a box with inputs (`input`) and outputs (`output`).' },
      { ru: '`assign` — постоянное соединение. `&` значит И, `|` — ИЛИ, `~` — НЕ. Меняется вход, и сразу меняется выход.', en: '`assign` is a permanent connection. `&` means AND, `|` means OR, `~` means NOT. When an input changes, the output follows at once.' },
    ],
    task: { ru: 'Свет должен гореть, если включён хотя бы один из двух выключателей. Сейчас нужны оба. Исправьте один знак.', en: 'The lamp should be on when at least one of the two switches is on. Right now it needs both. Change one symbol.' },
    starter: 'module lamp(\n  input  left,\n  input  right,\n  output light\n);\n  assign light = left & right;\nendmodule\n',
    tests: 'test a\nleft=0 right=0\nexpect light=0\nleft=1 right=0\nexpect light=1\nleft=0 right=1\nexpect light=1\nleft=1 right=1\nexpect light=1',
  }, ['left & right', 'left | right']),
  lesson({
    id: 'buses', title: { ru: 'Числа и ширина', en: 'Numbers and width' },
    idea: [
      { ru: 'Один провод передаёт 0 или 1. Для чисел берут несколько: `[3:0]` — это 4 провода, числа от 0 до 15.', en: 'One wire carries 0 or 1. Numbers need several: `[3:0]` is 4 wires, for numbers from 0 to 15.' },
      { ru: 'Если результат не помещается, старшие биты просто пропадают: в 4 битах 15 + 1 = 0.', en: 'If a result does not fit, the upper bits simply vanish: in 4 bits, 15 + 1 = 0.' },
    ],
    task: { ru: 'Сумма двух 4-битных чисел может дойти до 30. Сделайте выход `sum` шириной 5 бит.', en: 'The sum of two 4-bit numbers can reach 30. Make the output `sum` 5 bits wide.' },
    starter: 'module adder(\n  input  [3:0] a,\n  input  [3:0] b,\n  output [3:0] sum\n);\n  assign sum = a + b;\nendmodule\n',
    tests: 'test a\na=2 b=3\nexpect sum=5\na=15 b=15\nexpect sum=30',
  }, ['output [3:0]', 'output [4:0]']),
  lesson({
    id: 'choice', title: { ru: 'Выбор', en: 'Choosing' },
    idea: [
      { ru: 'Внутри `always @(*)` можно писать `if` и `else`. В железе есть обе ветки сразу, а переключатель пропускает нужную.', en: 'Inside `always @(*)` you can write `if` and `else`. Both branches exist in hardware at once, and a switch lets one through.' },
      { ru: 'Сигнал, который задают внутри `always`, объявляют как `reg`. Значение нужно задать на каждом пути, иначе схеме придётся что-то запоминать.', en: 'A signal assigned inside `always` is declared as `reg`. Give it a value on every path, or the circuit would have to remember something.' },
    ],
    task: { ru: 'Схема должна выдавать большее из двух чисел, но строка `else` написана неверно. Исправьте её.', en: 'The circuit should output the larger of two numbers, but the `else` line is wrong. Fix it.' },
    starter: 'module bigger(\n  input      [3:0] a,\n  input      [3:0] b,\n  output reg [3:0] result\n);\n  always @(*) begin\n    if (a > b) result = a;\n    else       result = 0;\n  end\nendmodule\n',
    tests: 'test a\na=9 b=4\nexpect result=9\na=3 b=12\nexpect result=12\na=7 b=7\nexpect result=7',
  }, ['result = 0;', 'result = b;']),
  lesson({
    id: 'clock', title: { ru: 'Такт и память', en: 'Clock and memory' },
    idea: [
      { ru: 'Чтобы помнить, нужен регистр. Он меняется только в момент такта: `always @(posedge clk)`. Между тактами значение стоит на месте.', en: 'To remember, a circuit needs a register. It changes only at the clock edge: `always @(posedge clk)`. Between edges it holds still.' },
      { ru: 'В таком блоке пишут `<=`: все регистры обновляются одновременно.', en: 'In such a block use `<=`: all registers update at the same moment.' },
    ],
    task: { ru: 'Счётчик всегда остаётся на нуле. Пусть с каждым тактом он растёт на 1.', en: 'This counter always stays at zero. Make it grow by 1 on every clock cycle.' },
    starter: "module counter(\n  input            clk,\n  input            reset,\n  output reg [3:0] count\n);\n  always @(posedge clk) begin\n    if (reset) count <= 4'd0;\n    else       count <= count;\n  end\nendmodule\n",
    tests: 'test a\nclock\nexpect count=1\nclock 4\nexpect count=5\nreset=1\nclock\nexpect count=0',
  }, ['count <= count;', "count <= count + 4'd1;"]),
  lesson({
    id: 'modules', title: { ru: 'Собираем из блоков', en: 'Building from blocks' },
    idea: [
      { ru: 'Большие схемы собирают из маленьких. `inverter u1(.in(a), .out(b));` ставит внутрь готовый блок: после точки имя его порта, в скобках ваш провод.', en: 'Large circuits are made of small ones. `inverter u1(.in(a), .out(b));` places a ready block inside: after the dot is its port, in brackets is your wire.' },
      { ru: 'Модули обычно лежат в разных файлах, например `inverter.v` и `top.v`. Программа соединит их сама, порядок файлов не важен.', en: 'Modules usually live in separate files, such as `inverter.v` and `top.v`. The app links them; the order of files does not matter.' },
    ],
    task: { ru: 'Два инвертора подряд должны вернуть исходный сигнал. Второй подключён не к тому проводу: подайте на вход `u2` провод `middle`.', en: 'Two inverters in a row should give the original signal back. The second one is wired wrongly: feed `middle` into `u2`.' },
    starter: 'module inverter(input in, output out);\n  assign out = ~in;\nendmodule\n\nmodule top(input a, output y);\n  wire middle;\n  inverter u1(.in(a), .out(middle));\n  inverter u2(.in(a), .out(y));\nendmodule\n',
    tests: 'test a\na=0\nexpect y=0\na=1\nexpect y=1',
  }, ['u2(.in(a)', 'u2(.in(middle)']),
]
