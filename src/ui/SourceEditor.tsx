import { useEffect, useMemo, useState } from 'react'
import { freeName, isData, isHeader, joinFiles, modulesIn, splitFiles, topOf, type SourceFile } from '../engine/files'
import type { Diagnostic, HdlSymbol, SourceSpan, SymbolIndex } from '../types/netlist'
import CodeEditor, { type LineMarks, type TabMemory } from './CodeEditor'
import { useLang } from './lang'

interface Props {
  symbols?: SymbolIndex; pending?: boolean
  activeFile?: string; onFile?(name: string): void
  source: string; onChange?(source: string): void; onAddFiles?(): void
  /** Global line numbers; they are translated to the open file here. */
  diagnostics?: Diagnostic[]; marks?: LineMarks; reveal?: { line: number; nonce: number }
  modules?: string[]; top?: string; label: string; hints?: boolean
}

/** Code editor with one tab per project file. */
export default function SourceEditor({ source, onChange, onAddFiles, diagnostics, marks, reveal, modules = [], top, label, hints, activeFile, onFile, symbols, pending }: Props) {
  const { t } = useLang(), files = useMemo(() => splitFiles(source), [source]), [localFile, setLocalFile] = useState(''), [renaming, setRenaming] = useState<string>(), [removing, setRemoving] = useState<string>()
  const wanted = activeFile ?? localFile, setWanted = onFile ?? setLocalFile
  const [memory] = useState<TabMemory>(() => new Map())
  const index = Math.max(0, files.findIndex(f => f.name === wanted)), file = files[index]
  const [refs, list] = useState<HdlSymbol>()
  const [jump, setJump] = useState<{ file: string; from: number; to: number }>()
  useEffect(() => { list(undefined); setJump(undefined) }, [source])
  const navigate = (span: SourceSpan) => {
    const target = files.find(f => f.from <= span.from && span.to <= f.from + f.text.length)
    if (!target) return
    setWanted(target.name)
    setJump({ file: target.name, from: span.from - target.from, to: span.to - target.from })
  }
  const assist = symbols && !file.off && !isData(file.name) ? { index: symbols, pending: !!pending, offset: file.from, jump: navigate, list } : undefined
  useEffect(() => {
    setRemoving(undefined)
    setRenaming(undefined)
    setJump(old => old?.file === file.name ? old : undefined)
  }, [index, file.name])
  const inside = (line: number, f: SourceFile) => line >= f.firstLine && line < f.firstLine + f.text.split('\n').length
  useEffect(() => {
    const target = reveal && files.find(f => inside(reveal.line, f))
    if (target) setWanted(target.name)
    // Only a new request may switch tabs, not every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal])
  const local = useMemo(() => {
    const result: LineMarks = new Map()
    for (const [line, name] of marks ?? []) if (inside(line, file)) result.set(line - file.firstLine + 1, name)
    return result
  }, [marks, file])
  const own = useMemo(() => diagnostics?.filter(d => inside(d.span.line, file)).map(d => ({ ...d, span: { ...d.span, from: d.span.from - file.from, to: d.span.to - file.from } })), [diagnostics, file])
  const target = useMemo(() => reveal && inside(reveal.line, file) ? { line: reveal.line - file.firstLine + 1, nonce: reveal.nonce } : undefined, [reveal, file])

  const commit = (next: Pick<SourceFile, 'name' | 'text' | 'off'>[], nextTop = topOf(source)) => onChange?.(joinFiles(next, nextTop))
  const named = () => files.map((f, i) => ({ ...f, name: f.name || (i === 0 ? `${modulesIn(f.text)[0] ?? 'main'}.v` : 'main.v') }))
  const replace = (change: Partial<SourceFile>) => commit(files.map((f, i) => i === index ? { ...f, ...change } : f))
  const create = () => {
    const list = named(), name = freeName(list, 'module.v'), stem = name.replace(/\.v$/, '')
    commit([...list, { name, off: false, text: `module ${stem === 'module' ? 'my_module' : stem}(\n  input  a,\n  output y\n);\n  assign y = a;\nendmodule\n` }])
    setWanted(name)
  }
  const rename = (value: string) => {
    setRenaming(undefined)
    const clean = value.trim().replace(/[\\/:*?"<>|\n]/g, ''), name = /\.s?vh?$/i.test(clean) || isData(clean) ? clean : `${clean}.v`
    if (!clean || name === file.name) return
    const free = freeName(files.filter((_, i) => i !== index), name)
    commit(named().map((f, i) => i === index ? { ...f, name: free } : f))
    setWanted(free)
  }
  const remove = () => { setRemoving(undefined); commit(files.filter((_, i) => i !== index)); setWanted(files[index ? index - 1 : 1].name) }
  const bad = (f: SourceFile) => diagnostics?.some(d => d.severity === 'error' && inside(d.span.line, f)), several = files.length > 1
  return <div className="source-editor">
    {(several || onChange) && <div className="file-bar" data-tour="files">
      <div className="file-tabs" role="tablist" aria-label={t('Файлы проекта', 'Project files')}>
        {files.map((f, i) => renaming !== undefined && i === index
          ? <input key={i} autoFocus defaultValue={f.name} aria-label={t('Имя файла', 'File name')} onFocus={e => e.target.select()} onBlur={e => rename(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(undefined) }} />
          : <button key={i} role="tab" aria-selected={i === index} className={`${bad(f) ? 'bad' : ''} ${f.off ? 'off' : ''}`} title={f.off ? t('Не участвует в сборке', 'Not compiled') : isData(f.name) ? t('Программа или содержимое памяти', 'A program or memory contents') : `${t('Модули', 'Modules')}: ${modulesIn(f.text).join(', ') || '—'}`} onClick={() => { setWanted(f.name); setRemoving(undefined) }} onDoubleClick={() => onChange && setRenaming(f.name)}>{f.name || `${modulesIn(f.text)[0] ?? 'main'}.v`}</button>)}
      </div>
      {onChange && <><button className="small" onClick={create}>{t('+ Новый файл', '+ New file')}</button><button className="small" onClick={onAddFiles}>{t('+ С диска', '+ From disk')}</button></>}
      {onChange && several && <span className="file-actions">
        <button className="link" onClick={() => setRenaming(file.name)}>{t('Переименовать', 'Rename')}</button>
        {!isHeader(file.name) && !isData(file.name) && <button className="link" onClick={() => replace({ off: !file.off })}>{file.off ? t('Включить в сборку', 'Include in build') : t('Исключить из сборки', 'Exclude from build')}</button>}
        {removing === file.name ? <><span>{t(`Удалить ${file.name}?`, `Delete ${file.name}?`)}</span><button className="link danger" onClick={remove}>{t('Да, удалить', 'Yes, delete')}</button><button className="link" onClick={() => setRemoving(undefined)}>{t('Нет', 'No')}</button></> : <button className="link" onClick={() => setRemoving(file.name)}>{t('Удалить', 'Delete')}</button>}
      </span>}
      {onChange && modules.length > 1 && <label className="top-module">{t('Главный модуль', 'Top module')} <select value={topOf(source) ?? ''} onChange={e => onChange(joinFiles(several || e.target.value ? named() : files, e.target.value || undefined))}><option value="">{t(`авто (${top ?? '—'})`, `auto (${top ?? '—'})`)}</option>{modules.map(m => <option key={m}>{m}</option>)}</select></label>}
    </div>}
    {file.off && <p className="file-note">{t('Этот файл не участвует в сборке. Обычно это тестбенч: он управляет схемой с помощью задержек, но сам схемой не является. Проверки здесь пишут на шаге «Проверка».', 'This file is not compiled. It is usually a testbench: it drives the circuit with delays but is not a circuit itself. Checks are written in the Verify step here.')}</p>}
    {/* A separate editor per file keeps undo history from crossing files. */}
    <CodeEditor assist={assist} jump={jump?.file === file.name ? jump : undefined} memory={memory} tab={file.name} key={`${index}:${file.name}`} value={file.text} onChange={onChange && (text => replace({ text }))} diagnostics={own} marks={local} reveal={target} label={several ? `${label}: ${file.name}` : label} hints={hints && !isData(file.name)} plain={isData(file.name)} />
    {refs && <section className="symbol-refs">
      <div><strong>{refs.name} · {t('Использования', 'References')} ({refs.uses.length})</strong>
        <button aria-label={t('Закрыть', 'Close')} onClick={() => list(undefined)}>×</button></div>
      {[refs.definition, ...refs.uses].map((span, i) => {
        const owner = files.find(f => f.from <= span.from && span.to <= f.from + f.text.length)
        if (!owner) return null
        const line = span.line - owner.firstLine + 1
        const end = source.indexOf('\n', span.to)
        const snippet = source.slice(source.lastIndexOf('\n', span.from - 1) + 1, end < 0 ? undefined : end).trim()
        return <button key={span.from} onClick={() => navigate(span)}><b>{i ? '' : '◆ '}{owner.name || 'main.v'}:{line}</b> {snippet}</button>
      })}
    </section>}
  </div>
}
