import type { HdlSymbol, Netlist, SourceSpan, SymbolIndex } from '../../types/netlist'
import type { ModuleAst } from './ast'
import type { Token } from './lexer'

/** Project offsets are shared with diagnostics. Reuse parser tokens so comments,
 * strings and disabled files cannot create references. */
export function indexSymbols(source: string, modules: ModuleAst[], tokens: Token[], netlist?: Netlist): SymbolIndex {
  const occurrences = new Map<number, HdlSymbol>()
  const widths = new Map<number, Set<number>>()
  for (const signal of Object.values(netlist?.signals ?? {})) {
    const key = signal.span.from
    if (!widths.has(key)) widths.set(key, new Set())
    widths.get(key)!.add(signal.width)
  }
  function define(name: string, kind: string, owner: string, span: SourceSpan): HdlSymbol {
    const definition = { ...span, to: span.from + name.length, endLine: span.line }
    const symbol = { name, kind, owner, definition, uses: [] }
    occurrences.set(span.from, symbol)
    return symbol
  }
  const scopes = modules.map(m => {
    const module = define(m.name, 'module', '', m.nameSpan)
    const locals = new Map<string, HdlSymbol>()
    for (const d of m.declarations) {
      const symbol = define(d.name, [d.direction, d.net, d.signed && 'signed'].filter(Boolean).join(' '), m.name, d.span)
      const values = widths.get(d.span.from)
      if (values?.size === 1) symbol.width = [...values][0]
      if (d.range) symbol.range = '[' + source.slice(d.range.msb.span.from, d.range.lsb.span.to) + ']'
      else symbol.width ??= d.net === 'integer' ? 32 : 1
      locals.set(d.name, symbol)
    }
    for (const p of m.params) locals.set(p.name, define(p.name, p.local ? 'localparam' : 'parameter', m.name, p.span))
    for (const f of m.functions) locals.set(f.name, define(f.name, 'function', m.name, f.span))
    return { module, locals, span: m.span, symbols: [...locals.values()] }
  })
  const byName = new Map(scopes.map(s => [s.module.name, s]))
  const bindings = new Map<number, HdlSymbol | undefined>()
  for (const m of modules) for (const instance of m.instances) {
    const target = byName.get(instance.module)
    bindings.set(instance.span.from, target?.module)
    for (const pin of [...instance.params, ...instance.ports]) {
      if (pin.name) bindings.set(pin.span.from, target?.locals.get(pin.name))
    }
  }
  // Includes can move token offsets backwards and forwards between files.
  const starts = new Map(scopes.map(s => [s.span.from, s]))
  let parent: typeof scopes[number] | undefined, inFunction = false
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], pos = token.span.from
    if (token.type === 'kw' && token.text === 'module') parent = starts.get(pos)
    if (token.type === 'kw' && token.text === 'endmodule') parent = undefined
    if (token.type === 'kw' && token.text === 'function') inFunction = true
    if (token.type === 'kw' && (token.text === 'endfunction' || token.text === 'module')) inFunction = false
    if (token.type !== 'id' || occurrences.has(pos) || inFunction || source.slice(pos, token.span.to) !== token.text) continue
    if (!parent || pos < parent.span.from || pos >= parent.span.to) continue
    const previous = tokens[i - 1]
    const symbol = previous?.text === '.' ? bindings.get(previous.span.from)
      : bindings.has(pos) ? bindings.get(pos) : parent.locals.get(token.text)
    if (!symbol || symbol.name !== token.text) continue
    occurrences.set(pos, symbol)
    symbol.uses.push(token.span)
  }
  return { modules: scopes.map(s => s.module), scopes, occurrences }
}
