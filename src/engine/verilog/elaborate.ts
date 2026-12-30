import type { Diagnostic, LocalizedText, ModuleInstance, NamedSignal, OpCode, Port, SourceSpan } from '../../types/netlist'
import { bitLength, maskFor } from '../../types/netlist'
import { toSigned } from '../ops'
import { assemble } from '../rv32'
import { isData, type SourceFile } from '../files'
import type { Always, Body, Connection, Declaration, Expr, FunctionAst, Generate, GenerateBlock, ModuleAst, Stmt } from './ast'
import { Builder, type DraftNode, type Ref } from './builder'
import type { Reporter } from './lexer'

export const MAX_WIDTH = 256
export const MAX_DEPTH = 4096
const MAX_LOOP = 1024
const MAX_NODES = 20000

interface Driver { low: number; width: number; ref: Ref; span: SourceSpan }
export interface Signal {
  name: string; hier: string; path: string; declaration: Declaration; width: number; msb: number; lsb: number; signed: boolean
  memory?: { node: DraftNode; low: number; depth: number; reads: Map<string, Ref> }
  drivers: Driver[]; readSpans: SourceSpan[]; register?: DraftNode; init?: bigint
  hdl?: string
}
interface Constant { value: bigint; width: number; signed: boolean }
interface Scope { module: ModuleAst; path: string; /** Path as other tools spell it. */ hdl: string; params: Map<string, Constant>; signals: Map<string, Signal> }
/** A value under construction inside an always block. `undef` marks bits that some path leaves unassigned, `touched` marks bits any path assigns. */
interface Value { ref: Ref; undef: bigint; touched: bigint }
interface Env { blocking: Map<Signal, Value>; pending: Map<Signal, Value>; loops: Map<string, bigint> }
interface Process { sequential: boolean; initial: boolean; env: Env; guard?: Ref; spans: Map<Signal, SourceSpan[]>; gaps: Map<Signal, SourceSpan> }
interface Context { scope: Scope; process?: Process }
interface Target { signal: Signal; low: number; width: number; dynamic?: Ref; address?: Ref; span: SourceSpan }
class Abort extends Error {}

export interface Elaboration {
  builder: Builder; signals: Map<string, Signal>; instances: ModuleInstance[]
  /** Diagnostics that should highlight whatever drives or reads these signals. */
  blame: Map<Diagnostic, Signal[]>
}
export const netRef = (signal: Signal): Ref => ({ node: `net:${signal.hier}`, port: 'out', width: signal.width })
const cloneEnv = (env: Env): Env => ({ blocking: new Map(env.blocking), pending: new Map(env.pending), loops: new Map(env.loops) })

/** Turns module ASTs into a flat graph of word-level operators. Every always block is executed symbolically into multiplexers. */
export function elaborate(modules: ModuleAst[], top: ModuleAst, report: Reporter, files: SourceFile[] = []): Elaboration {
  const builder = new Builder(), signals = new Map<string, Signal>(), instances: ModuleInstance[] = [], blame: Elaboration['blame'] = new Map()
  const complain = (severity: Diagnostic['severity'], code: string, span: SourceSpan, message: LocalizedText, hint?: LocalizedText, involved: Signal[] = [], related?: SourceSpan[]) => {
    const before = report.items.length
    report.add(severity, code, span, message, hint, { related })
    if (report.items.length > before && involved.length) blame.set(report.items[before], involved)
  }
  const stop = (code: string, span: SourceSpan, message: LocalizedText, hint?: LocalizedText, involved: Signal[] = []): never => { complain('error', code, span, message, hint, involved); throw new Abort() }
  /** Runs one construct; a problem in it must not hide the rest of the design. */
  const attempt = (scope: Scope, span: SourceSpan, run: () => void) => {
    builder.path = scope.path
    try { run() } catch (error) {
      if (!(error instanceof Abort)) throw error
      errorNode(scope.path, span)
    }
  }
  const errorNode = (path: string, span: SourceSpan) => { const saved = builder.path; builder.path = path; builder.add('error', `line ${span.line}`, [], [], span); builder.path = saved }

  // ---------- names and constants ----------
  const unknownName = (scope: Scope, name: string, span: SourceSpan): never => {
    const known = [...scope.signals.keys(), ...scope.params.keys()], lower = name.toLowerCase()
    const near = known.find(k => k.toLowerCase() === lower) ?? known.map(k => [distance(k.toLowerCase(), lower), k] as const).filter(([d]) => d <= Math.max(1, Math.floor(name.length / 4))).sort((a, b) => a[0] - b[0])[0]?.[1]
    return stop('undeclared', span, { ru: `Сигнал «${name}» не объявлен в модуле ${scope.module.name}.`, en: `Signal "${name}" is not declared in module ${scope.module.name}.` },
      near ? { ru: `Возможно, вы имели в виду «${near}»? Verilog различает заглавные и строчные буквы.`, en: `Did you mean "${near}"? Verilog is case-sensitive.` } : { ru: `Добавьте объявление, например: wire ${name};`, en: `Declare it, for example: wire ${name};` })
  }
  const find = (ctx: Context, name: string, span: SourceSpan): Signal => ctx.scope.signals.get(name) ?? unknownName(ctx.scope, name, span)
  const constantNamed = (ctx: Context, name: string): Constant | undefined => {
    const loop = ctx.process?.env.loops.get(name)
    return loop !== undefined ? { value: loop & maskFor(32), width: 32, signed: true } : ctx.scope.params.get(name)
  }
  const isConst = (e: Expr, ctx: Context): boolean => {
    switch (e.kind) {
      case 'num': return true
      case 'id': {
        if (constantNamed(ctx, e.name)) return true
        // Inside a block a variable may hold a known value, as in `for (n = 0; v > 0; n = n + 1) v = v >> 1`.
        const signal = ctx.scope.signals.get(e.name), value = signal && ctx.process?.env.blocking.get(signal)
        return !!value && !value.undef && builder.constOf(value.ref) !== undefined
      }
      case 'unary': return isConst(e.arg, ctx)
      case 'binary': return isConst(e.left, ctx) && isConst(e.right, ctx)
      case 'ternary': return isConst(e.cond, ctx) && isConst(e.yes, ctx) && isConst(e.no, ctx)
      case 'concat': return e.parts.every(p => isConst(p, ctx))
      case 'repeat': return e.parts.every(p => isConst(p, ctx))
      case 'call': return e.args.every(p => isConst(p, ctx)) && (e.name.startsWith('$') || isPure(functionNamed(ctx, e.name, e.span)))
      case 'index': return isConst(e.base, ctx) && isConst(e.index, ctx)
      case 'range': case 'part': return isConst(e.base, ctx)
    }
  }
  const constant = (e: Expr, ctx: Context): Constant | undefined => {
    if (!isConst(e, ctx)) return undefined
    const width = widthOf(e, ctx), signed = signedOf(e, ctx), value = builder.constOf(generate(e, width, signed, width, ctx))
    return value === undefined ? undefined : { value, width, signed }
  }
  const integer = (e: Expr, ctx: Context, what: LocalizedText): number => {
    const c = constant(e, ctx)
    if (!c) return stop('not-constant', e.span, { ru: `${what.ru} должно быть известно заранее (число или параметр).`, en: `${what.en} must be a constant (a number or parameter).` })
    return Number(c.signed ? toSigned(c.value, c.width) : c.value)
  }

  // ---------- functions ----------
  const functionNamed = (ctx: Context, name: string, span: SourceSpan): FunctionAst => ctx.scope.module.functions.find(f => f.name === name) ?? stop('undeclared', span, { ru: `Функция «${name}» не объявлена.`, en: `Function "${name}" is not declared.` })
  const declaredWidth = (d: { range?: Declaration['range']; net?: string }, ctx: Context) => d.range ? Math.abs(integer(d.range.msb, ctx, { ru: 'Граница шины', en: 'A bus bound' }) - integer(d.range.lsb, ctx, { ru: 'Граница шины', en: 'A bus bound' })) + 1 : d.net === 'integer' ? 32 : 1
  const functionWidth = (f: FunctionAst, ctx: Context) => f.integer ? 32 : declaredWidth(f, ctx)
  /** A function that uses only its arguments gives a constant for constant arguments. */
  const isPure = (f: FunctionAst): boolean => { const own = new Set([f.name, ...f.inputs.map(d => d.name), ...f.locals.map(d => d.name)]); return [...namesIn(f.body).keys()].every(name => own.has(name)) }
  let callDepth = 0
  /** A call copies the function's logic into the circuit at the place where it is used. */
  const callFunction = (e: Extract<Expr, { kind: 'call' }>, ctx: Context): Ref => {
    const f = functionNamed(ctx, e.name, e.span)
    if (e.args.length !== f.inputs.length) stop('port-count', e.span, { ru: `Функции ${f.name} нужно аргументов: ${f.inputs.length}, передано: ${e.args.length}.`, en: `Function ${f.name} takes ${f.inputs.length} arguments, ${e.args.length} given.` })
    if (callDepth > 24) stop('recursion', e.span, { ru: `Функция ${f.name} бесконечно вызывает сама себя.`, en: `Function ${f.name} calls itself endlessly.` })
    const scope: Scope = { ...ctx.scope, signals: new Map(ctx.scope.signals) }, process = newProcess(false), inner: Context = { scope, process }
    const local = (d: Declaration, width: number, ref: Ref) => {
      const msb = d.range ? integer(d.range.msb, ctx, { ru: 'Граница шины', en: 'A bus bound' }) : width - 1, lsb = d.range ? integer(d.range.lsb, ctx, { ru: 'Граница шины', en: 'A bus bound' }) : 0
      const signal: Signal = { name: d.name, hier: `${f.name}()${d.name}`, path: scope.path, declaration: { ...d, net: 'reg', direction: undefined }, width, msb, lsb, signed: d.signed, drivers: [], readSpans: [] }
      scope.signals.set(d.name, signal)
      process.env.blocking.set(signal, { ref, undef: 0n, touched: maskFor(width) })
      return signal
    }
    f.inputs.forEach((d, i) => { const width = declaredWidth(d, ctx), value = e.args[i]; local(d, width, generate(value, Math.max(width, widthOf(value, ctx)), signedOf(value, ctx), width, ctx)) })
    for (const d of f.locals) { const width = declaredWidth(d, ctx); local(d, width, builder.constant(0n, width, d.span)) }
    const width = functionWidth(f, ctx), result = local({ name: f.name, net: 'reg', signed: f.signed, range: f.range, span: f.span }, width, builder.constant(0n, width, f.span))
    callDepth++
    try { execute(f.body, inner, process) } finally { callDepth-- }
    return process.env.blocking.get(result)!.ref
  }

  // ---------- width and sign rules (IEEE 1364 section 5.4) ----------
  const baseSignal = (e: Expr, ctx: Context): Signal | undefined => e.kind === 'id' ? ctx.scope.signals.get(e.name) : undefined
  const widthOf = (e: Expr, ctx: Context): number => {
    switch (e.kind) {
      case 'num': return e.num.width ?? Math.max(32, bitLength(e.num.value) + (e.num.signed ? 1 : 0))
      case 'id': return constantNamed(ctx, e.name)?.width ?? find(ctx, e.name, e.span).width
      case 'index': return baseSignal(e.base, ctx)?.memory ? baseSignal(e.base, ctx)!.width : 1
      case 'range': return Math.abs(integer(e.msb, ctx, { ru: 'Начало диапазона', en: 'The range start' }) - integer(e.lsb, ctx, { ru: 'Конец диапазона', en: 'The range end' })) + 1
      case 'part': return integer(e.width, ctx, { ru: 'Число бит в срезе', en: 'The slice width' })
      case 'unary': return ['~', '-', '+'].includes(e.op) ? widthOf(e.arg, ctx) : 1
      case 'binary':
        if (['+', '-', '*', '/', '%', '&', '|', '^', '~^', '^~', '~&', '~|'].includes(e.op)) return Math.max(widthOf(e.left, ctx), widthOf(e.right, ctx))
        return ['<<', '>>', '<<<', '>>>', '**'].includes(e.op) ? widthOf(e.left, ctx) : 1
      case 'ternary': return Math.max(widthOf(e.yes, ctx), widthOf(e.no, ctx))
      case 'concat': return e.parts.reduce((sum, p) => sum + widthOf(p, ctx), 0)
      case 'repeat': return Math.max(1, integer(e.count, ctx, { ru: 'Число повторений', en: 'The replication count' })) * e.parts.reduce((sum, p) => sum + widthOf(p, ctx), 0)
      case 'call': if (!e.name.startsWith('$')) return functionWidth(functionNamed(ctx, e.name, e.span), ctx); return (e.name === '$signed' || e.name === '$unsigned') && e.args[0] ? widthOf(e.args[0], ctx) : 32
    }
  }
  const signedOf = (e: Expr, ctx: Context): boolean => {
    switch (e.kind) {
      case 'num': return e.num.signed
      case 'id': return constantNamed(ctx, e.name)?.signed ?? ctx.scope.signals.get(e.name)?.signed ?? false
      case 'index': { const s = baseSignal(e.base, ctx); return !!s?.memory && s.signed }
      case 'unary': return ['~', '-', '+'].includes(e.op) && signedOf(e.arg, ctx)
      case 'binary':
        if (['<<', '>>', '<<<', '>>>', '**'].includes(e.op)) return signedOf(e.left, ctx)
        return ['+', '-', '*', '/', '%', '&', '|', '^', '~^', '^~', '~&', '~|'].includes(e.op) && signedOf(e.left, ctx) && signedOf(e.right, ctx)
      case 'ternary': return signedOf(e.yes, ctx) && signedOf(e.no, ctx)
      case 'call': return e.name === '$signed' || e.name === '$clog2' || (!e.name.startsWith('$') && functionNamed(ctx, e.name, e.span).signed)
      default: return false
    }
  }
  /** Upper bound on the bits an unsigned expression can occupy. Lets `count + 1` be a 5-bit adder instead of a 32-bit one without changing results.
   *  `context` is the width the surrounding expression is evaluated at: constants must be folded there, because `4'd7 << 3` is 8 in 4 bits but 56 in 8. */
  const tight = (e: Expr, context: number, ctx: Context): number => {
    if (isConst(e, ctx)) return Math.max(1, bitLength(builder.constOf(generate(e, context, false, context, ctx)) ?? maskFor(context)))
    switch (e.kind) {
      case 'binary':
        switch (e.op) {
          case '+': return Math.max(tight(e.left, context, ctx), tight(e.right, context, ctx)) + 1
          case '*': return tight(e.left, context, ctx) + tight(e.right, context, ctx)
          case '/': case '>>': case '>>>': return tight(e.left, context, ctx)
          case '%': case '&': return Math.min(tight(e.left, context, ctx), tight(e.right, context, ctx))
          case '|': case '^': return Math.max(tight(e.left, context, ctx), tight(e.right, context, ctx))
          case '<<': case '<<<': { const by = constant(e.right, ctx); return by && by.value < 4096n ? tight(e.left, context, ctx) + Number(by.value) : Infinity }
          case '-': case '~^': case '^~': case '~&': case '~|': case '**': return Infinity
          default: return 1
        }
      case 'unary': return ['~', '-'].includes(e.op) ? Infinity : e.op === '+' ? tight(e.arg, context, ctx) : 1
      case 'ternary': return Math.max(tight(e.yes, context, ctx), tight(e.no, context, ctx))
      default: return widthOf(e, ctx)
    }
  }
  /** The width a human would expect, ignoring the 32-bit width of plain numbers and the carry of an adder. Used only for warnings. */
  const naturalWidth = (e: Expr, ctx: Context): number => {
    if (e.kind === 'num' && e.num.width) return e.num.width
    const c = constant(e, ctx)
    if (c) return c.signed && toSigned(c.value, c.width) < 0n ? bitLength(~toSigned(c.value, c.width)) + 1 : Math.max(1, bitLength(c.value))
    if (e.kind === 'binary' && ['+', '-', '&', '|', '^', '/', '%', '*', '~^', '^~', '~&', '~|'].includes(e.op)) return Math.max(naturalWidth(e.left, ctx), naturalWidth(e.right, ctx))
    if (e.kind === 'binary' && ['<<', '>>', '<<<', '>>>'].includes(e.op)) return naturalWidth(e.left, ctx)
    if (e.kind === 'ternary') return Math.max(naturalWidth(e.yes, ctx), naturalWidth(e.no, ctx))
    if (e.kind === 'unary' && ['~', '-', '+'].includes(e.op)) return naturalWidth(e.arg, ctx)
    return widthOf(e, ctx)
  }

  // ---------- expressions to logic ----------
  const read = (signal: Signal, ctx: Context, span: SourceSpan): Ref => {
    signal.readSpans.push(span)
    const current = ctx.process?.env.blocking.get(signal)
    if (current) return current.ref
    if (ctx.process?.initial) return builder.constant(signal.init ?? 0n, signal.width, span)
    return netRef(signal)
  }
  const bitOffset = (signal: Signal | undefined, index: number) => !signal ? index : signal.msb >= signal.lsb ? index - signal.lsb : signal.lsb - index
  const outOfRange = (e: Expr, signal: Signal | undefined, width: number): never => stop('index-range', e.span,
    { ru: `Индекс выходит за границы${signal ? ` сигнала ${signal.name}` : ''}: доступно ${width} бит${signal ? ` [${signal.msb}:${signal.lsb}]` : ''}.`, en: `Index is out of range${signal ? ` for ${signal.name}` : ''}: ${width} bits are available${signal ? ` [${signal.msb}:${signal.lsb}]` : ''}.` },
    { ru: 'Биты нумеруются с нуля: у шины [7:0] старший бит — 7.', en: 'Bits are numbered from zero: the top bit of [7:0] is 7.' }, signal ? [signal] : [])
  /** Self-determined value: used for operands whose width does not depend on their surroundings. */
  const self = (e: Expr, ctx: Context): Ref => { const width = widthOf(e, ctx); return generate(e, width, signedOf(e, ctx), width, ctx) }
  const truth = (e: Expr, ctx: Context): Ref => builder.unary('ROR', self(e, ctx), e.span)
  /** Index relative to bit 0 of the vector. */
  const dynamicOffset = (signal: Signal | undefined, index: Expr, ctx: Context): Ref => {
    const raw = self(index, ctx)
    if (!signal || (signal.msb >= signal.lsb && signal.lsb === 0)) return raw
    const width = Math.max(raw.width, bitLength(BigInt(Math.max(signal.lsb, signal.msb)))), wide = builder.resize(raw, width, false, index.span), base = builder.constant(BigInt(signal.lsb), width, index.span)
    return signal.msb >= signal.lsb ? builder.binary('SUB', wide, base, width, index.span) : builder.binary('SUB', base, wide, width, index.span)
  }
  const readMemory = (signal: Signal, index: Expr, ctx: Context, span: SourceSpan): Ref => {
    const memory = signal.memory!, c = constant(index, ctx)
    if (c && (Number(c.value) < memory.low || Number(c.value) >= memory.low + memory.depth)) return outOfRange(index, undefined, memory.depth)
    if (ctx.process?.initial) return stop('unsupported', span, { ru: 'Чтение памяти внутри initial не поддерживается.', en: 'Reading a memory inside initial is not supported.' })
    signal.readSpans.push(span)
    let address = self(index, ctx)
    if (memory.low) address = builder.binary('SUB', address, builder.constant(BigInt(memory.low), address.width, span), address.width, span)
    const key = `${address.node}:${address.port}`, hit = memory.reads.get(key)
    if (hit) return hit
    const n = memory.reads.size, ref = { node: memory.node.id, port: `rdata${n}`, width: signal.width }
    builder.addInput(memory.node, `raddr${n}`, `raddr${n}`, address)
    memory.node.ports.push({ id: ref.port, label: `rdata${n}`, direction: 'output', width: signal.width })
    memory.node.memory!.reads++
    memory.reads.set(key, ref)
    return ref
  }
  const selectBase = (e: Expr, ctx: Context): { ref: Ref; signal?: Signal } => {
    if (e.kind === 'id' && !constantNamed(ctx, e.name)) {
      const signal = find(ctx, e.name, e.span)
      if (signal.memory) return stop('memory-use', e.span, { ru: `${signal.name} — это память. Сначала выберите ячейку: ${signal.name}[адрес].`, en: `${signal.name} is a memory. Select a word first: ${signal.name}[address].` })
      return { ref: read(signal, ctx, e.span), signal }
    }
    return { ref: self(e, ctx) }
  }
  /** Values whose width is fixed by themselves: names, selects, concatenations, comparisons. */
  const leaf = (e: Expr, ctx: Context): Ref => {
    switch (e.kind) {
      case 'num':
        if (e.num.unknown) complain('warning', 'unknown-value', e.span, { ru: 'Значения x и z симулятор считает нулём.', en: 'This simulator treats x and z as zero.' })
        return builder.constant(e.num.value, widthOf(e, ctx), e.span)
      case 'id': {
        const c = constantNamed(ctx, e.name)
        if (c) return builder.constant(c.value, c.width, e.span)
        return selectBase(e, ctx).ref
      }
      case 'index': {
        const memory = baseSignal(e.base, ctx)
        if (memory?.memory) return readMemory(memory, e.index, ctx, e.span)
        const { ref, signal } = selectBase(e.base, ctx), c = constant(e.index, ctx)
        if (c) { const at = bitOffset(signal, Number(c.value)); if (at < 0 || at >= ref.width) outOfRange(e, signal, ref.width); return builder.slice(ref, at, 1, e.span) }
        return builder.slice(builder.binary('SHR', ref, dynamicOffset(signal, e.index, ctx), ref.width, e.span), 0, 1, e.span)
      }
      case 'range': {
        const { ref, signal } = selectBase(e.base, ctx), what = { ru: 'Граница диапазона', en: 'A range bound' }
        const a = bitOffset(signal, integer(e.msb, ctx, what)), b = bitOffset(signal, integer(e.lsb, ctx, what))
        if (a < b) stop('index-range', e.span, { ru: 'Границы диапазона перепутаны местами.', en: 'The range bounds are swapped.' }, { ru: 'Пишите [старший:младший], как в объявлении сигнала.', en: 'Write [msb:lsb] in the same order as the declaration.' }, signal ? [signal] : [])
        if (b < 0 || a >= ref.width) outOfRange(e, signal, ref.width)
        return builder.slice(ref, b, a - b + 1, e.span)
      }
      case 'part': {
        const { ref, signal } = selectBase(e.base, ctx), width = widthOf(e, ctx), c = constant(e.start, ctx)
        const ascending = !!signal && signal.msb < signal.lsb
        if (c) { const edge = bitOffset(signal, Number(c.value)), at = e.down !== ascending ? edge - width + 1 : edge; if (at < 0 || at + width > ref.width) outOfRange(e, signal, ref.width); return builder.slice(ref, at, width, e.span) }
        if (e.down || ascending) return stop('unsupported', e.span, { ru: 'Срез [i -: n] с переменным i не поддерживается, используйте [i +: n].', en: 'A [i -: n] slice with a variable i is not supported; use [i +: n].' })
        return builder.resize(builder.binary('SHR', ref, dynamicOffset(signal, e.start, ctx), ref.width, e.span), width, false, e.span)
      }
      case 'concat': return builder.concat(e.parts.map(p => self(p, ctx)), e.span)
      case 'repeat': {
        const count = integer(e.count, ctx, { ru: 'Число повторений', en: 'The replication count' }), inner = e.parts.map(p => self(p, ctx))
        if (count < 1 || count * inner.reduce((s, r) => s + r.width, 0) > MAX_WIDTH * 4) return stop('index-range', e.span, { ru: `Недопустимое число повторений: ${count}.`, en: `Invalid replication count: ${count}.` })
        return builder.concat(Array.from({ length: count }, () => inner).flat(), e.span)
      }
      case 'unary': {
        if (e.op === '!') return builder.unary('NOT', truth(e.arg, ctx), e.span)
        const negate = e.op.length === 2, op: OpCode = e.op.includes('&') ? 'RAND' : e.op.includes('|') ? 'ROR' : 'RXOR', value = builder.unary(op, self(e.arg, ctx), e.span)
        return negate ? builder.unary('NOT', value, e.span) : value
      }
      case 'binary': {
        if (e.op === '&&' || e.op === '||') return builder.binary(e.op === '&&' ? 'AND' : 'OR', truth(e.left, ctx), truth(e.right, ctx), 1, e.span)
        const op = ({ '==': 'EQ', '===': 'EQ', '!=': 'NE', '!==': 'NE', '<': 'LT', '<=': 'LE', '>': 'GT', '>=': 'GE' } as Record<string, OpCode>)[e.op]
        const signed = signedOf(e.left, ctx) && signedOf(e.right, ctx), full = Math.max(widthOf(e.left, ctx), widthOf(e.right, ctx))
        const width = signed ? full : Math.min(full, Math.max(tight(e.left, full, ctx), tight(e.right, full, ctx)))
        return builder.binary(op, generate(e.left, full, signed, width, ctx), generate(e.right, full, signed, width, ctx), 1, e.span, signed && op !== 'EQ' && op !== 'NE')
      }
      case 'call': {
        if (!e.name.startsWith('$')) return callFunction(e, ctx)
        if ((e.name === '$signed' || e.name === '$unsigned') && e.args.length === 1) return self(e.args[0], ctx)
        if (e.name === '$clog2' && e.args.length === 1) { const c = constant(e.args[0], ctx); if (c) return builder.constant(BigInt(bitLength(c.value > 0n ? c.value - 1n : 0n)), 32, e.span) }
        return stop('unsupported', e.span, { ru: `Системная функция ${e.name} не поддерживается в схеме.`, en: `System function ${e.name} is not supported in hardware.` })
      }
      case 'ternary': return self(e, ctx)
    }
  }
  /**
   * Builds the low `need` bits of an expression evaluated at `context` bits.
   * Operators whose low bits depend only on low bits are built at `need`; the rest are built wider and sliced.
   */
  const generate = (e: Expr, context: number, signed: boolean, need: number, ctx: Context): Ref => {
    if (builder.nodes.size > MAX_NODES) return stop('too-large', e.span, { ru: `Схема слишком большая (больше ${MAX_NODES} элементов).`, en: `The design is too large (more than ${MAX_NODES} elements).` })
    const transparent = e.kind === 'ternary' || (e.kind === 'unary' && ['~', '-', '+'].includes(e.op)) || (e.kind === 'binary' && !['&&', '||', '==', '!=', '===', '!==', '<', '<=', '>', '>='].includes(e.op))
    if (!transparent) return builder.resize(leaf(e, ctx), need, signed, e.span)
    if (!signed && !isConst(e, ctx)) { const bits = tight(e, context, ctx); if (bits < need) return builder.resize(generate(e, context, signed, bits, ctx), need, false, e.span) }
    const sub = (part: Expr, width = need) => generate(part, context, signed, width, ctx)
    if (e.kind === 'ternary') return builder.mux(truth(e.cond, ctx), sub(e.yes), sub(e.no), e.span)
    if (e.kind === 'unary') return e.op === '+' ? sub(e.arg) : builder.unary(e.op === '~' ? 'NOT' : 'NEG', sub(e.arg), e.span)
    if (e.kind !== 'binary') throw new Error('unreachable')
    switch (e.op) {
      case '+': return builder.binary('ADD', sub(e.left), sub(e.right), need, e.span)
      case '-': return builder.binary('SUB', sub(e.left), sub(e.right), need, e.span)
      case '*': return builder.binary('MUL', sub(e.left), sub(e.right), need, e.span)
      case '&': case '|': case '^': return builder.binary(e.op === '&' ? 'AND' : e.op === '|' ? 'OR' : 'XOR', sub(e.left), sub(e.right), need, e.span)
      case '~&': case '~|': case '~^': case '^~': return builder.unary('NOT', builder.binary(e.op === '~&' ? 'AND' : e.op === '~|' ? 'OR' : 'XOR', sub(e.left), sub(e.right), need, e.span), e.span)
      case '/': case '%': {
        const width = signed ? context : Math.min(context, Math.max(tight(e.left, context, ctx), tight(e.right, context, ctx)))
        return builder.resize(builder.binary(e.op === '/' ? 'DIV' : 'MOD', sub(e.left, width), sub(e.right, width), width, e.span, signed), need, signed, e.span)
      }
      case '**': {
        const a = constant(e.left, ctx), b = constant(e.right, ctx)
        if (!a || !b || b.value > 1024n) return stop('unsupported', e.span, { ru: 'Степень ** поддерживается только для констант.', en: 'The ** operator is only supported for constants.' })
        return builder.constant(a.value ** b.value, need, e.span)
      }
      case '<<': case '<<<': {
        const by = constant(e.right, ctx)
        if (!by) return builder.binary('SHL', sub(e.left), self(e.right, ctx), need, e.span)
        const n = Number(by.value)
        return n === 0 ? sub(e.left) : n >= need ? builder.constant(0n, need, e.span) : builder.concat([sub(e.left, need - n), builder.constant(0n, n, e.span)], e.span)
      }
      case '>>': case '>>>': {
        const arithmetic = e.op === '>>>' && signed, width = signed ? context : Math.min(context, tight(e.left, context, ctx)), value = sub(e.left, width), by = constant(e.right, ctx)
        if (by) { const n = Math.min(Number(by.value), width); return n === width ? (arithmetic ? builder.resize(builder.slice(value, width - 1, 1, e.span), need, true, e.span) : builder.constant(0n, need, e.span)) : builder.resize(builder.slice(value, n, width - n, e.span), need, arithmetic, e.span) }
        return builder.resize(builder.binary(arithmetic ? 'SAR' : 'SHR', value, self(e.right, ctx), width, e.span), need, arithmetic, e.span)
      }
    }
    throw new Error(`Unhandled operator ${e.op}`)
  }
  /** Right-hand side of an assignment, with a warning when real bits are dropped. */
  const assigned = (e: Expr, width: number, ctx: Context, name: string, involved: Signal[]): Ref => {
    const natural = naturalWidth(e, ctx)
    if (natural > width) complain('warning', 'width-truncation', e.span, { ru: `Значение шириной ${natural} бит записывается в ${name} шириной ${width} бит — старшие ${natural - width} бит потеряются.`, en: `A ${natural}-bit value is stored in ${width}-bit ${name}; the upper ${natural - width} bits are lost.` },
      { ru: 'Расширьте приёмник или явно выберите нужные биты, например [3:0].', en: 'Widen the target, or select the bits you want explicitly, for example [3:0].' }, involved)
    const context = Math.max(width, widthOf(e, ctx))
    return generate(e, context, signedOf(e, ctx), width, ctx)
  }

  // ---------- assignment targets ----------
  const targets = (e: Expr, ctx: Context): Target[] => {
    if (e.kind === 'concat') return e.parts.flatMap(p => targets(p, ctx))
    if (e.kind === 'id') {
      if (constantNamed(ctx, e.name)) return stop('assign-constant', e.span, { ru: `${e.name} — константа, её нельзя менять.`, en: `${e.name} is a constant and cannot be assigned.` })
      const signal = find(ctx, e.name, e.span)
      if (signal.memory) return stop('memory-use', e.span, { ru: `${signal.name} — это память. Укажите ячейку: ${signal.name}[адрес].`, en: `${signal.name} is a memory. Select a word: ${signal.name}[address].` })
      return [{ signal, low: 0, width: signal.width, span: e.span }]
    }
    if (e.kind !== 'index' && e.kind !== 'range' && e.kind !== 'part') return stop('syntax', e.span, { ru: 'Сюда нельзя присваивать значение.', en: 'This cannot be assigned.' })
    if (e.base.kind !== 'id') return stop('unsupported', e.span, { ru: 'Запись в отдельные биты ячейки памяти не поддерживается — записывайте слово целиком.', en: 'Writing individual bits of a memory word is not supported; write the whole word.' })
    const signal = find(ctx, e.base.name, e.base.span)
    if (signal.memory) {
      if (e.kind !== 'index') return stop('memory-use', e.span, { ru: 'В память записывают по одной ячейке.', en: 'A memory is written one word at a time.' })
      const c = constant(e.index, ctx)
      if (c && (Number(c.value) < signal.memory.low || Number(c.value) >= signal.memory.low + signal.memory.depth)) outOfRange(e.index, undefined, signal.memory.depth)
      let address = self(e.index, ctx)
      if (signal.memory.low) address = builder.binary('SUB', address, builder.constant(BigInt(signal.memory.low), address.width, e.span), address.width, e.span)
      return [{ signal, low: 0, width: signal.width, address, span: e.span }]
    }
    if (e.kind === 'range') {
      const what = { ru: 'Граница диапазона', en: 'A range bound' }, a = bitOffset(signal, integer(e.msb, ctx, what)), b = bitOffset(signal, integer(e.lsb, ctx, what))
      if (b < 0 || a >= signal.width || a < b) outOfRange(e, signal, signal.width)
      return [{ signal, low: b, width: a - b + 1, span: e.span }]
    }
    const width = e.kind === 'part' ? widthOf(e, ctx) : 1, index = e.kind === 'part' ? e.start : e.index, c = constant(index, ctx)
    if (c) {
      const edge = bitOffset(signal, Number(c.value)), low = e.kind === 'part' && e.down !== (signal.msb < signal.lsb) ? edge - width + 1 : edge
      if (low < 0 || low + width > signal.width) outOfRange(e, signal, signal.width)
      return [{ signal, low, width, span: e.span }]
    }
    if (e.kind === 'part' && (e.down || signal.msb < signal.lsb)) return stop('unsupported', e.span, { ru: 'Срез [i -: n] с переменным i не поддерживается, используйте [i +: n].', en: 'A [i -: n] slice with a variable i is not supported; use [i +: n].' })
    return [{ signal, low: 0, width, dynamic: dynamicOffset(signal, index, ctx), span: e.span }]
  }
  const nameOf = (list: Target[]) => list.length === 1 ? list[0].signal.name : `{${list.map(t => t.signal.name).join(', ')}}`
  /** Splits a value over the targets of `{a, b} = value` (most significant target first). */
  const distribute = (list: Target[], value: Ref, span: SourceSpan, store: (target: Target, part: Ref) => void) => {
    let low = value.width
    for (const target of list) { low -= target.width; store(target, builder.slice(value, low, target.width, span)) }
  }
  const drive = (signal: Signal, low: number, width: number, ref: Ref, span: SourceSpan) => {
    if (signal.declaration.direction === 'input') stop('input-driven', span, { ru: `${signal.name} — вход модуля, его значение приходит снаружи.`, en: `${signal.name} is a module input; its value comes from outside.` }, { ru: 'Присваивайте выходам или внутренним сигналам. Если это должен быть выход, замените input на output.', en: 'Assign outputs or internal signals. If this should be an output, change input to output.' }, [signal])
    signal.drivers.push({ low, width, ref, span })
  }
  const continuousAssign = (scope: Scope, target: Expr, value: Expr, span: SourceSpan) => {
    const ctx: Context = { scope }, list = targets(target, ctx), width = list.reduce((s, t) => s + t.width, 0)
    for (const t of list) {
      if (t.signal.declaration.net === 'reg') stop('assign-to-reg', t.span, { ru: `${t.signal.name} объявлен как reg, а assign управляет только проводами wire.`, en: `${t.signal.name} is a reg, but assign only drives wires.` }, { ru: `Объявите ${t.signal.name} как wire или присваивайте его внутри always.`, en: `Declare ${t.signal.name} as a wire, or assign it inside an always block.` }, [t.signal])
      if (t.dynamic || t.address) stop('unsupported', t.span, { ru: 'В assign индекс слева должен быть константой.', en: 'The index on the left of an assign must be constant.' })
    }
    distribute(list, assigned(value, width, ctx, nameOf(list), list.map(t => t.signal)), span, (t, part) => drive(t.signal, t.low, t.width, part, span))
  }

  // ---------- procedural blocks ----------
  const holdOf = (signal: Signal, process: Process, span: SourceSpan): Value => process.sequential || process.initial
    ? { ref: process.initial ? builder.constant(signal.init ?? 0n, signal.width, span) : netRef(signal), undef: 0n, touched: 0n }
    : { ref: builder.constant(0n, signal.width, span), undef: maskFor(signal.width), touched: 0n }
  const currentValue = (signal: Signal, process: Process, env: Env, pending: boolean, span: SourceSpan): Value =>
    (pending ? env.pending.get(signal) : undefined) ?? env.blocking.get(signal) ?? holdOf(signal, process, span)

  const store = (target: Target, part: Ref, blocking: boolean, span: SourceSpan, process: Process) => {
    const { signal } = target
    if (signal.declaration.direction === 'input') stop('input-driven', target.span, { ru: `${signal.name} — вход модуля, его значение приходит снаружи.`, en: `${signal.name} is a module input; its value comes from outside.` }, undefined, [signal])
    if (signal.declaration.net === 'wire') stop('wire-in-always', target.span, { ru: `${signal.name} — провод (wire), внутри always присваивать можно только reg.`, en: `${signal.name} is a wire; only a reg can be assigned inside always.` }, { ru: signal.declaration.direction ? `Объявите порт как output reg.` : `Объявите reg ${signal.name} вместо wire.`, en: signal.declaration.direction ? 'Declare the port as output reg.' : `Declare reg ${signal.name} instead of wire.` }, [signal])
    const seen = process.spans.get(signal); if (seen) seen.push(span); else process.spans.set(signal, [span])
    if (target.address) { storeWord(signal, target.address, part, span, process); return }
    const pending = !blocking && (process.sequential || process.initial), old = currentValue(signal, process, process.env, pending, span)
    let ref: Ref, mask: bigint
    if (target.dynamic) {
      const bits = builder.binary('SHL', builder.constant(maskFor(target.width), signal.width, span), target.dynamic, signal.width, span)
      const value = builder.binary('SHL', builder.resize(part, signal.width, false, span), target.dynamic, signal.width, span)
      ref = builder.binary('OR', builder.binary('AND', old.ref, builder.unary('NOT', bits, span), signal.width, span), value, signal.width, span)
      mask = maskFor(signal.width)
      ;(pending ? process.env.pending : process.env.blocking).set(signal, { ref, undef: old.undef, touched: mask })
      return
    }
    mask = maskFor(target.width) << BigInt(target.low)
    const pieces: Ref[] = [], above = target.low + target.width
    if (above < signal.width) pieces.push(builder.slice(old.ref, above, signal.width - above, span))
    pieces.push(part)
    if (target.low) pieces.push(builder.slice(old.ref, 0, target.low, span))
    ref = builder.concat(pieces, span)
    ;(pending ? process.env.pending : process.env.blocking).set(signal, { ref, undef: old.undef & ~mask, touched: old.touched | mask })
  }
  const storeWord = (signal: Signal, address: Ref, data: Ref, span: SourceSpan, process: Process) => {
    const memory = signal.memory!, info = memory.node.memory!
    if (process.initial) {
      const at = builder.constOf(address), value = builder.constOf(data)
      if (process.guard || at === undefined || value === undefined) stop('not-constant', span, { ru: 'Начальное содержимое памяти должно быть константой.', en: 'Initial memory contents must be constant.' })
      info.init[Number(at)] = value!
      return
    }
    if (!process.sequential) stop('memory-comb', span, { ru: `Запись в память ${signal.name} без тактового сигнала.`, en: `Memory ${signal.name} is written without a clock.` }, { ru: 'Записывайте память внутри always @(posedge clk).', en: 'Write memories inside always @(posedge clk).' }, [signal])
    if (info.writes >= 256) stop('too-large', span, { ru: 'Слишком много одновременных записей в память.', en: 'Too many simultaneous memory writes.' })
    const n = info.writes++
    builder.addInput(memory.node, `wen${n}`, `we${n}`, process.guard ?? builder.constant(1n, 1, span))
    builder.addInput(memory.node, `waddr${n}`, `waddr${n}`, address)
    builder.addInput(memory.node, `wdata${n}`, `wdata${n}`, data)
    memory.node.spans.push(span)
  }
  /** Joins the environments of alternative branches; `combine` builds the multiplexer. */
  const merge = (process: Process, branches: Env[], span: SourceSpan, combine: (refs: Ref[]) => Ref) => {
    const base = process.env, result = cloneEnv(base)
    for (const kind of ['blocking', 'pending'] as const) for (const signal of new Set(branches.flatMap(b => [...b[kind].keys()]))) {
      const values = branches.map(b => b[kind].get(signal) ?? currentValue(signal, process, b, kind === 'pending', span))
      const undef = values.reduce((m, v) => m | v.undef, 0n), touched = values.reduce((m, v) => m | v.touched, 0n)
      if (undef & touched && values.some(v => (v.undef & touched) === 0n) && !process.gaps.has(signal)) process.gaps.set(signal, span)
      result[kind].set(signal, { ref: combine(values.map(v => v.ref)), undef, touched })
    }
    process.env = result
  }
  const branch = (ctx: Context, process: Process, guard: Ref | undefined, span: SourceSpan, run: () => void): Env => {
    const { env, guard: outer } = process
    process.env = cloneEnv(env)
    if (guard) process.guard = outer ? builder.binary('AND', outer, guard, 1, span) : guard
    try { run(); return process.env } finally { process.env = env; process.guard = outer; void ctx }
  }
  const conditional = (ctx: Context, process: Process, cond: Ref, span: SourceSpan, yes: () => void, no: () => void) => {
    const known = builder.constOf(cond)
    if (known !== undefined) { if (known) yes(); else no(); return }
    const a = branch(ctx, process, cond, span, yes), b = branch(ctx, process, builder.unary('NOT', cond, span), span, no)
    merge(process, [a, b], span, ([x, y]) => builder.mux(cond, x, y, span))
  }
  const executeCase = (statement: Extract<Stmt, { kind: 'case' }>, ctx: Context, process: Process) => {
    const subject = statement.subject, width = widthOf(subject, ctx), constantLabels = !isConst(subject, ctx) && statement.arms.every(arm => arm.labels.every(l => isConst(l, ctx)))
    const runFallback = () => { if (statement.fallback) execute(statement.fallback, ctx, process) }
    const full = maskFor(width)
    const readPattern = (label: Expr) => {
      const unknown = label.kind === 'num' ? label.num.unknown : 0n
      if (unknown && !statement.casez) { complain('warning', 'unknown-value', label.span, { ru: 'Метка с x/z/? в обычном case никогда не сработает.', en: 'A label with x/z/? never matches in a plain case.' }, { ru: 'Используйте casez.', en: 'Use casez instead.' }); return }
      // Keep the wildcard mask without emitting the ordinary x/z-as-zero warning.
      const c = label.kind === 'num' && unknown ? { ...label.num, width: widthOf(label, ctx) } : constant(label, ctx)!
      const value = c.signed && toSigned(c.value, c.width) < 0n ? toSigned(c.value, c.width) & full : c.value
      if (value > full) { complain('warning', 'unreachable-case', label.span, { ru: `Значение ${c.value} не помещается в ${width} бит — этот вариант никогда не сработает.`, en: `${c.value} does not fit in ${width} bits; this arm never matches.` }); return }
      return { value, mask: full & ~unknown }
    }
    const matchesPattern = (selector: Ref, label: { value: bigint; mask: bigint }, span: SourceSpan) => {
      const masked = label.mask === full ? selector : builder.binary('AND', selector, builder.constant(label.mask, width, span), width, span)
      return builder.binary('EQ', masked, builder.constant(label.value, width, span), 1, span)
    }
    if (!constantLabels) { // case (1'b1) and friends: a priority chain of comparisons
      const compare = (label: Expr) => {
        if (!statement.casez || label.kind !== 'num' || !label.num.unknown) return leaf({ kind: 'binary', op: '==', left: subject, right: label, span: label.span }, ctx)
        const pattern = readPattern(label)
        return pattern ? matchesPattern(self(subject, ctx), pattern, label.span) : builder.constant(0n, 1, label.span)
      }
      const chain = (i: number) => {
        if (i === statement.arms.length) { runFallback(); return }
        const arm = statement.arms[i], cond = arm.labels.map(compare).reduce((a, b) => builder.binary('OR', a, b, 1, arm.span))
        conditional(ctx, process, cond, arm.span, () => execute(arm.body, ctx, process), () => chain(i + 1))
      }
      chain(0)
      return
    }
    const selector = self(subject, ctx), seen = new Set<bigint>()
    const arms = statement.arms.map(arm => ({
      arm, labels: arm.labels.flatMap(label => {
        const pattern = readPattern(label)
        if (!pattern) return []
        if (pattern.mask === full && seen.has(pattern.value)) { complain('warning', 'unreachable-case', label.span, { ru: 'Такое значение уже есть выше — этот вариант никогда не сработает.', en: 'This value already appears above; this arm never matches.' }); return [] }
        if (pattern.mask === full) seen.add(pattern.value)
        return [pattern]
      }),
    })).filter(entry => entry.labels.length)
    if (!arms.length) { runFallback(); return }
    const complete = width <= 16 && seen.size === 2 ** width
    const matches = arms.map(({ labels, arm }) => labels.map(l => matchesPattern(selector, l, arm.span)).reduce((a, b) => builder.binary('OR', a, b, 1, arm.span)))
    const exact = arms.every(a => a.labels.every(l => l.mask === full))
    let earlier: Ref | undefined
    const envs = arms.map(({ arm }, i) => {
      const guard = exact || !earlier ? matches[i] : builder.binary('AND', matches[i], builder.unary('NOT', earlier, arm.span), 1, arm.span)
      earlier = earlier ? builder.binary('OR', earlier, matches[i], 1, arm.span) : matches[i]
      return branch(ctx, process, guard, arm.span, () => execute(arm.body, ctx, process))
    })
    if (!complete) envs.push(branch(ctx, process, builder.unary('NOT', earlier!, statement.span), statement.span, runFallback))
    merge(process, envs, subject.span, refs => builder.caseMux(selector, arms.map((a, i) => ({ labels: a.labels, ref: refs[i] })), refs[refs.length - 1], subject.span))
  }
  const execute = (statement: Stmt, ctx: Context, process: Process): void => {
    switch (statement.kind) {
      case 'empty': return
      case 'readmem': {
        const signal = find(ctx, statement.memory, statement.span)
        if (!signal.memory) return stop('memory-use', statement.span, { ru: `${signal.name} — не память.`, en: `${signal.name} is not a memory.` })
        if (!process.initial) return stop('unsupported', statement.span, { ru: '$readmemh можно использовать только внутри initial.', en: '$readmemh can only be used inside initial.' })
        loadMemory(statement, signal)
        return
      }
      case 'block': for (const inner of statement.body) execute(inner, ctx, process); return
      case 'if': conditional(ctx, process, truth(statement.cond, ctx), statement.cond.span, () => execute(statement.yes, ctx, process), () => { if (statement.no) execute(statement.no, ctx, process) }); return
      case 'case': executeCase(statement, ctx, process); return
      case 'assign': {
        const list = targets(statement.target, ctx), width = list.reduce((s, t) => s + t.width, 0), value = assigned(statement.value, width, ctx, nameOf(list), list.map(t => t.signal))
        const registers = list.map(t => t.signal)
        if (!process.initial && process.sequential && statement.blocking) complain('warning', 'blocking-in-clocked', statement.span, { ru: `В тактируемом блоке используйте «<=» вместо «=» для ${nameOf(list)}.`, en: `Use "<=" instead of "=" for ${nameOf(list)} in a clocked block.` }, { ru: '«<=» обновляет все регистры одновременно по фронту такта — так работает настоящее железо.', en: '"<=" updates every register at the same clock edge, which is how real hardware behaves.' }, registers)
        if (!process.initial && !process.sequential && !statement.blocking) complain('warning', 'nonblocking-in-comb', statement.span, { ru: `В комбинационном блоке используйте «=» вместо «<=» для ${nameOf(list)}.`, en: `Use "=" instead of "<=" for ${nameOf(list)} in a combinational block.` }, { ru: '«<=» предназначен для регистров, которые обновляются по такту.', en: '"<=" is meant for registers that update on a clock edge.' }, registers)
        distribute(list, value, statement.span, (t, part) => store(t, part, statement.blocking, statement.span, process))
        return
      }
      case 'for': {
        const { init, step, variable, cond } = statement
        if (init.kind !== 'assign' || step.kind !== 'assign' || !variable || step.target.kind !== 'id' || step.target.name !== variable) return stop('unsupported', statement.span, { ru: 'Поддерживаются циклы вида for (i = 0; i < N; i = i + 1).', en: 'Only loops like for (i = 0; i < N; i = i + 1) are supported.' })
        const what = { ru: 'Счётчик цикла', en: 'The loop counter' }, outer = process.env.loops.get(variable)
        process.env.loops.set(variable, BigInt(integer(init.value, ctx, what)))
        for (let i = 0; integer(cond, ctx, { ru: 'Условие цикла', en: 'The loop condition' }) !== 0; i++) {
          if (i >= MAX_LOOP) return stop('loop-limit', cond.span, { ru: `Цикл делает больше ${MAX_LOOP} шагов — возможно, он бесконечный.`, en: `The loop runs more than ${MAX_LOOP} times; it may be infinite.` }, { ru: 'Цикл в Verilog копирует железо, а не повторяется во времени.', en: 'A Verilog loop copies hardware; it does not repeat over time.' })
          execute(statement.body, ctx, process)
          process.env.loops.set(variable, BigInt(integer(step.value, ctx, what)))
        }
        const last = process.env.loops.get(variable)!, kept = callDepth > 0 ? ctx.scope.signals.get(variable) : undefined
        if (kept) process.env.blocking.set(kept, { ref: builder.constant(last, kept.width, statement.span), undef: 0n, touched: maskFor(kept.width) })
        if (outer === undefined) process.env.loops.delete(variable); else process.env.loops.set(variable, outer)
      }
    }
  }
  /** Fills a memory from a project file. A request for program.hex is also satisfied by program.s, which is assembled here. */
  const loadMemory = (statement: Extract<Stmt, { kind: 'readmem' }>, signal: Signal) => {
    const wanted = statement.file.split(/[\\/]/).pop()!.toLowerCase(), stem = wanted.replace(/\.\w+$/, ''), { init, depth, width } = { ...signal.memory!.node.memory!, width: signal.width }
    const file = files.find(f => f.name.toLowerCase() === wanted) ?? files.find(f => isData(f.name) && /\.(s|asm)$/i.test(f.name) && f.name.replace(/\.\w+$/, '').toLowerCase() === stem)
    if (!file) return stop('include', statement.span, { ru: `Файла «${statement.file}» нет в проекте.`, en: `File "${statement.file}" is not in the project.` }, { ru: `Добавьте его кнопкой «+ С диска» или создайте ${stem}.s с программой на ассемблере.`, en: `Add it with "+ From disk", or create ${stem}.s with an assembly program.` })
    const lineSpan = (line: number): SourceSpan => { const lines = file.text.split('\n'), from = file.from + lines.slice(0, line - 1).reduce((s, l) => s + l.length + 1, 0), global = file.firstLine + line - 1; return { from, to: from + Math.max(1, lines[line - 1]?.length ?? 1), line: global, endLine: global } }
    if (/\.(s|asm)$/i.test(file.name)) {
      const program = assemble(file.text)
      for (const problem of program.problems) complain('error', 'assembly', lineSpan(problem.line), problem.message)
      if (program.words.length > depth) complain('error', 'too-large', statement.span, { ru: `Программа длиннее памяти: ${program.words.length} команд, помещается ${depth}.`, en: `The program has ${program.words.length} instructions but the memory holds ${depth}.` })
      program.words.slice(0, depth).forEach((word, i) => { init[i] = BigInt(word) & maskFor(width) })
      return
    }
    let address = 0
    file.text.split('\n').forEach((raw, i) => {
      for (const word of raw.replace(/\/\/.*$/, '').replace(/_/g, '').split(/\s+/).filter(Boolean)) {
        if (word.startsWith('@')) { address = parseInt(word.slice(1), 16) || 0; continue }
        const good = statement.hex ? /^[0-9a-f]+$/i.test(word) : /^[01]+$/.test(word)
        if (!good) { complain('error', 'syntax', lineSpan(i + 1), { ru: `«${word}» — не ${statement.hex ? 'шестнадцатеричное' : 'двоичное'} число.`, en: `"${word}" is not a ${statement.hex ? 'hexadecimal' : 'binary'} number.` }); return }
        if (address < depth) init[address] = BigInt((statement.hex ? '0x' : '0b') + word) & maskFor(width)
        address++
      }
    })
    if (address > depth) complain('warning', 'too-large', statement.span, { ru: `В файле ${address} слов, а в памяти только ${depth}.`, en: `The file has ${address} words but the memory holds ${depth}.` })
  }
  const newProcess = (sequential: boolean, initial = false): Process => ({ sequential, initial, env: { blocking: new Map(), pending: new Map(), loops: new Map() }, spans: new Map(), gaps: new Map() })
  const namesIn = (node: unknown, found = new Map<string, SourceSpan>()): Map<string, SourceSpan> => {
    if (Array.isArray(node)) for (const item of node) namesIn(item, found)
    else if (node && typeof node === 'object') {
      const e = node as { kind?: string; name?: string; span?: SourceSpan; target?: Expr }
      if (e.kind === 'id' && e.name) { if (!found.has(e.name)) found.set(e.name, e.span!) }
      else if (e.kind === 'assign') { namesIn((node as { value: Expr }).value, found); if (e.target && 'index' in e.target) namesIn(e.target.index, found) }
      else for (const value of Object.values(node)) if (typeof value === 'object') namesIn(value, found)
    }
    return found
  }
  const sequentialBlock = (always: Always, events: { edge?: 'posedge' | 'negedge'; name: string; span: SourceSpan }[], scope: Scope) => {
    const ctx: Context = { scope }
    let clock = events[0], reset: (typeof events)[number] | undefined
    if (events.length > 1) {
      let body = always.body
      while (body.kind === 'block' && body.body.length === 1) body = body.body[0]
      const tested = body.kind === 'if' ? namesIn(body.cond) : new Map<string, SourceSpan>()
      reset = events.find(e => tested.has(e.name))
      clock = events.find(e => e !== reset)!
      if (!reset || events.length > 2) stop('async-reset', always.span.line === events[1].span.line ? events[1].span : events[0].span, { ru: 'Не удалось понять, какой из сигналов — такт, а какой — сброс.', en: 'Could not tell the clock from the reset in this event list.' }, { ru: 'Шаблон: always @(posedge clk or posedge rst) if (rst) ... else ...', en: 'Pattern: always @(posedge clk or posedge rst) if (rst) ... else ...' })
    }
    const process = newProcess(true)
    ctx.process = process
    execute(always.body, ctx, process)
    const clockRef = builder.slice(read(find(ctx, clock.name, clock.span), { scope }, clock.span), 0, 1, clock.span)
    const resetRef = reset && builder.slice(read(find(ctx, reset.name, reset.span), { scope }, reset.span), 0, 1, reset.span)
    for (const [signal, spans] of process.spans) {
      if (signal.memory) { if (!signal.memory.node.inputs.clk) { builder.addInput(signal.memory.node, 'clk', 'clk', clockRef); signal.memory.node.op = undefined; edges.set(signal.memory.node.id, clock.edge!) } continue }
      const value = process.env.pending.get(signal) ?? process.env.blocking.get(signal)
      if (!value) continue
      const inputs: [string, string, Ref][] = [['d', 'D', value.ref]]
      if (resetRef) inputs.push(['arst', 'reset', resetRef])
      inputs.push(['clk', 'clk', clockRef])
      const node = builder.add('register', signal.name, inputs, [['q', 'Q', signal.width]], signal.declaration.span, { asyncReset: resetRef ? (reset!.edge === 'negedge' ? 'low' : 'high') : undefined, init: signal.init })
      node.spans.push(...spans)
      edges.set(node.id, clock.edge!)
      drive(signal, 0, signal.width, { node: node.id, port: 'q', width: signal.width }, spans[0])
      signal.register = node
      const resettable = resetRef || signal.init !== undefined || [...namesIn(always.body).keys()].some(n => /rst|reset|clr|clear|init/i.test(n))
      if (!resettable) complain('info', 'no-reset', signal.declaration.span, { ru: `У регистра ${signal.name} нет сброса и начального значения.`, en: `Register ${signal.name} has neither a reset nor an initial value.` }, { ru: 'Симулятор начнёт с нуля, но в реальной микросхеме после включения там может быть что угодно.', en: 'The simulator starts it at zero, but a real chip may power up with any value.' }, [signal])
    }
  }
  const combinationalBlock = (always: Always, events: Always['sensitivity'], scope: Scope) => {
    const process = newProcess(false), ctx: Context = { scope, process }
    execute(always.body, ctx, process)
    for (const [signal, value] of process.env.blocking) {
      const spans = process.spans.get(signal)!, latched = value.undef & value.touched
      if (latched) {
        const gap = process.gaps.get(signal) ?? spans[0]
        complain('error', 'latch', gap, { ru: `${signal.name} получает значение не во всех ветках — схема должна «запомнить» старое, получится защёлка (latch).`, en: `${signal.name} is not assigned on every path, so the circuit would have to remember the old value (a latch).` },
          { ru: `Добавьте else / default или задайте значение по умолчанию в начале блока: ${signal.name} = 0;`, en: `Add an else / default, or a default value at the top of the block: ${signal.name} = 0;` }, [signal], spans)
      }
      for (let low = 0; low < signal.width;) { // one driver per contiguous run of assigned bits
        if (!((value.touched >> BigInt(low)) & 1n)) { low++; continue }
        let high = low
        while (high < signal.width && (value.touched >> BigInt(high)) & 1n) high++
        drive(signal, low, high - low, builder.slice(value.ref, low, high - low, spans[0]), spans[0])
        low = high
      }
    }
    if (events !== '*') {
      const listed = new Set(events.map(e => e.name)), missing = [...namesIn(always.body)].filter(([name]) => !listed.has(name) && scope.signals.has(name) && !process.env.blocking.has(scope.signals.get(name)!))
      if (missing.length) complain('warning', 'sensitivity', events[0].span, { ru: `В списке событий не хватает: ${missing.map(m => m[0]).join(', ')}.`, en: `The event list is missing: ${missing.map(m => m[0]).join(', ')}.` }, { ru: 'Пишите always @(*) — тогда список составится сам.', en: 'Write always @(*) and the list is built for you.' })
    }
  }
  const alwaysBlock = (always: Always, scope: Scope) => {
    const events = always.sensitivity
    if (events === '*' || events.every(e => !e.edge)) { combinationalBlock(always, events, scope); return }
    if (events.some(e => !e.edge)) stop('sensitivity', events.find(e => !e.edge)!.span, { ru: 'Нельзя смешивать posedge/negedge и обычные сигналы в одном списке.', en: 'posedge/negedge and plain signals cannot be mixed in one event list.' })
    sequentialBlock(always, events, scope)
  }

  // ---------- modules ----------
  const edges = new Map<string, 'posedge' | 'negedge'>()
  const open = (module: ModuleAst, path: string, overrides: Map<string, Constant>, hdl = path): Scope => {
    const scope: Scope = { module, path, hdl, params: new Map(), signals: new Map() }
    builder.path = path
    for (const name of module.ports) if (!module.declarations.some(d => d.name === name && d.direction)) complain('error', 'port-direction', module.nameSpan, { ru: `Для порта ${name} не указано направление.`, en: `Port ${name} has no direction.` }, { ru: `Добавьте input или output перед ${name}.`, en: `Add input or output before ${name}.` })
    declareAll(scope, module, overrides, '', '')
    return scope
  }
  /** Parameters and signals of a module or of one copy of a generate block, whose names get a prefix. */
  const declareAll = (scope: Scope, body: Body, overrides: Map<string, Constant>, prefix: string, hdlPrefix: string) => {
    const ctx: Context = { scope }
    for (const p of body.params) attempt(scope, p.span, () => {
      const value = (!p.local && overrides.get(p.name)) || constant(p.value, ctx)
      if (!value) return void stop('not-constant', p.value.span, { ru: `Параметр ${p.name} должен быть константой.`, en: `Parameter ${p.name} must be constant.` })
      if (p.range) { const width = Math.abs(integer(p.range.msb, ctx, { ru: 'Ширина', en: 'The width' }) - integer(p.range.lsb, ctx, { ru: 'Ширина', en: 'The width' })) + 1; scope.params.set(p.name, { value: value.value & maskFor(width), width, signed: false }) }
      else scope.params.set(p.name, value)
    })
    for (const d of body.declarations) attempt(scope, d.span, () => {
      const what = { ru: 'Граница шины', en: 'A bus bound' }
      const msb = d.range ? integer(d.range.msb, ctx, what) : d.net === 'integer' ? 31 : 0, lsb = d.range ? integer(d.range.lsb, ctx, what) : 0, width = Math.abs(msb - lsb) + 1
      if (width > MAX_WIDTH) stop('too-large', d.span, { ru: `${d.name}: ширина ${width} бит больше допустимых ${MAX_WIDTH}.`, en: `${d.name}: ${width} bits exceeds the ${MAX_WIDTH}-bit limit.` })
      const { path } = scope, shown = prefix + d.name, hier = path ? `${path}.${shown}` : shown, hdl = `${scope.hdl ? `${scope.hdl}.` : ''}${hdlPrefix}${d.name}`
      if (signals.has(hier)) stop('redeclared', d.span, { ru: `Сигнал ${shown} уже объявлен.`, en: `Signal ${shown} is already declared.` })
      const signal: Signal = { name: shown, hier, path, hdl: hdl === hier ? undefined : hdl, declaration: d, width, msb, lsb, signed: d.signed, drivers: [], readSpans: [] }
      if (d.array) {
        const a = integer(d.array.msb, ctx, what), b = integer(d.array.lsb, ctx, what), depth = Math.abs(a - b) + 1
        if (depth > MAX_DEPTH) stop('too-large', d.span, { ru: `${d.name}: ${depth} ячеек больше допустимых ${MAX_DEPTH}.`, en: `${d.name}: ${depth} words exceeds the ${MAX_DEPTH}-word limit.` })
        const node = builder.add('memory', shown, [], [], d.span, { names: [shown], memory: { depth, width, init: Array<bigint>(depth).fill(0n), reads: 0, writes: 0 } })
        signal.memory = { node, low: Math.min(a, b), depth, reads: new Map() }
      }
      scope.signals.set(d.name, signal)
      signals.set(hier, signal)
    })
  }
  const fill = (scope: Scope, depth: number, module: Body = scope.module, prefix = '', hdlPrefix = '') => {
    for (const d of module.declarations) if (d.init && scope.signals.has(d.name)) attempt(scope, d.span, () => {
      const signal = scope.signals.get(d.name)!
      if (d.net === 'wire') { drive(signal, 0, signal.width, assigned(d.init!, signal.width, { scope }, d.name, [signal]), d.span); return }
      const value = builder.constOf(assigned(d.init!, signal.width, { scope }, d.name, [signal]))
      if (value === undefined) stop('not-constant', d.init!.span, { ru: `Начальное значение ${d.name} должно быть константой.`, en: `The initial value of ${d.name} must be constant.` }, { ru: `Если это вычисляемый сигнал, объявите его как wire ${d.name} = ...;`, en: `If this is computed logic, declare it as wire ${d.name} = ...;` })
      signal.init = value
    })
    for (const block of module.initial) attempt(scope, block.span, () => {
      const process = newProcess(false, true)
      execute(block.body, { scope, process }, process)
      for (const [signal, value] of [...process.env.blocking, ...process.env.pending]) signal.init = builder.constOf(value.ref)
    })
    for (const a of module.assigns) attempt(scope, a.span, () => continuousAssign(scope, a.target, a.value, a.span))
    for (const a of module.always) attempt(scope, a.span, () => alwaysBlock(a, scope))
    for (const i of module.instances) attempt(scope, i.span, () => instantiate(scope, i, depth, prefix, hdlPrefix))
    module.generates.forEach((g, i) => attempt(scope, g.span, () => expand(scope, g, depth, prefix, hdlPrefix, i)))
    for (const span of module.errors) errorNode(scope.path, span)
  }
  const expand = (outer: Scope, g: Generate, depth: number, prefix: string, hdlPrefix: string, order: number) => {
    const build = (block: GenerateBlock, short: string, long: string, extra?: [string, bigint]) => {
      const scope: Scope = { ...outer, params: new Map(outer.params), signals: new Map(outer.signals) }
      if (extra) scope.params.set(extra[0], { value: extra[1] & maskFor(32), width: 32, signed: true })
      declareAll(scope, block.body, new Map(), short, long)
      fill(scope, depth, block.body, short, long)
      builder.path = outer.path
    }
    const ctx: Context = { scope: outer }, what = { ru: 'Условие generate', en: 'The generate condition' }
    const single = (block?: GenerateBlock) => { if (block) build(block, block.label ? `${prefix}${block.label}_` : prefix, block.label ? `${hdlPrefix}${block.label}.` : hdlPrefix) }
    if (g.kind === 'if' && !constant(g.cond, ctx)) stop('not-constant', g.cond.span, { ru: 'if стоит вне always, а его условие меняется во время работы.', en: 'This if is outside always, but its condition changes while the circuit runs.' }, { ru: 'Поместите if внутрь always @(*) или always @(posedge clk). Вне always он лишь выбирает, что собирать.', en: 'Move the if into always @(*) or always @(posedge clk). Outside always it only chooses what to build.' })
    if (g.kind === 'if') { single(integer(g.cond, ctx, what) ? g.yes : g.no); return }
    if (g.kind === 'case') { const value = integer(g.subject, ctx, what); single(g.arms.find(a => a.labels.some(l => integer(l, ctx, what) === value))?.block ?? g.fallback); return }
    const label = g.block.label ?? `genblk${order + 1}`
    let index = BigInt(integer(g.init, ctx, what))
    for (let n = 0; ; n++) {
      const step: Context = { scope: { ...outer, params: new Map([...outer.params, [g.variable, { value: index & maskFor(32), width: 32, signed: true }]]) } }
      if (!integer(g.cond, step, what)) break
      if (n >= MAX_LOOP) stop('loop-limit', g.span, { ru: `Цикл generate делает больше ${MAX_LOOP} копий.`, en: `The generate loop makes more than ${MAX_LOOP} copies.` })
      build(g.block, `${prefix}${label}_${index}_`, `${hdlPrefix}${label}[${index}].`, [g.variable, index])
      index = BigInt(integer(g.step, step, what))
    }
  }
  const bind = (connections: Connection[], names: string[], span: SourceSpan, what: LocalizedText, module: string): Map<string, Connection> => {
    const result = new Map<string, Connection>()
    connections.forEach((c, i) => {
      const name = c.name ?? names[i]
      if (!name) stop('port-count', c.span, { ru: `Лишнее подключение: у модуля ${module} только ${names.length} ${what.ru}.`, en: `Too many connections: module ${module} has only ${names.length} ${what.en}.` })
      if (!names.includes(name!)) { complain('error', 'unknown-port', c.span, { ru: `У модуля ${module} нет «${name}».`, en: `Module ${module} has no "${name}".` }, { ru: `Доступно: ${names.join(', ') || '—'}.`, en: `Available: ${names.join(', ') || '—'}.` }); return }
      result.set(name!, c)
    })
    void span
    return result
  }
  const instantiate = (parent: Scope, source: ModuleAst['instances'][number], depth: number, prefix = '', hdlPrefix = '') => {
    const instance = { ...source, name: prefix + source.name }
    const module = modules.find(m => m.name === instance.module)
    if (!module) return void stop('unknown-module', instance.span, { ru: `Модуль «${instance.module}» не найден.`, en: `Module "${instance.module}" was not found.` }, { ru: `Есть модули: ${modules.map(m => m.name).join(', ')}.`, en: `Defined modules: ${modules.map(m => m.name).join(', ')}.` })
    if (depth > 12) return void stop('recursion', instance.span, { ru: `Модуль ${instance.module} бесконечно вложен сам в себя.`, en: `Module ${instance.module} instantiates itself endlessly.` })
    const ctx: Context = { scope: parent }, path = parent.path ? `${parent.path}.${instance.name}` : instance.name
    if (instances.some(i => i.path === path) || parent.signals.has(instance.name)) return void stop('redeclared', instance.span, { ru: `Имя ${instance.name} уже занято.`, en: `The name ${instance.name} is already used.` })
    instances.push({ path, name: instance.name, module: module.name, span: instance.span })
    const overrides = new Map<string, Constant>()
    for (const [name, c] of bind(instance.params, module.params.filter(p => !p.local).map(p => p.name), instance.span, { ru: 'параметров', en: 'parameters' }, module.name)) {
      const value = c.value && constant(c.value, ctx)
      if (!value) return void stop('not-constant', c.span, { ru: `Параметр ${name} должен быть константой.`, en: `Parameter ${name} must be constant.` })
      overrides.set(name, value)
    }
    const child = open(module, path, overrides, `${parent.hdl ? `${parent.hdl}.` : ''}${hdlPrefix}${source.name}`), ports = module.ports.filter(name => child.signals.get(name)?.declaration.direction), wires = bind(instance.ports, ports, instance.span, { ru: 'портов', en: 'ports' }, module.name)
    for (const name of ports) attempt(parent, wires.get(name)?.span ?? instance.span, () => {
      const inner = child.signals.get(name)!, connection = wires.get(name), span = connection?.span ?? instance.span
      const checkWidth = (outer: number) => { if (outer !== inner.width) complain('warning', 'port-width', span, { ru: `Порт ${name} шириной ${inner.width} бит подключён к ${outer}-битному сигналу.`, en: `${inner.width}-bit port ${name} is connected to a ${outer}-bit signal.` }, { ru: 'Сделайте ширины одинаковыми, иначе биты потеряются или добавятся нули.', en: 'Make the widths equal; otherwise bits are lost or padded with zeros.' }, [inner]) }
      const pin = (ref: Ref, direction: 'input' | 'output') => { const saved = builder.path; builder.path = path; const node = builder.add('port', name, [['in', name, ref]], [['out', name, inner.width]], span, { pin: direction }); builder.path = saved; return { node: node.id, port: 'out', width: inner.width } }
      if (inner.declaration.direction === 'input') {
        if (!connection?.value) complain('warning', 'unconnected', span, { ru: `Вход ${name} модуля ${instance.name} никуда не подключён и читается как 0.`, en: `Input ${name} of ${instance.name} is not connected and reads as 0.` }, { ru: `Подключите его: .${name}(сигнал).`, en: `Connect it: .${name}(signal).` }, [inner])
        else checkWidth(isConst(connection.value, ctx) && !(connection.value.kind === 'num' && connection.value.num.width) ? inner.width : widthOf(connection.value, ctx))
        const value = connection?.value ? generate(connection.value, Math.max(inner.width, widthOf(connection.value, ctx)), signedOf(connection.value, ctx), inner.width, ctx) : builder.constant(0n, inner.width, span)
        inner.drivers.push({ low: 0, width: inner.width, ref: pin(value, 'input'), span })
        return
      }
      const out = pin(netRef(inner), 'output')
      inner.readSpans.push(span)
      if (!connection?.value) return
      const list = targets(connection.value, ctx), width = list.reduce((s, t) => s + t.width, 0)
      checkWidth(width)
      for (const t of list) if (t.signal.declaration.net === 'reg' || t.dynamic || t.address) stop('assign-to-reg', t.span, { ru: `Выход модуля нужно подключать к проводу wire, а ${t.signal.name} — не провод.`, en: `A module output must drive a wire, but ${t.signal.name} is not one.` }, { ru: `Объявите wire ${t.signal.name}.`, en: `Declare wire ${t.signal.name}.` }, [t.signal])
      distribute(list, builder.resize(out, width, false, span), span, (t, part) => drive(t.signal, t.low, t.width, part, span))
    })
    fill(child, depth + 1)
    builder.path = parent.path
  }

  const scope = open(top, '', new Map())
  for (const name of top.ports) {
    const signal = scope.signals.get(name)
    if (signal?.declaration.direction === 'input') { const node = builder.add('input', name, [], [['out', name, signal.width]], signal.declaration.span, { names: [name] }, `in:${name}`); signal.drivers.push({ low: 0, width: signal.width, ref: { node: node.id, port: 'out', width: signal.width }, span: signal.declaration.span }) }
    if (signal?.declaration.direction === 'output') { builder.add('output', name, [['in', name, netRef(signal)]], [], signal.declaration.span, {}, `out:${name}`); signal.readSpans.push(signal.declaration.span) }
  }
  fill(scope, 0)
  registerEdges.set(builder, edges)
  return { builder, signals, instances, blame }
}

/** Clock edge of each register or memory draft, kept beside the builder because it never reaches the shared netlist. */
export const registerEdges = new WeakMap<Builder, Map<string, 'posedge' | 'negedge'>>()
export type { NamedSignal, Port }

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => { next.push(j === 0 ? i : Math.min(up + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); return next }, [])
  return row[b.length]
}
