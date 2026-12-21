import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, indentUnit, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { verilog } from '@codemirror/legacy-modes/mode/verilog'
import { lintGutter, setDiagnostics } from '@codemirror/lint'
import { unifiedMergeView } from '@codemirror/merge'
import { Annotation, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers, type DecorationSet } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useEffect, useRef } from 'react'
import type { Diagnostic } from '../types/netlist'
import { useLang } from './lang'
import { wordHints } from './wordHints'
import { verilogAssist, type Assist } from './verilogAssist'

const palette = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--syn-keyword)', fontWeight: '600' }, { tag: tags.number, color: 'var(--syn-number)' }, { tag: tags.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: tags.string, color: 'var(--syn-string)' }, { tag: tags.operator, color: 'var(--syn-operator)' }, { tag: tags.meta, color: 'var(--syn-meta)' }, { tag: tags.atom, color: 'var(--syn-number)' },
])
const external = Annotation.define<boolean>()
export type LineMarks = Map<number, string>
const setMarks = StateEffect.define<LineMarks>()
const markField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let result = decorations.map(transaction.changes)
    for (const effect of transaction.effects) if (effect.is(setMarks)) {
      const builder = new RangeSetBuilder<Decoration>()
      for (const [line, name] of [...effect.value].sort((a, b) => a[0] - b[0])) if (line >= 1 && line <= transaction.state.doc.lines) { const at = transaction.state.doc.line(line).from; builder.add(at, at, Decoration.line({ class: name })) }
      result = builder.finish()
    }
    return result
  },
  provide: field => EditorView.decorations.from(field),
})
const verilogLanguage = StreamLanguage.define(verilog)
const shared = (language: boolean): Extension[] => [lineNumbers(), language ? verilogLanguage : [], syntaxHighlighting(palette), bracketMatching(), EditorState.tabSize.of(2), indentUnit.of('  ')]

interface Props { value: string; onChange?(value: string): void; diagnostics?: Diagnostic[]; marks?: LineMarks; reveal?: { line: number; nonce: number }; label: string; plain?: boolean; /** Explain Verilog words on hover. */ hints?: boolean; onLine?(line: number): void }
export type TabMemory = Map<string, { state: EditorState; top: number; left: number }>
export default function CodeEditor({ value, onChange, diagnostics, marks, reveal, label, plain, hints, onLine, memory, tab, assist, jump, onGutter }: Props & {
  onGutter?(line:number):void
  memory?: TabMemory; tab?: string; assist?: Assist; jump?: { from: number; to: number }
}) {
  const assistance = useRef(assist)
  const gutterClick=useRef(onGutter)
  gutterClick.current=onGutter
  const interactive=!!onGutter
  assistance.current = assist
  const enabled = !!assist
  const host = useRef<HTMLDivElement>(null), editor = useRef<EditorView | null>(null), callbacks = useRef({ onChange, onLine }), { lang, pick } = useLang()
  callbacks.current = { onChange, onLine }
  const readOnly = !onChange
  useEffect(() => {
    const extensions: Extension[] = [
      interactive?lineNumbers({domEventHandlers:{mousedown(view,block,event){
        if((event as MouseEvent).button!==0)return false
        gutterClick.current?.(view.state.doc.lineAt(block.from).number)
        event.preventDefault()
        return true
      }}}):[],
      enabled ? verilogAssist(() => assistance.current, lang) : [],
      ...shared(!plain), history(), drawSelection(), markField, diagnostics ? lintGutter() : [], hints ? wordHints(lang) : [], readOnly ? EditorState.readOnly.of(true) : highlightActiveLine(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]), EditorView.contentAttributes.of({ 'aria-label': label }),
      EditorView.updateListener.of(update => {
        if (update.docChanged && !update.transactions.some(tr => tr.annotation(external))) callbacks.current.onChange?.(update.state.doc.toString())
        if (update.selectionSet && !update.docChanged) callbacks.current.onLine?.(update.state.doc.lineAt(update.state.selection.main.head).number)
      }),
    ]
    const saved = tab !== undefined ? memory?.get(tab) : undefined
    // Replace listeners on restore. The old editor's callbacks refer to a different file.
    const restore = saved && saved.state.doc.toString() === value
    const state = restore ? saved.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state : EditorState.create({ doc: value, extensions })
    const view = new EditorView({ parent: host.current!, state })
    if (restore) view.scrollDOM.scrollTo(saved.left, saved.top)
    editor.current = view
    return () => {
      if (memory && tab !== undefined) {
        memory.delete(tab)
        if (memory.size >= 24) memory.delete(memory.keys().next().value!)
        memory.set(tab, { state: view.state, top: view.scrollDOM.scrollTop, left: view.scrollDOM.scrollLeft })
      }
      view.destroy()
    }
    // The editor is created once; the effects below keep it in step with the props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label, plain, readOnly, hints, lang, memory, tab, enabled,interactive])
  useEffect(() => {
    const view = editor.current
    if (view && view.state.doc.toString() !== value.replace(/\r\n/g, '\n')) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: external.of(true) })
  }, [value])
  useEffect(() => {
    const view = editor.current
    if (!view) return
    const length = view.state.doc.length, clip = (n: number) => Math.min(n, length)
    const items = (diagnostics ?? []).filter(d => d.span.from >= 0 && d.span.from <= length).map(d => {
      const from = clip(d.span.from), to = clip(Math.max(d.span.to, d.span.from + 1))
      const word = view.state.sliceDoc(from, to)
      const ctx = assistance.current
      const offset = from + (ctx?.offset ?? 0)
      const scope = ctx?.index.scopes.find(s => s.span.from <= offset && offset < s.span.to)
      const matches = d.code === 'undeclared' && /^[a-zA-Z_]\w*$/.test(word)
        ? scope?.symbols.filter(s => s.name !== word && s.name.toLowerCase() === word.toLowerCase()) : undefined
      const replacement = matches?.length === 1 ? matches[0].name : undefined
      return { from, to, severity: d.severity, message: pick(d.message) + (d.hint ? '\n' + pick(d.hint) : ''),
        actions: replacement ? [{
          name: (lang === 'ru' ? 'Заменить на ' : 'Replace with ') + replacement,
          apply(editor: EditorView, start: number, end: number) {
            if (editor.state.sliceDoc(start, end) === word) editor.dispatch({ changes: { from: start, to: end, insert: replacement } })
          },
        }] : undefined }
    })
    view.dispatch(setDiagnostics(view.state, items))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagnostics, label, plain, readOnly, hints, lang])
  useEffect(() => { editor.current?.dispatch({ effects: setMarks.of(marks ?? new Map()) }) }, [marks, value, label, plain, readOnly, hints, lang])
  useEffect(() => {
    const view = editor.current
    if (!view || !reveal || reveal.line > view.state.doc.lines) return
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(reveal.line).from, { y: 'center' }) })
  }, [reveal])
  useEffect(() => {
    const view = editor.current
    if (!jump || !view || jump.from < 0 || jump.to > view.state.doc.length) return
    view.dispatch({ selection: { anchor: jump.from, head: jump.to }, effects: EditorView.scrollIntoView(jump.from, { y: 'center' }) })
    view.focus()
  }, [jump])
  return <div className="code-editor" ref={host} />
}

/** Read-only comparison of the current code and a proposed change. */
export function CodeDiff({ before, after, plain }: { before: string; after: string; plain?: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = new EditorView({ parent: host.current!, state: EditorState.create({ doc: after.replace(/\r\n/g, '\n'), extensions: [...shared(!plain), EditorState.readOnly.of(true), EditorView.editable.of(false), unifiedMergeView({ original: before.replace(/\r\n/g, '\n'), mergeControls: false, collapseUnchanged: { margin: 2, minSize: 4 } })] }) })
    return () => view.destroy()
  }, [before, after, plain])
  return <div className="code-editor code-diff" ref={host} />
}
