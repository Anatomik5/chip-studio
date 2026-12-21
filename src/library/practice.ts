import type { Topic } from '../engine/practice'

export function course(t: (ru: string, en: string) => string): Record<Topic, string[]> {
  return {
    bits: [
      t('Двоичные числа', 'Binary numbers'),
      t('В 16 битах помещается 65 536 комбинаций. В дополнительном коде −1 записывается шестнадцатью единицами. При сложении лишний бит переноса пропадает.', '16 bits give 65,536 patterns. In two’s complement, −1 is sixteen ones. Addition drops any carry beyond bit 15.'),
      t('Какое беззнаковое число покажет OUT?', 'What unsigned value will OUT show?'),
      t('LI записывает число в регистр. ADD складывает два последних регистра в первый. Найдите остаток от деления суммы 65 535 и второго числа на 65 536.', 'LI loads a constant. ADD puts the sum of its last two registers in the first. Reduce 65,535 plus the second number modulo 65,536.'),
    ],
    encoding: [
      t('Декодирование', 'Decoding'),
      t('В нашем ядре команда занимает 32 бита. Каждая шестнадцатеричная цифра обозначает четыре бита. Первые две цифры задают операцию, следующие четыре бита выбирают регистр назначения rd.', 'Our core uses 32-bit instructions. Each hex digit represents four bits. The first two digits select the operation. The next four bits select the destination register rd.'),
      t('В какой регистр запишется число? Введите номер.', 'Which register receives the value? Enter its number.'),
      t('Пропустите префикс 0x и код 01 команды LI.', 'Skip the 0x prefix and the LI opcode 01.'),
    ],
    register: [
      t('Зависимости данных', 'Data dependencies'),
      t('Регистр хранит значение между тактами. ADD сначала читает оба источника, затем записывает сумму в первый регистр. Следующая команда видит результат предыдущей.', 'A register holds data between cycles. ADD reads both sources before writing their sum into the first register. The next instruction sees the updated value.'),
      t('Что выведет программа?', 'What will the program output?'),
      t('После первого ADD в r2 лежит удвоенный r1. Сам r1 пока не изменился.', 'The first ADD doubles r1 into r2. The original r1 is still available.'),
    ],
    memory: [
      t('Адреса памяти', 'Memory addressing'),
      t('У ядра 64 слова RAM. Адрес задают шесть младших битов суммы базового регистра и смещения. ST сохраняет первый регистр, LD загружает в первый регистр. r0 всегда равен нулю.', 'RAM holds 64 words. Only the low six bits of base plus offset select a word. ST stores the first register and LD loads into it. r0 always reads zero.'),
      t('Что прочитает LD после двух записей?', 'What will LD read after both stores?'),
      t('Сравните остатки 1 и 65 при делении на 64. Какая запись последняя?', 'Compare 1 and 65 modulo 64. Which store came last?'),
    ],
    branch: [
      t('Переходы в конвейере', 'Pipeline branches'),
      t('Пока выполняется BNE, ядро уже читает OUT. Если регистры различны, BNE возвращает управление к loop. Прочитанный OUT приходится отбросить.', 'While executing BNE the core reads OUT. If the registers differ, BNE jumps to loop and discards the fetched OUT.'),
      t('Сколько раз конвейер отбросит OUT?', 'How many times will the pipeline discard OUT?'),
      t('SUB вычитает единицу. При нуле переход не выполняется.', 'SUB decrements the counter. At zero the branch falls through.'),
    ],
    throughput: [
      t('Пропускная способность', 'Throughput'),
      t('В двухступенчатом конвейере чтение следующей команды совмещено с исполнением текущей. Первый такт заполняет конвейер. HALT останавливает ядро сразу после чтения.', 'The two-stage pipeline fetches the next instruction while executing the current one. The first cycle fills the pipeline. HALT stops at decode.'),
      t('Сколько тактов пройдёт до остановки?', 'How many clocks until halt?'),
      t('Посчитайте команды без HALT и добавьте такт заполнения.', 'Count all instructions except HALT and add one fill cycle.'),
    ],
    cache: [
      t('Конфликты в кэше', 'Cache conflicts'),
      t('Модель кэша прямого отображения содержит четыре пустые строки по одному слову. Адрес слова по модулю 4 выбирает строку. Если там другое слово или пусто, возникает промах и новое слово занимает строку.', 'This direct-mapped cache starts with four empty one-word lines. Word address modulo 4 selects a line. An empty line or a different word causes a miss and the new word replaces the old one.'),
      t('Сколько промахов будет при чтении этой последовательности?', 'How many misses occur in this read sequence?'),
      t('Ведите четыре ячейки на бумаге. Адреса 0 и 4 конкурируют за одну ячейку.', 'Track four slots. Addresses 0 and 4 compete for one slot.'),
    ],
    timing: [
      t('Временной запас', 'Setup timing'),
      t('Сигнал должен успеть из одного регистра в другой до следующего фронта. При нулевом перекосе такта из периода вычитают задержку выхода, логики, трассы, время установки и неопределённость. Отрицательный запас означает нарушение.', 'Data must reach the next register before the next edge. With zero skew, subtract clock-to-Q, logic, routing, setup and uncertainty from the period. Negative slack means a violation.'),
      t('Каков запас в наносекундах с учётом знака?', 'What is the signed slack in ns?'),
      t('Сложите пять задержек. Вычтите сумму из 10.', 'Sum the five terms and subtract from 10.'),
    ],
    verification: [
      t('Проверка реализации', 'Design verification'),
      t('REF задаёт требуемую операцию. DUT — проверяемое ядро, где сложение ошибочно заменили на XOR. Найдите вход, который обнаружит ошибку. Совпадение на одном тесте ещё не доказывает корректность.', 'REF specifies the intended operation. The design under test (DUT) uses XOR instead of addition. Find an input that exposes the bug. One passing case cannot prove correctness.'),
      t('Какое наименьшее целое x от 0 до 8 даст разные результаты?', 'Which smallest integer x from 0 to 8 produces different results?'),
      t('XOR складывает биты без переносов. Найдите первое x с единицей там, где она есть у константы.', 'XOR adds bits without carry. Find the first x sharing a set bit with the constant.'),
    ],
  }
}
