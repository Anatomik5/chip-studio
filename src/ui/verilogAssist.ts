import { acceptCompletion, autocompletion, startCompletion, type Completion } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import { Prec } from '@codemirror/state'
import { EditorView, hoverTooltip, keymap } from '@codemirror/view'
import type { HdlSymbol, Lang, SourceSpan, SymbolIndex } from '../types/netlist'

export interface Assist {
  index: SymbolIndex
  offset: number
  pending: boolean
  jump(span: SourceSpan): void
  list(symbol: HdlSymbol): void
}

const keywords = 'module endmodule input output wire reg logic signed parameter localparam assign always always_ff always_comb posedge negedge begin end if else case default endcase generate endgenerate for function endfunction'.split(' ')
const detail = (s: HdlSymbol, lang: Lang) => [s.kind, s.range, s.width && (s.width + (lang === 'ru' ? ' бит' : ' bit'))].filter(Boolean).join(' · ')

export function verilogAssist(read: () => Assist | undefined, lang: Lang) {
  function lookup(view: EditorView, pos: number) {
    const ctx = read()
    if (!ctx || ctx.pending) return
    const word = view.state.wordAt(pos)
    if (!word) return
    const symbol = ctx.index.occurrences.get(ctx.offset + word.from)
    if (symbol && symbol.name === view.state.sliceDoc(word.from, word.to)) return { ctx, word, symbol }
  }
  function navigate(view: EditorView, refs: boolean, pos = view.state.selection.main.head) {
    const hit = lookup(view, pos)
    if (!hit) return false
    if (refs) hit.ctx.list(hit.symbol)
    else hit.ctx.jump(hit.symbol.definition)
    return true
  }
  return [
    autocompletion({
      activateOnTypingDelay: 160,
      override: [context => {
        const ctx = read()
        if (!ctx) return null
        const node = syntaxTree(context.state).resolveInner(context.pos, -1)
        if (/comment|string|number/i.test(node.name)) return null
        const word = context.matchBefore(/[a-zA-Z_]\w*/)
        if (!context.explicit && (!word || word.text.length < 2)) return null
        const from = word?.from ?? context.pos
        const position = from + ctx.offset
        const scope = ctx.index.scopes.find(s => s.span.from <= position && position <= s.span.to)
        const options: Completion[] = []
        for (const symbol of [...scope?.symbols ?? [], ...ctx.index.modules]) {
          options.push({ label: symbol.name, type: symbol.kind === 'module' ? 'class' : 'variable',
            detail: detail(symbol, lang), boost: symbol.kind === 'module' ? 1 : 8 })
        }
        for (const label of keywords) options.push({ label, type: 'keyword' })
        return { from, options, validFor: /^\w*$/ }
      }],
    }),
    Prec.highest(keymap.of([
      { key: 'Ctrl-Space', run: startCompletion },
      { key: 'Tab', run: acceptCompletion },
      { key: 'F12', run: view => navigate(view, false) },
      { key: 'Shift-F12', run: view => navigate(view, true) },
    ])),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false
        const pos = view.posAtCoords(event)
        return pos !== null && navigate(view, event.shiftKey, pos)
      },
    }),
    hoverTooltip((view, pos) => {
      const hit = lookup(view, pos)
      if (!hit) return null
      const { symbol, word } = hit
      return { pos: word.from, end: word.to, above: true, create() {
        const dom = document.createElement('div')
        dom.className = 'symbol-tip'
        const name = document.createElement('strong')
        name.textContent = [symbol.owner, symbol.name].filter(Boolean).join('.')
        const info = document.createElement('div')
        info.textContent = detail(symbol, lang)
        dom.append(name, info)
        for (const refs of [false, true]) {
          const button = document.createElement('button')
          button.textContent = refs ? (lang === 'ru' ? 'Использования' : 'References') + ' (' + symbol.uses.length + ') · Shift F12'
            : (lang === 'ru' ? 'Объявление' : 'Definition') + ' · F12'
          button.onclick = () => navigate(view, refs, pos)
          dom.append(button)
        }
        return { dom }
      } }
    }, { hoverTime: 300 }),
  ]
}
