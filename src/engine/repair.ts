import { compile } from './compile'
import { parseTests, runTest } from './testbench'
import { Reporter, tokenize, type Token } from './verilog/lexer'

export interface RepairCandidate { line: number; before: string; after: string; source: string }
export interface RepairOptions { budgetMs?: number; limit?: number; signal?: AbortSignal }

interface Edit { from: number; to: number; text: string; priority: number }
const alternatives: Record<string, string[]> = {
  '+': ['-'], '-': ['+'], '&': ['|', '^'], '|': ['&', '^'], '^': ['&', '|'], '&&': ['||'], '||': ['&&'],
  '==': ['!='], '!=': ['=='], '<': ['<=', '>', '>='], '<=': ['<', '>=', '>'], '>': ['>=', '<', '<='], '>=': ['>', '<=', '<'], '<<': ['>>'], '>>': ['<<'],
}
const orderMatters = new Set(['-', '<', '<=', '>', '>=', '<<', '>>', '/', '%'])

/** Typical beginner slips: swapped operands, wrong operator, missing inversion, off-by-one constant, wrong signal of the same width. */
function edits(source: string, tokens: Token[], widths: Map<string, number>): Edit[] {
  const result: Edit[] = [], text = (from: number, to: number) => source.slice(from, to)
  const simple = (t?: Token) => !!t && (t.type === 'id' || t.type === 'num')
  const names = [...widths.keys()]
  tokens.forEach((token, i) => {
    const { span } = token, before = tokens[i - 1], after = tokens[i + 1], replace = (value: string, priority: number) => result.push({ from: span.from, to: span.to, text: value, priority })
    if (token.type === 'sym') {
      const binary = simple(before) || before?.text === ')' || before?.text === ']'
      if (orderMatters.has(token.text) && simple(before) && simple(after) && !(token.text === '<=' && /^(;|begin|end|else|\)|:)$/.test(tokens[i - 2]?.text ?? '')))
        result.push({ from: before.span.from, to: after.span.to, text: text(after.span.from, after.span.to) + text(before.span.to, after.span.from) + text(before.span.from, before.span.to), priority: 0 })
      if (binary) for (const other of alternatives[token.text] ?? []) replace(other, 1)
      if (token.text === '!' || (token.text === '~' && !binary)) replace('', 1)
      if (token.text === '(' && before?.text === 'if') result.push({ from: span.to, to: span.to, text: '!', priority: 2 })
    }
    if (token.type === 'num' && token.num && !token.num.unknown) {
      const { value, width } = token.num, rewrite = (next: bigint) => replace(token.text.includes("'") ? `${width ?? ''}'d${next}` : String(next), 2)
      if (before?.text !== ':' && before?.text !== '[' && after?.text !== ':' && after?.text !== ']') { if (width === 1) rewrite(1n - value); else { rewrite(value + 1n); if (value > 0n) rewrite(value - 1n) } }
    }
    if (token.type === 'id' && widths.has(token.text) && before?.text !== '.') for (const name of names) if (name !== token.text && widths.get(name) === widths.get(token.text)) replace(name, 3)
  })
  return result.sort((a, b) => a.priority - b.priority)
}

/**
 * Searches for a one-place change that makes every test pass. Deterministic and offline.
 * Passing the tests does not prove a change is right, so callers must present results as candidates.
 */
export async function findRepairs(source: string, tests: string, { budgetMs = 6000, limit = 3, signal }: RepairOptions = {}): Promise<RepairCandidate[]> {
  const base = compile(source)
  if (!base.ok) return []
  const cases = parseTests(tests, base.netlist).tests
  // Failing tests first: almost every wrong candidate is rejected by the first one.
  const ordered = cases.map(t => ({ t, pass: runTest(base.netlist!, t).pass })).sort((a, b) => Number(a.pass) - Number(b.pass)).map(x => x.t)
  if (!cases.length || ordered.every(t => runTest(base.netlist!, t).pass)) return []
  const widths = new Map<string, number>()
  for (const s of Object.values(base.netlist!.signals)) if (s.kind !== 'memory' && s.name !== base.netlist!.clock) widths.set(s.name.split('.').pop()!, s.width)
  const found: RepairCandidate[] = [], started = Date.now()
  let breath = started
  for (const edit of edits(source, tokenize(source, new Reporter()).filter(t => t.type !== 'eof'), widths)) {
    if (signal?.aborted || found.length >= limit || Date.now() - started > budgetMs) break
    if (Date.now() - breath > 20) { await new Promise(resolve => setTimeout(resolve)); breath = Date.now() } // keep the window responsive
    const changed = source.slice(0, edit.from) + edit.text + source.slice(edit.to), result = compile(changed)
    if (!result.ok) continue
    const parsed = parseTests(tests, result.netlist)
    if (parsed.problems.length || !ordered.every(t => runTest(result.netlist!, t).pass)) continue
    const start = source.lastIndexOf('\n', edit.from - 1) + 1, end = source.indexOf('\n', edit.to)
    const lineOf = (code: string, shift: number) => code.slice(start, (end < 0 ? source.length : end) + shift).trim()
    found.push({ line: source.slice(0, edit.from).split('\n').length, before: lineOf(source, 0), after: lineOf(changed, changed.length - source.length), source: changed })
  }
  return found
}
