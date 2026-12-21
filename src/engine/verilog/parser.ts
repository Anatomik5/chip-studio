import type { LocalizedText, SourceSpan } from '../../types/netlist'
import type { Body, CaseArm, Connection, Declaration, Expr, FunctionAst, Generate, GenerateBlock, ModuleAst, Range, SensitivityItem, Stmt } from './ast'
import { at as lineNo, joinSpans, Reporter, tokenize, type Token } from './lexer'

class SyntaxProblem extends Error { constructor(readonly span: SourceSpan) { super('syntax') } }

const binaryLevels = [['||'], ['&&'], ['|', '~|'], ['^', '~^', '^~'], ['&', '~&'], ['==', '!=', '===', '!=='], ['<', '<=', '>', '>='], ['<<', '>>', '<<<', '>>>'], ['+', '-'], ['*', '/', '%'], ['**']]
const unarySymbols = ['!', '~', '-', '+', '&', '|', '^', '~&', '~|', '~^', '^~']
const itemStarts = new Set(['assign', 'always', 'always_ff', 'always_comb', 'always_latch', 'initial', 'wire', 'reg', 'logic', 'integer', 'input', 'output', 'inout', 'parameter', 'localparam', 'endmodule', 'module', 'generate', 'endgenerate', 'genvar', 'function', 'task'])
const unsupportedItems: Record<string, LocalizedText> = {
  task: { ru: 'Задачи (task)', en: 'Tasks' },
  typedef: { ru: 'typedef', en: 'typedef' }, enum: { ru: 'enum', en: 'enum' }, struct: { ru: 'struct', en: 'struct' },
  inout: { ru: 'Двунаправленные порты inout', en: 'inout ports' }, always_latch: { ru: 'always_latch', en: 'always_latch' },
}
const closers: Record<string, string> = { task: 'endtask' }
const emptyBody = (): Body => ({ params: [], declarations: [], assigns: [], always: [], initial: [], instances: [], generates: [], errors: [] })

/** Recursive-descent parser for the synthesizable subset. Recovers after errors so that several are reported at once. */
export function parseVerilog(source: string, report: Reporter, tokens = tokenize(source, report)): ModuleAst[] {
  let at = 0
  let current: ModuleAst | undefined
  const peek = (offset = 0) => tokens[Math.min(at + offset, tokens.length - 1)]
  const previous = () => tokens[Math.max(0, at - 1)]
  const is = (text: string, offset = 0) => { const t = peek(offset); return (t.type === 'sym' || t.type === 'kw') && t.text === text }
  const atEnd = () => peek().type === 'eof'
  const next = () => tokens[at < tokens.length - 1 ? at++ : at]
  const accept = (text: string) => is(text) ? next() : undefined
  const spanFrom = (start: Token) => joinSpans(start.span, previous().span)
  const show = (t: Token) => t.type === 'eof' ? { ru: 'конец файла', en: 'end of file' } : { ru: `«${t.text}»`, en: `"${t.text}"` }
  const textOf = (span: SourceSpan) => source.slice(span.from, span.to)

  const fail = (message: LocalizedText, hint?: LocalizedText, span = peek().span): never => {
    report.add('error', 'syntax', span, message, hint)
    throw new SyntaxProblem(span)
  }
  const expect = (text: string, ru: string, en: string): Token => {
    if (is(text)) return next()
    const got = show(peek())
    return fail({ ru: `Ожидалось «${text}» ${ru}, а встретилось ${got.ru}.`, en: `Expected "${text}" ${en}, found ${got.en}.` })
  }
  /** A missing semicolon is reported where it belongs (end of the previous token) and does not derail the parser. */
  const semicolon = () => {
    if (accept(';')) return
    const p = previous().span
    if (peek().type === 'sym' && !is('{') && !is('@')) {
      const got = show(peek())
      fail({ ru: `Неожиданное ${got.ru} в выражении.`, en: `Unexpected ${got.en} in the expression.` }, { ru: 'Проверьте скобки и операторы в этой строке.', en: 'Check the brackets and operators on this line.' })
    }
    report.add('error', 'missing-semicolon', { from: Math.max(p.from, p.to - 1), to: p.to, line: p.endLine, endLine: p.endLine },
      { ru: `В конце строки ${lineNo(p.endLine)} пропущена точка с запятой «;».`, en: `Missing ";" at the end of line ${lineNo(p.endLine)}.` },
      { ru: 'Каждое присваивание и объявление в Verilog заканчивается «;».', en: 'Every Verilog statement and declaration ends with ";".' })
  }
  const identifier = (ru: string, en: string): Token => {
    if (peek().type === 'id') return next()
    const got = show(peek())
    return fail({ ru: `Ожидалось ${ru}, а встретилось ${got.ru}.`, en: `Expected ${en}, found ${got.en}.` },
      peek().type === 'kw' ? { ru: `«${peek().text}» — зарезервированное слово, его нельзя использовать как имя.`, en: `"${peek().text}" is a reserved word and cannot be a name.` } : undefined)
  }
  const signalName = () => identifier('имя сигнала', 'a signal name')

  // ---------- expressions ----------
  const expression = (): Expr => {
    const start = peek(), cond = binary(0)
    if (!accept('?')) return cond
    const yes = expression()
    expect(':', 'в условном выражении ? :', 'in the ? : expression')
    const no = expression()
    return { kind: 'ternary', cond, yes, no, span: spanFrom(start) }
  }
  const list = (): Expr[] => { const items = [expression()]; while (accept(',')) items.push(expression()); return items }
  const binary = (level: number): Expr => {
    if (level === binaryLevels.length) return unary()
    const start = peek()
    let left = binary(level + 1)
    while (peek().type === 'sym' && binaryLevels[level].includes(peek().text)) {
      const op = next().text, right = binary(level + 1)
      left = { kind: 'binary', op, left, right, span: spanFrom(start) }
    }
    return left
  }
  const unary = (): Expr => {
    const start = peek()
    if (start.type !== 'sym' || !unarySymbols.includes(start.text)) return primary()
    next()
    const arg = unary()
    return { kind: 'unary', op: start.text, arg, span: spanFrom(start) }
  }
  const primary = (): Expr => {
    const start = peek()
    if (start.type === 'num') { next(); return { kind: 'num', num: start.num!, span: start.span } }
    if (start.type === 'str') return fail({ ru: 'Строки в выражениях не поддерживаются.', en: 'Strings are not supported in expressions.' })
    if (start.type === 'sys') {
      next()
      let args: Expr[] = []
      if (accept('(')) {
        if (peek().type === 'str') { while (!atEnd() && !is(';')) next(); return { kind: 'call', name: start.text, args, span: spanFrom(start) } }
        if (!is(')')) args = list()
        expect(')', 'после аргументов', 'after the arguments')
      }
      return { kind: 'call', name: start.text, args, span: spanFrom(start) }
    }
    if (accept('(')) {
      const inner = expression()
      expect(')', '— скобка не закрыта', 'to close the parenthesis')
      return { ...inner, span: spanFrom(start) }
    }
    if (accept('{')) {
      const first = expression()
      if (accept('{')) {
        const parts = list()
        expect('}', 'в повторении {n{...}}', 'in the {n{...}} replication')
        expect('}', 'в повторении {n{...}}', 'in the {n{...}} replication')
        return selects({ kind: 'repeat', count: first, parts, span: spanFrom(start) }, start)
      }
      const parts = [first]
      while (accept(',')) parts.push(expression())
      expect('}', 'в конце объединения {a, b}', 'to close the {a, b} concatenation')
      return selects({ kind: 'concat', parts, span: spanFrom(start) }, start)
    }
    if (start.type === 'id') {
      next()
      if (accept('(')) {
        const args = list()
        expect(')', 'после аргументов функции', 'after the function arguments')
        return { kind: 'call', name: start.text, args, span: spanFrom(start) }
      }
      return selects({ kind: 'id', name: start.text, span: start.span }, start)
    }
    const got = show(start)
    return fail({ ru: `Ожидалось значение или имя сигнала, а встретилось ${got.ru}.`, en: `Expected a value or signal name, found ${got.en}.` })
  }
  const selects = (base: Expr, start: Token): Expr => {
    while (accept('[')) {
      const first = expression()
      if (accept(':')) {
        const lsb = expression()
        expect(']', 'в конце диапазона бит', 'to close the bit range')
        base = { kind: 'range', base, msb: first, lsb, span: spanFrom(start) }
      } else if (is('+:') || is('-:')) {
        const down = next().text === '-:', width = expression()
        expect(']', 'в конце диапазона бит', 'to close the bit range')
        base = { kind: 'part', base, start: first, width, down, span: spanFrom(start) }
      } else {
        expect(']', 'в конце индекса', 'to close the index')
        base = { kind: 'index', base, index: first, span: spanFrom(start) }
      }
    }
    return base
  }
  const lvalue = (): Expr => {
    const start = peek()
    if (accept('{')) {
      const parts = [lvalue()]
      while (accept(',')) parts.push(lvalue())
      expect('}', 'в левой части присваивания', 'on the left-hand side')
      return { kind: 'concat', parts, span: spanFrom(start) }
    }
    const name = signalName()
    return selects({ kind: 'id', name: name.text, span: name.span }, start)
  }

  // ---------- statements ----------
  const rejectDelay = () => {
    if (is('#')) fail({ ru: 'Задержка # работает только в тестбенче, в железо она не превращается.', en: 'A # delay only works in a testbench; it cannot become hardware.' },
      { ru: 'Уберите задержку. Входные воздействия и проверки задаются на шаге «Проверка».', en: 'Remove the delay. Stimulus and checks belong in the Verify step.' })
  }
  const simpleAssign = (): Stmt => {
    const start = peek(), target = lvalue()
    const compound = ['++', '--', '+=', '-='].find(s => is(s))
    if (compound) {
      next()
      const right: Expr = compound.length === 2 && compound[1] === '=' ? expression() : { kind: 'num', num: { value: 1n, unknown: 0n, signed: true }, span: previous().span }
      return { kind: 'assign', target, value: { kind: 'binary', op: compound[0], left: target, right, span: spanFrom(start) }, blocking: true, span: spanFrom(start) }
    }
    if (!is('=') && !is('<=')) {
      const got = show(peek()), name = textOf(target.span)
      fail({ ru: `После «${name}» ожидалось «=» или «<=», а встретилось ${got.ru}.`, en: `Expected "=" or "<=" after "${name}", found ${got.en}.` })
    }
    const blocking = next().text === '='
    rejectDelay()
    const value = expression()
    return { kind: 'assign', target, value, blocking, span: spanFrom(start) }
  }
  const blockBody = (start: Token): Stmt => {
    if (accept(':')) identifier('имя блока', 'a block name')
    const body: Stmt[] = []
    while (!is('end')) {
      if (atEnd() || ['endmodule', 'always', 'assign', 'module', 'endcase'].some(k => is(k))) {
        const got = show(peek())
        report.add('error', 'missing-end', start.span, { ru: `Блок begin на строке ${lineNo(start.span.line)} не закрыт словом end (дошли до ${got.ru}).`, en: `The begin on line ${lineNo(start.span.line)} has no matching end (reached ${got.en}).` },
          { ru: 'Добавьте end: каждому begin нужна пара.', en: 'Add an end: every begin needs one.' })
        return { kind: 'block', body, span: spanFrom(start) }
      }
      const before = at
      try { body.push(statement()) } catch (error) {
        if (!(error instanceof SyntaxProblem)) throw error
        current?.errors.push(error.span)
        while (!atEnd() && !['end', 'endmodule', 'always', 'assign', ';'].some(k => is(k))) next()
        accept(';')
        if (at === before && !is('end') && !is('endmodule')) next()
      }
    }
    next()
    if (is(':') && peek(1).type === 'id') { next(); next() }
    return { kind: 'block', body, span: spanFrom(start) }
  }
  const caseBody = (start: Token, casez: boolean): Stmt => {
    expect('(', 'после case', 'after case')
    const subject = expression()
    expect(')', 'после выражения case', 'after the case expression')
    const arms: CaseArm[] = []
    let fallback: Stmt | undefined
    while (!is('endcase')) {
      if (atEnd() || is('endmodule') || is('end')) {
        report.add('error', 'missing-end', start.span, { ru: `case на строке ${lineNo(start.span.line)} не закрыт словом endcase.`, en: `The case on line ${lineNo(start.span.line)} has no matching endcase.` }, { ru: 'Добавьте endcase после последнего варианта.', en: 'Add endcase after the last arm.' })
        return { kind: 'case', casez, subject, arms, fallback, span: spanFrom(start) }
      }
      const armStart = peek()
      if (accept('default')) { accept(':'); fallback = statement(); continue }
      const labels = list()
      expect(':', 'после значения варианта case', 'after the case label')
      arms.push({ labels, body: statement(), span: spanFrom(armStart) })
    }
    next()
    return { kind: 'case', casez, subject, arms, fallback, span: spanFrom(start) }
  }
  const statement = (): Stmt => {
    if (accept('unique') || accept('priority')) return statement()
    const start = peek()
    if (accept(';')) return { kind: 'empty', span: start.span }
    if (accept('begin')) return blockBody(start)
    if (accept('if')) {
      expect('(', 'после if', 'after if')
      const cond = expression()
      expect(')', 'после условия if', 'after the if condition')
      const yes = statement(), no = accept('else') ? statement() : undefined
      return { kind: 'if', cond, yes, no, span: spanFrom(start) }
    }
    if (is('case') || is('casez') || is('casex')) return caseBody(start, next().text !== 'case')
    if (accept('for')) {
      expect('(', 'после for', 'after for')
      if (!accept('int')) accept('integer')
      const init = simpleAssign()
      expect(';', 'в цикле for', 'in the for loop')
      const cond = expression()
      expect(';', 'в цикле for', 'in the for loop')
      const step = simpleAssign()
      expect(')', 'в цикле for', 'in the for loop')
      const body = statement(), variable = init.kind === 'assign' && init.target.kind === 'id' ? init.target.name : ''
      return { kind: 'for', variable, init, cond, step, body, span: spanFrom(start) }
    }
    if (start.type === 'sys' && (start.text === '$readmemh' || start.text === '$readmemb')) {
      next()
      expect('(', 'после $readmemh', 'after $readmemh')
      const file = peek()
      if (file.type !== 'str') fail({ ru: 'Нужно имя файла в кавычках.', en: 'A file name in quotes is needed.' })
      next()
      expect(',', 'после имени файла', 'after the file name')
      const memory = signalName()
      while (!atEnd() && !is(')')) next() // optional address range: the whole memory is always filled
      expect(')', 'в конце $readmemh', 'to close $readmemh')
      semicolon()
      return { kind: 'readmem', file: file.text.slice(1, -1), hex: start.text === '$readmemh', memory: memory.text, span: spanFrom(start) }
    }
    if (start.type === 'sys') {
      primary()
      semicolon()
      report.add('info', 'system-task', start.span, { ru: `${start.text} не влияет на схему и пропускается.`, en: `${start.text} has no effect on hardware and is skipped.` })
      return { kind: 'empty', span: spanFrom(start) }
    }
    rejectDelay()
    if (['while', 'repeat', 'forever', 'wait', '@'].some(k => is(k))) fail({ ru: `«${start.text}» внутри блока не превращается в схему.`, en: `"${start.text}" inside a block cannot be turned into hardware.` },
      { ru: 'Используйте регистр-счётчик и один always @(posedge clk).', en: 'Use a counter register in a single always @(posedge clk).' })
    const result = simpleAssign()
    semicolon()
    return { ...result, span: spanFrom(start) }
  }

  // ---------- modules ----------
  const optionalRange = (): Range | undefined => {
    if (!accept('[')) return undefined
    const msb = expression()
    expect(':', 'в ширине шины [старший:младший]', 'in the bus width [msb:lsb]')
    const lsb = expression()
    expect(']', 'в ширине шины', 'to close the bus width')
    return { msb, lsb }
  }
  const declare = (module: Body, declaration: Declaration) => {
    const existing = module.declarations.find(d => d.name === declaration.name)
    if (!existing) { module.declarations.push(declaration); return }
    if (existing.direction && !declaration.direction && existing.net === 'wire' && !existing.init) { // output x; reg x;
      existing.net = declaration.net
      existing.range ??= declaration.range
      return
    }
    report.add('error', 'redeclared', declaration.span, { ru: `Сигнал ${declaration.name} уже объявлен на строке ${lineNo(existing.span.line)}.`, en: `Signal ${declaration.name} is already declared on line ${lineNo(existing.span.line)}.` },
      { ru: 'Удалите повторное объявление или выберите другое имя.', en: 'Remove the duplicate or pick another name.' }, { related: [existing.span] })
  }
  const declarationHead = () => {
    let direction: 'input' | 'output' | undefined, net: Declaration['net'] = 'wire'
    if (is('inout')) fail({ ru: 'Двунаправленные порты inout не поддерживаются.', en: 'inout ports are not supported.' })
    if (accept('input')) direction = 'input'
    else if (accept('output')) direction = 'output'
    if (accept('wire')) net = 'wire'
    else if (accept('reg')) net = 'reg'
    else if (accept('logic') || accept('bit')) net = 'logic'
    else if (accept('integer') || accept('int')) net = 'integer'
    const signed = !!accept('signed') || net === 'integer'
    accept('unsigned')
    return { direction, net, signed, range: optionalRange() }
  }
  const parameters = (module: Body, local: boolean, inHeader: boolean) => {
    do {
      if (inHeader) { if (accept('localparam')) local = true; else accept('parameter') }
      for (const type of ['integer', 'int', 'logic', 'bit', 'signed']) accept(type)
      const range = optionalRange(), name = identifier('имя параметра', 'a parameter name')
      expect('=', 'после имени параметра', 'after the parameter name')
      module.params.push({ name: name.text, local, range, value: expression(), span: spanFrom(name) })
    } while (accept(','))
  }
  const connections = (): Connection[] => {
    const result: Connection[] = []
    expect('(', 'в списке подключений', 'in the connection list')
    if (!is(')')) do {
      const start = peek()
      if (!accept('.')) { result.push({ value: expression(), span: spanFrom(start) }); continue }
      if (is('*')) fail({ ru: 'Подключение .* не поддерживается.', en: 'The .* connection is not supported.' }, { ru: 'Перечислите порты явно: .имя(сигнал).', en: 'List the ports explicitly: .name(signal).' })
      const name = identifier('имя порта', 'a port name')
      let value: Expr | undefined = { kind: 'id', name: name.text, span: name.span }
      if (accept('(')) {
        value = is(')') ? undefined : expression()
        expect(')', 'после подключения порта', 'after the port connection')
      }
      result.push({ name: name.text, value, span: spanFrom(start) })
    } while (accept(','))
    expect(')', 'в конце списка подключений', 'to close the connection list')
    return result
  }
  const sensitivity = (): SensitivityItem[] | '*' => {
    if (!accept('@')) {
      rejectDelay()
      fail({ ru: 'После always нужен список событий @(...).', en: 'always needs an event list @(...).' }, { ru: 'Для логики: always @(*). Для регистров: always @(posedge clk).', en: 'For logic: always @(*). For registers: always @(posedge clk).' })
    }
    if (accept('*')) return '*'
    expect('(', 'после @', 'after @')
    if (accept('*')) { expect(')', 'в конце списка событий', 'to close the event list'); return '*' }
    const items: SensitivityItem[] = []
    do {
      const from = peek(), edge = accept('posedge') ? 'posedge' as const : accept('negedge') ? 'negedge' as const : undefined, name = signalName()
      selects({ kind: 'id', name: name.text, span: name.span }, name)
      items.push({ edge, name: name.text, span: spanFrom(from) })
    } while (accept('or') || accept(','))
    expect(')', 'в конце списка событий', 'to close the event list')
    return items
  }
  const declarationItem = (module: Body) => {
    const head = declarationHead()
    do {
      const name = signalName(), array = optionalRange(), init = accept('=') ? expression() : undefined
      if (is('[')) fail({ ru: 'Многомерные массивы не поддерживаются.', en: 'Multi-dimensional arrays are not supported.' })
      declare(module, { ...head, name: name.text, array, init, span: spanFrom(name) })
    } while (accept(','))
    semicolon()
  }
  /** `function [7:0] name(input [7:0] a); ... endfunction`, also with the inputs declared in the body. */
  const functionItem = (): FunctionAst => {
    const start = next()
    accept('automatic')
    const integer = !!(accept('integer') ?? accept('int'))
    for (const type of ['logic', 'reg', 'bit']) accept(type)
    const signed = !!accept('signed') || integer, range = optionalRange(), name = identifier('имя функции', 'a function name'), scratch = emptyBody(), inputs: Declaration[] = [], locals: Declaration[] = []
    const argument = (head: ReturnType<typeof declarationHead>) => { const arg = signalName(); inputs.push({ ...head, direction: undefined, net: head.net === 'integer' ? 'integer' : 'reg', name: arg.text, span: arg.span }) }
    if (accept('(')) {
      let head: ReturnType<typeof declarationHead> | undefined
      if (!is(')')) do { if (is('input') || is('logic') || is('reg')) head = declarationHead(); if (head) argument(head); else fail({ ru: 'Перед аргументом функции нужно слово input.', en: 'A function argument needs the word input.' }) } while (accept(','))
      expect(')', 'в конце аргументов функции', 'to close the function arguments')
    }
    semicolon()
    while (['input', 'reg', 'logic', 'integer', 'int', 'bit'].some(k => is(k))) {
      if (is('input')) { const head = declarationHead(); do argument(head); while (accept(',')); semicolon(); continue }
      declarationItem(scratch)
    }
    for (const d of scratch.declarations) locals.push(d)
    const body: Stmt[] = []
    while (!is('endfunction')) { if (atEnd() || is('endmodule')) fail({ ru: `Функция ${name.text} не закрыта словом endfunction.`, en: `Function ${name.text} has no endfunction.` }, undefined, name.span); body.push(statement()) }
    next()
    if (accept(':')) next()
    return { name: name.text, signed, integer, range, inputs, locals, body: { kind: 'block', body, span: start.span }, span: name.span }
  }
  const generateBlock = (): GenerateBlock => {
    const body = emptyBody(), start = peek(), first = is('begin') ? 1 : 0
    if (peek(first).type === 'id' && (is('=', first + 1) || is('<=', first + 1))) fail({ ru: 'if, for и case с присваиваниями должны стоять внутри always.', en: 'if, for and case with assignments must be inside an always block.' }, { ru: 'Для логики: always @(*) begin ... end. Для регистров: always @(posedge clk) begin ... end.', en: 'For logic: always @(*) begin ... end. For registers: always @(posedge clk) begin ... end.' })
    if (!accept('begin')) { item(body); return { body } }
    const label = accept(':') ? identifier('имя блока', 'a block name').text : undefined
    while (!is('end')) {
      if (atEnd() || is('endmodule') || is('endgenerate')) fail({ ru: 'Блок begin внутри generate не закрыт словом end.', en: 'The begin inside generate has no matching end.' }, undefined, start.span)
      item(body)
    }
    next()
    if (accept(':')) next()
    return { label, body }
  }
  const generateItem = (): Generate => {
    const start = next()
    if (start.text === 'for') {
      expect('(', 'после for', 'after for')
      if (!accept('genvar')) if (!accept('int')) accept('integer')
      const init = simpleAssign()
      expect(';', 'в цикле for', 'in the for loop')
      const cond = expression()
      expect(';', 'в цикле for', 'in the for loop')
      const step = simpleAssign()
      expect(')', 'в цикле for', 'in the for loop')
      if (init.kind !== 'assign' || init.target.kind !== 'id' || step.kind !== 'assign') return fail({ ru: 'Цикл generate должен иметь вид for (i = 0; i < N; i = i + 1).', en: 'A generate loop must look like for (i = 0; i < N; i = i + 1).' }, undefined, start.span)
      return { kind: 'for', variable: init.target.name, init: init.value, cond, step: step.value, block: generateBlock(), span: start.span }
    }
    expect('(', `после ${start.text}`, `after ${start.text}`)
    const subject = expression()
    expect(')', 'после условия', 'after the condition')
    if (start.text === 'if') { const yes = generateBlock(); return { kind: 'if', cond: subject, yes, no: accept('else') ? generateBlock() : undefined, span: start.span } }
    const arms: { labels: Expr[]; block: GenerateBlock }[] = []
    let fallback: GenerateBlock | undefined
    while (!accept('endcase')) {
      if (atEnd() || is('endmodule')) fail({ ru: 'case внутри generate не закрыт словом endcase.', en: 'The case inside generate has no endcase.' }, undefined, start.span)
      if (accept('default')) { accept(':'); fallback = generateBlock(); continue }
      const labels = list()
      expect(':', 'после значения варианта case', 'after the case label')
      arms.push({ labels, block: generateBlock() })
    }
    return { kind: 'case', subject, arms, fallback, span: start.span }
  }
  const item = (module: Body) => {
    const start = peek()
    if (accept(';') || accept('generate') || accept('endgenerate')) return
    if (accept('genvar')) { do identifier('имя genvar', 'a genvar name'); while (accept(',')); semicolon(); return }
    if (is('function')) { current!.functions.push(functionItem()); return }
    if (is('for') || is('if') || is('case')) {
      // `if` and `case` are legal here only for build-time choices, so a mistake gets the usual advice.
      module.generates.push(generateItem())
      return
    }
    if (start.type === 'kw' && unsupportedItems[start.text]) {
      const what = unsupportedItems[start.text], closer = closers[start.text]
      report.add('error', 'unsupported', start.span, { ru: `${what.ru}: пока не поддерживается.`, en: `${what.en}: not supported yet.` },
        { ru: 'Список поддерживаемых конструкций — в docs/VERILOG_SUPPORT.md.', en: 'See docs/VERILOG_SUPPORT.md for the supported subset.' })
      next()
      if (!closer) throw new SyntaxProblem(start.span)
      while (!atEnd() && !is('endmodule') && !accept(closer)) next()
      module.errors.push(spanFrom(start))
      return
    }
    if (is('parameter') || is('localparam')) { parameters(module, next().text === 'localparam', false); semicolon(); return }
    if (['input', 'output', 'wire', 'reg', 'logic', 'bit', 'integer', 'int'].some(k => is(k))) { declarationItem(module); return }
    if (accept('assign')) {
      rejectDelay()
      do {
        const from = peek(), target = lvalue()
        expect('=', 'в assign', 'in the assign')
        module.assigns.push({ target, value: expression(), span: spanFrom(from) })
      } while (accept(','))
      semicolon()
      return
    }
    if (is('always') || is('always_ff') || is('always_comb')) {
      const events = next().text === 'always_comb' ? '*' : sensitivity()
      module.always.push({ sensitivity: events, body: statement(), span: spanFrom(start) })
      return
    }
    if (accept('initial')) { module.initial.push({ body: statement(), span: spanFrom(start) }); return }
    if (start.type === 'id') {
      next()
      if (is('=') || is('<=') || is('[')) fail({ ru: `Присваивание «${start.text} ...» стоит вне always и без assign.`, en: `The assignment to "${start.text}" is outside always and has no assign.` }, { ru: `Добавьте assign: assign ${start.text} = ...;`, en: `Add assign: assign ${start.text} = ...;` }, start.span)
      const params = accept('#') ? connections() : []
      do {
        const name = identifier('имя экземпляра модуля', 'a module instance name'), ports = connections()
        module.instances.push({ module: start.text, name: name.text, params, ports, span: spanFrom(start) })
      } while (accept(','))
      semicolon()
      return
    }
    const got = show(start)
    fail({ ru: `Здесь не может стоять ${got.ru}.`, en: `${got.en} is not allowed here.` },
      start.text === 'if' || start.text === 'case' ? { ru: 'if и case должны находиться внутри always.', en: 'if and case must be inside an always block.' }
        : start.text === 'end' ? { ru: 'Похоже, это лишний end: проверьте пары begin/end выше.', en: 'This looks like an extra end; check the begin/end pairs above.' } : undefined)
  }
  const portList = (result: ModuleAst) => {
    let head: ReturnType<typeof declarationHead> | undefined
    do {
      if (['input', 'output', 'inout'].some(k => is(k))) head = declarationHead()
      const port = identifier('имя порта', 'a port name')
      if (is('[')) fail({ ru: 'Ширина пишется перед именем: input [3:0] a.', en: 'The width goes before the name: input [3:0] a.' })
      result.ports.push(port.text)
      if (head) declare(result, { ...head, name: port.text, span: port.span })
    } while (accept(','))
  }
  const module = (): ModuleAst => {
    const start = next(), name = peek().type === 'id' ? next() : start
    if (name === start) { const got = show(peek()); report.add('error', 'syntax', peek().span, { ru: `Ожидалось имя модуля, а встретилось ${got.ru}.`, en: `Expected a module name, found ${got.en}.` }) }
    const result: ModuleAst = { ...emptyBody(), name: name.text, nameSpan: name.span, ports: [], functions: [], span: start.span }
    current = result
    const recover = (error: unknown) => {
      if (!(error instanceof SyntaxProblem)) throw error
      result.errors.push(error.span)
      while (!atEnd() && !(peek().type === 'kw' && itemStarts.has(peek().text))) if (next().text === ';') break
    }
    try {
      if (accept('#')) {
        expect('(', 'в списке параметров', 'in the parameter list')
        if (!is(')')) parameters(result, false, true)
        expect(')', 'в конце списка параметров', 'to close the parameter list')
      }
      if (accept('(')) {
        if (!is(')')) portList(result)
        expect(')', 'в конце списка портов', 'to close the port list')
      }
      semicolon()
    } catch (error) { recover(error) }
    while (!is('endmodule')) {
      if (atEnd() || is('module')) {
        report.add('error', 'missing-end', name.span, { ru: `Модуль ${name.text} не закрыт словом endmodule.`, en: `Module ${name.text} has no endmodule.` }, { ru: 'Добавьте endmodule в конце модуля.', en: 'Add endmodule at the end of the module.' })
        result.span = spanFrom(start)
        return result
      }
      const before = at
      try { item(result) } catch (error) { recover(error); if (at === before) next() }
    }
    next()
    result.span = spanFrom(start)
    return result
  }

  const modules: ModuleAst[] = []
  while (!atEnd()) {
    if (is('module')) {
      const parsed = module(), twin = modules.find(m => m.name === parsed.name)
      if (twin) report.add('error', 'redeclared', parsed.nameSpan, { ru: `Модуль ${parsed.name} объявлен дважды.`, en: `Module ${parsed.name} is declared twice.` }, undefined, { related: [twin.nameSpan] })
      else modules.push(parsed)
      continue
    }
    const got = show(peek())
    report.add('error', 'syntax', peek().span, { ru: `Код вне модуля: ${got.ru}.`, en: `Code outside a module: ${got.en}.` }, { ru: 'Всё описание схемы должно быть между module и endmodule.', en: 'Everything must be between module and endmodule.' })
    while (!atEnd() && !is('module')) next()
  }
  return modules
}
