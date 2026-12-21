import { isData, isHeader, splitFiles } from '../files'
import type { Diagnostic, LocalizedText, Severity, SourceSpan } from '../../types/netlist'

export interface NumberLiteral { value: bigint; unknown: bigint; width?: number; signed: boolean }
export interface Token { type: 'id' | 'kw' | 'num' | 'str' | 'sys' | 'sym' | 'eof'; text: string; span: SourceSpan; num?: NumberLiteral }

export const keywords = new Set(('module endmodule input output inout wire reg logic bit integer int genvar signed unsigned parameter localparam assign ' +
  'always always_ff always_comb always_latch initial begin end if else case casez casex endcase default for while repeat forever posedge negedge or ' +
  'generate endgenerate function endfunction task endtask typedef enum struct packed unique priority automatic wait').split(' '))

export class Reporter {
  readonly items: Diagnostic[] = []
  add(severity: Severity, code: string, span: SourceSpan, message: LocalizedText, hint?: LocalizedText, extra: Partial<Diagnostic> = {}) {
    if (this.items.some(d => d.code === code && d.span.from === span.from && d.message.en === message.en)) return
    this.items.push({ severity, code, span, message, hint, nodeIds: [], ...extra })
  }
}

/** Marks a line number inside a message; `compile` turns it into "12" or "5 (digit.v)". */
export const at = (line: number) => `\u2991${line}\u2992`
export const joinSpans = (a: SourceSpan, b: SourceSpan): SourceSpan => ({ from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), line: Math.min(a.line, b.line), endLine: Math.max(a.endLine, b.endLine) })

const symbols = ['<<<', '>>>', '===', '!==', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '**', '~&', '~|', '~^', '^~', '+:', '-:', '++', '--', '+=', '-=',
  '(', ')', '[', ']', '{', '}', ';', ',', ':', '.', '#', '@', '=', '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '?']
const ignoredDirectives = new Set(['timescale', 'default_nettype', 'celldefine', 'endcelldefine', 'resetall'])

export function tokenize(source: string, report: Reporter): Token[] {
  const tokens: Token[] = [], macros = new Map<string, Token[]>()
  const lineStarts = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lineStarts.push(i + 1)
  const lineAt = (offset: number) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1 } return lo + 1 }
  const spanOf = (from: number, to: number): SourceSpan => ({ from, to, line: lineAt(from), endLine: lineAt(Math.max(from, to - 1)) })
  let pos = 0
  const files = splitFiles(source), including: string[] = []
  /** Jumps over the inactive branch of an `ifdef, leaving `pos` after the matching `else, `elsif or `endif. */
  const skipBranch = (end: number): string => {
    const directive = /`(ifdef|ifndef|else|elsif|endif)\b|\/\/[^\n]*/g
    directive.lastIndex = pos
    for (let depth = 0, m = directive.exec(source); m && m.index < end; m = directive.exec(source)) {
      if (!m[1]) continue
      if (m[1].startsWith('if')) { depth++; continue }
      if (depth === 0) { pos = directive.lastIndex; return m[1] }
      if (m[1] === 'endif') depth--
    }
    pos = end
    return 'endif'
  }
  const condition = () => { const m = match(/[ \t]+([A-Za-z_]\w*)/y); if (m) pos += m[0].length; return !!m && macros.has(m[1]) }
  const match = (re: RegExp) => { re.lastIndex = pos; const m = re.exec(source); return m && m.index === pos ? m : null }

  const scan = (end: number, out: Token[]) => {
    while (pos < end) {
      const start = pos
      if (match(/\s+/y)) { pos += match(/\s+/y)![0].length; continue }
      if (source.startsWith('//', pos)) { const nl = source.indexOf('\n', pos); pos = nl < 0 ? source.length : nl; continue }
      if (source.startsWith('/*', pos)) {
        const close = source.indexOf('*/', pos + 2)
        if (close < 0) report.add('error', 'syntax', spanOf(pos, pos + 2), { ru: 'Комментарий /* не закрыт.', en: 'Comment /* is never closed.' }, { ru: 'Добавьте */ в конце комментария.', en: 'Add */ where the comment ends.' })
        pos = close < 0 ? source.length : close + 2; continue
      }
      if (source.startsWith('(*', pos) && !/^\(\*\s*\)/.test(source.slice(pos, pos + 40))) { // attribute
        const close = source.indexOf('*)', pos + 2); if (close > 0) { pos = close + 2; continue }
      }
      let m: RegExpExecArray | null
      if ((m = match(/`([A-Za-z_]\w*)/y))) {
        pos += m[0].length
        const lineEnd = source.indexOf('\n', pos) < 0 ? source.length : source.indexOf('\n', pos)
        if (ignoredDirectives.has(m[1])) { pos = lineEnd; continue }
        if (m[1] === 'define') {
          const name = match(/[ \t]+([A-Za-z_]\w*)(\()?/y)
          if (name && !name[2]) { pos += name[0].length; const body: Token[] = []; scan(lineEnd, body); macros.set(name[1], body) }
          else { report.add('error', 'unsupported', spanOf(start, lineEnd), { ru: 'Макросы с аргументами не поддерживаются.', en: 'Macros with arguments are not supported.' }); pos = lineEnd }
          continue
        }
        if (m[1] === 'undef') { const name = match(/[ \t]+([A-Za-z_]\w*)/y); if (name) { macros.delete(name[1]); pos += name[0].length } continue }
        if (m[1] === 'ifdef' || m[1] === 'ifndef') {
          let taken = condition() === (m[1] === 'ifdef')
          while (!taken) { const next = skipBranch(end); if (next === 'endif') break; taken = next === 'else' || condition() }
          continue
        }
        // Reached only at the end of a branch that was compiled: the alternatives are skipped.
        if (m[1] === 'else' || m[1] === 'elsif') { while (skipBranch(end) !== 'endif'); continue }
        if (m[1] === 'endif') continue
        if (m[1] === 'include') {
          const name = match(/[ \t]*"([^"\n]+)"/y), short = name?.[1].split(/[\\/]/).pop()?.toLowerCase(), file = files.find(f => f.name.toLowerCase() === short)
          pos = lineEnd
          if (!file) report.add('error', 'include', spanOf(start, lineEnd), { ru: `Файла «${name?.[1] ?? ''}» нет в проекте.`, en: `File "${name?.[1] ?? ''}" is not in the project.` }, { ru: 'Добавьте его кнопкой «+ Файл».', en: 'Add it with the "+ File" button.' })
          else if (isHeader(file.name) && !including.includes(file.name)) {
            const back = pos
            including.push(file.name)
            pos = file.from
            scan(file.from + file.text.length, out)
            including.pop()
            pos = back
          }
          continue
        }
        const macro = macros.get(m[1])
        if (macro) out.push(...macro.map(t => ({ ...t, span: spanOf(start, pos) })))
        else { report.add('error', 'macro', spanOf(start, pos), { ru: `Директива или макрос \`${m[1]} не определены.`, en: `Directive or macro \`${m[1]} is not defined.` }, { ru: 'Поддерживаются простые `define ИМЯ значение.', en: 'Simple `define NAME value macros are supported.' }) }
        continue
      }
      if ((m = match(/(\d[\d_]*)?\s*'([sS]?)([bBoOdDhH])\s*([0-9a-fA-FxXzZ?_]+)/y))) {
        pos += m[0].length
        const base = m[3].toLowerCase(), digits = m[4].replace(/_/g, '').toLowerCase()
        const bits = base === 'b' ? 1 : base === 'o' ? 3 : 4, span = spanOf(start, pos)
        let value = 0n, unknown = 0n, bad = false
        if (base === 'd') { if (/^\d+$/.test(digits)) value = BigInt(digits); else bad = true }
        else for (const ch of digits) {
          const isUnknown = 'xz?'.includes(ch), digit = isUnknown ? 0 : parseInt(ch, 16)
          if (digit >= 1 << bits) bad = true
          value = (value << BigInt(bits)) | BigInt(digit); unknown = (unknown << BigInt(bits)) | (isUnknown ? BigInt((1 << bits) - 1) : 0n)
        }
        if (bad) report.add('error', 'syntax', span, { ru: `Цифры «${m[4]}» не подходят к основанию '${base}.`, en: `Digits "${m[4]}" do not fit base '${base}.` }, { ru: "'b — двоичное, 'h — шестнадцатеричное, 'd — десятичное.", en: "'b is binary, 'h is hexadecimal, 'd is decimal." })
        const width = m[1] ? Number(m[1].replace(/_/g, '')) : undefined
        if (width === 0) report.add('error', 'syntax', span, { ru: 'Ширина числа не может быть 0.', en: 'A literal cannot be 0 bits wide.' })
        if (width && value >> BigInt(width)) report.add('warning', 'width-truncation', span, { ru: `Число ${m[4]} не помещается в ${width} бит — старшие биты потеряются.`, en: `${m[4]} does not fit in ${width} bits; the upper bits are lost.` }, { ru: `Увеличьте ширину: ${value.toString(2).length}'${base}${m[4]}.`, en: `Use a wider literal: ${value.toString(2).length}'${base}${m[4]}.` })
        const mask = width ? (1n << BigInt(width)) - 1n : undefined
        out.push({ type: 'num', text: m[0], span, num: { value: mask ? value & mask : value, unknown: mask ? unknown & mask : unknown, width: width || undefined, signed: !!m[2] } }); continue
      }
      if ((m = match(/\d[\d_]*(\.\d+)?/y))) {
        pos += m[0].length
        if (m[1]) report.add('error', 'unsupported', spanOf(start, pos), { ru: 'Дробные числа не синтезируются в железо.', en: 'Real numbers cannot be synthesized into hardware.' })
        out.push({ type: 'num', text: m[0], span: spanOf(start, pos), num: { value: BigInt(m[0].split('.')[0].replace(/_/g, '')), unknown: 0n, signed: true } }); continue
      }
      if ((m = match(/"(?:[^"\\\n]|\\.)*"/y))) { pos += m[0].length; out.push({ type: 'str', text: m[0], span: spanOf(start, pos) }); continue }
      if ((m = match(/\$[A-Za-z_]\w*/y))) { pos += m[0].length; out.push({ type: 'sys', text: m[0], span: spanOf(start, pos) }); continue }
      if ((m = match(/[A-Za-z_][\w$]*/y))) { pos += m[0].length; out.push({ type: keywords.has(m[0]) ? 'kw' : 'id', text: m[0], span: spanOf(start, pos) }); continue }
      const symbol = symbols.find(s => source.startsWith(s, pos))
      if (symbol) { pos += symbol.length; out.push({ type: 'sym', text: symbol, span: spanOf(start, pos) }); continue }
      pos++
      report.add('error', 'syntax', spanOf(start, pos), { ru: `Неожиданный символ «${source[start]}».`, en: `Unexpected character "${source[start]}".` }, { ru: 'Удалите его: в Verilog такого символа нет (проверьте раскладку клавиатуры).', en: 'Remove it: Verilog has no such character.' })
    }
  }
  // Headers are compiled where they are included; switched-off files are not compiled at all.
  for (const file of files) if (!file.off && !isHeader(file.name) && !isData(file.name)) { pos = file.from; scan(file.from + file.text.length, tokens) }
  tokens.push({ type: 'eof', text: '', span: spanOf(source.length, source.length) })
  return tokens
}
