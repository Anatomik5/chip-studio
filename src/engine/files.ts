/**
 * A project is one text. When it has several files, marker comments separate them:
 *
 *   // @top stopwatch          optional: which module is the whole design
 *   // @file digit.v
 *   // @file old_tb.v [off]    kept in the project but not compiled
 *
 * Every tool (compiler, simulator, agent, repair) therefore keeps working with plain source and
 * global line numbers; only the interface translates them to "line 5 of digit.v".
 */
export interface SourceFile { name: string; text: string; off: boolean; /** Offset and 1-based line of the first character in the whole text. */ from: number; firstLine: number }

const marker = /^\/\/ @file (.+?)( \[off\])?[ \t]*$/
export const isHeader = (name: string) => /\.s?vh$/i.test(name)
/** Programs and memory contents: read by $readmemh, never compiled as Verilog. */
export const isData = (name: string) => /\.(hex|mem|s|asm)$/i.test(name)
export const unix = (text: string) => text.replace(/\r\n?/g, '\n')

export function topOf(source: string): string | undefined { return /^\/\/ @top (\w+)[ \t]*$/m.exec(source)?.[1] }

/** Always returns at least one file. Text before the first marker belongs to an unnamed file. */
export function splitFiles(source: string): SourceFile[] {
  const files: SourceFile[] = [], lines = source.split('\n')
  let current: SourceFile = { name: '', text: '', off: false, from: 0, firstLine: 1 }, offset = 0
  const close = (end: number) => { current.text = source.slice(current.from, Math.max(current.from, end)); if (current.name || current.text.replace(/^\/\/ @top .*$/m, '').trim() || !source.trim()) files.push(current) }
  lines.forEach((line, i) => {
    const found = marker.exec(line)
    if (found) { close(offset - 1); current = { name: found[1], text: '', off: !!found[2], from: offset + line.length + 1, firstLine: i + 2 } }
    offset += line.length + 1
  })
  close(source.length)
  return files.length ? files : [{ ...current, text: source }]
}
export function joinFiles(files: Pick<SourceFile, 'name' | 'text' | 'off'>[], top?: string): string {
  if (files.length === 1 && !files[0].name && !top) return files[0].text
  return [...(top ? [`// @top ${top}`] : []), ...files.map((f, i) => `${f.name || !i ? `// @file ${f.name || 'main.v'}${f.off ? ' [off]' : ''}\n` : ''}${f.text}`)].join('\n')
}
export const fileAt = (files: SourceFile[], line: number): SourceFile => [...files].reverse().find(f => line >= f.firstLine) ?? files[0]
/** "12" in a single-file project, "5 (digit.v)" otherwise. */
export function lineLabel(files: SourceFile[], line: number): string {
  if (files.length < 2) { const only = files[0]; return String(only?.name ? Math.max(1, line - only.firstLine + 1) : line) }
  const file = fileAt(files, line)
  return `${Math.max(1, line - file.firstLine + 1)} (${file.name || 'main.v'})`
}

export const modulesIn = (text: string) => [...text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\bmodule\s+([A-Za-z_]\w*)/g)].map(m => m[1])
/** A testbench drives a design with delays instead of describing hardware, so it cannot be compiled into a circuit. */
export function isTestbench(text: string): boolean {
  const code = text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  return /\binitial\b/.test(code) && (/(^|[\s;)])#\s*[\d(`A-Za-z_]/.test(code.replace(/#\s*\(\s*(\.|parameter)/g, '').replace(/\b\w+\s+#\s*\(/g, '')) || /\$(finish|stop|dumpvars)\b/.test(code)) && /\bmodule\s+\w+\s*(;|\(\s*\))/.test(code)
}
/** Adds a suffix until the name is free. */
export function freeName(files: { name: string }[], wanted: string): string {
  const [, stem, extension] = /^(.*?)(\.\w+)?$/.exec(wanted)!
  let name = wanted
  for (let n = 2; files.some(f => f.name.toLowerCase() === name.toLowerCase()); n++) name = `${stem}_${n}${extension ?? ''}`
  return name
}

/** A language model may return a whole project without the markers. Puts each module back into the file it came from. */
export function restoreFiles(before: string, after: string): string {
  const old = splitFiles(before)
  if (old.length < 2 || splitFiles(after).length > 1) return after
  const body = after.split('\n').filter(l => !marker.test(l) && !/^\/\/ @top /.test(l)).join('\n')
  // Comments directly above a module travel with it.
  const pieces = body.split(/(?<=\bendmodule\b[^\n]*\n)/), texts = new Map<string, string[]>(old.map(f => [f.name, []]))
  for (const piece of pieces) {
    if (!piece.trim()) continue
    const name = modulesIn(piece)[0], home = old.find(f => !f.off && name && modulesIn(f.text).includes(name))?.name ?? (name ? `${name}.v` : old[0].name)
    const list = texts.get(home)
    if (list) list.push(piece.trim()); else texts.set(home, [piece.trim()])
  }
  const files = [...texts].flatMap(([name, parts]) => { const source = old.find(f => f.name === name); return source && (source.off || isHeader(name) || isData(name)) ? [source] : parts.length ? [{ name, text: `${parts.join('\n\n')}\n`, off: false }] : [] })
  const top = topOf(after) ?? topOf(before)
  return joinFiles(files, top && files.some(f => modulesIn(f.text).includes(top)) ? top : undefined)
}
