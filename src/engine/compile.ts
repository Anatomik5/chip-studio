import type { CircuitNode, Diagnostic, NamedSignal, Netlist, SourceSpan, Wire } from '../types/netlist'
import { portKey, validateWire } from '../types/netlist'
import { lineLabel, splitFiles, topOf } from './files'
import { schedule } from './schedule'
import type { ModuleAst } from './verilog/ast'
import type { DraftNode, Ref } from './verilog/builder'
import { elaborate, registerEdges, type Elaboration, type Signal } from './verilog/elaborate'
import { at, Reporter, tokenize } from './verilog/lexer'
import { indexSymbols } from './verilog/symbols'
import type { SymbolIndex } from '../types/netlist'
import { parseVerilog } from './verilog/parser'

export interface CompileResult {
  symbols?: SymbolIndex
  /** Present whenever at least one module could be read, even if it has errors, so the faulty area can be shown. */
  netlist?: Netlist
  diagnostics: Diagnostic[]
  modules: string[]
  moduleLines: number[]
  top?: string
  /** True when there are no errors and the netlist can be simulated. */
  ok: boolean
}

/** Verilog source -> checked netlist plus diagnostics. Never throws on bad source. */
export function compile(source: string, requestedTop = topOf(source), editor = false): CompileResult {
  const report = new Reporter(), tokens = tokenize(source, report), modules = parseVerilog(source, report, tokens)
  const finish = (netlist?: Netlist, top?: string): CompileResult => {
    const files = splitFiles(source), place = (text: string) => text.replace(/\u2991(\d+)\u2992/g, (_, line) => lineLabel(files, Number(line)))
    for (const d of report.items) d.message = { ru: place(d.message.ru), en: place(d.message.en) }
    const rank = { error: 0, warning: 1, info: 2 }
    const diagnostics = [...report.items].sort((a, b) => rank[a.severity] - rank[b.severity] || a.span.from - b.span.from)
    const symbols = editor ? indexSymbols(source, modules, tokens, netlist) : undefined
    return { netlist, symbols, diagnostics, modules: modules.map(m => m.name), moduleLines: modules.map(m => m.nameSpan.line), top, ok: !!netlist && !diagnostics.some(d => d.severity === 'error') }
  }
  if (!modules.length) {
    if (!report.items.length) report.add('error', 'empty', { from: 0, to: 0, line: 1, endLine: 1 }, { ru: 'Здесь пока нет ни одного модуля.', en: 'There is no module here yet.' }, { ru: 'Начните с module имя(...); ... endmodule или попросите ИИ-наставника.', en: 'Start with module name(...); ... endmodule, or ask the AI tutor.' })
    return finish()
  }
  const top = pickTop(modules, requestedTop), result = elaborate(modules, top, report, splitFiles(source).filter(f => !f.off))
  return finish(finalize(result, top, report), top.name)
}

/** The top module is the one nobody instantiates; the largest wins if there are several. */
function pickTop(modules: ModuleAst[], requested?: string): ModuleAst {
  const used = new Set(modules.flatMap(m => m.instances.map(i => i.module))), candidates = modules.filter(m => !used.has(m.name))
  return modules.find(m => m.name === requested) ?? [...(candidates.length ? candidates : modules)].sort((a, b) => b.instances.length - a.instances.length || b.span.to - b.span.from - (a.span.to - a.span.from))[0]
}

/** Replaces net placeholders by real drivers, checks the result and emits validated wires. */
function finalize({ builder, signals, instances, blame }: Elaboration, top: ModuleAst, report: Reporter): Netlist {
  const { nodes } = builder, edges = registerEdges.get(builder)!
  const netDrivers = new Map<string, Ref>(), readers = new Map<string, Set<string>>(), resolving = new Set<string>()
  const zero = (signal: Signal, width: number) => { builder.path = signal.path; return builder.constant(0n, width, signal.declaration.span) }

  const driverOf = (signal: Signal): Ref => {
    const known = netDrivers.get(signal.hier)
    if (known) return known
    const sorted = [...signal.drivers].sort((a, b) => a.low - b.low), accepted: typeof sorted = []
    let end = 0
    for (const driver of sorted) {
      const clash = accepted.find(a => driver.low < a.low + a.width && a.low < driver.low + driver.width)
      if (clash) {
        const [first, second] = [clash.span, driver.span].sort((a, b) => a.from - b.from), before = report.items.length
        report.add('error', 'multiple-drivers', second, { ru: `Сигналом ${signal.name} управляют сразу из двух мест (строки ${at(first.line)} и ${at(second.line)}) — короткое замыкание.`, en: `Signal ${signal.name} is driven from two places (lines ${at(first.line)} and ${at(second.line)}): a short circuit.` },
          { ru: 'У каждого провода должен быть ровно один источник. Объедините условия через ? : или if/else.', en: 'Every wire needs exactly one source. Combine the conditions with ? : or if/else.' }, { related: [first], nodeIds: [clash.ref.node, driver.ref.node].filter(id => nodes.has(id)) })
        if (report.items.length > before) blame.set(report.items[before], [signal])
      } else accepted.push(driver)
    }
    const pieces: Ref[] = []
    for (const driver of accepted) { if (driver.low > end) pieces.unshift(zero(signal, driver.low - end)); pieces.unshift(driver.ref); end = driver.low + driver.width }
    if (end < signal.width) pieces.unshift(zero(signal, signal.width - end))
    const covered = accepted.reduce((s, d) => s + d.width, 0)
    if (covered < signal.width && (signal.readSpans.length || signal.declaration.direction === 'output')) {
      const output = signal.declaration.direction === 'output', whole = covered === 0
      const before = report.items.length
      report.add('warning', 'undriven', signal.declaration.span, whole
        ? { ru: `${output ? 'Выход' : 'Сигнал'} ${signal.name} ничем не управляется и всегда равен 0.`, en: `${output ? 'Output' : 'Signal'} ${signal.name} is never driven and is always 0.` }
        : { ru: `У сигнала ${signal.name} управляются только ${covered} из ${signal.width} бит.`, en: `Only ${covered} of ${signal.width} bits of ${signal.name} are driven.` },
      { ru: `Задайте ему значение, например: assign ${signal.name} = ...;`, en: `Give it a value, for example: assign ${signal.name} = ...;` })
      if (report.items.length > before) blame.set(report.items[before], [signal])
    }
    builder.path = signal.path
    const ref = pieces.length === 1 ? pieces[0] : builder.concat(pieces, signal.declaration.span)
    netDrivers.set(signal.hier, ref)
    return ref
  }
  /** Follows names and bus splits to the real source, so that bit i of a bus never appears to depend on bit j. */
  const resolve = (ref: Ref, reader?: string): Ref => {
    const key = `${ref.node}:${ref.port}`
    if (ref.node.startsWith('net:')) {
      const signal = signals.get(ref.node.slice(4))!
      if (reader) { const set = readers.get(signal.hier); if (set) set.add(reader); else readers.set(signal.hier, new Set([reader])) }
      if (resolving.has(key)) {
        report.add('error', 'comb-loop', signal.declaration.span, { ru: `${signal.name} определяется через самого себя.`, en: `${signal.name} is defined in terms of itself.` }, { ru: 'Разорвите петлю регистром или исправьте присваивание.', en: 'Break the loop with a register, or fix the assignment.' })
        return zero(signal, ref.width)
      }
      resolving.add(key)
      const result = resolve(driverOf(signal), reader)
      resolving.delete(key)
      return result
    }
    const node = nodes.get(ref.node)
    if (node?.kind !== 'slice' || resolving.has(key)) return ref
    resolving.add(key)
    const inner = resolve(node.inputs.in, ref.node), source = nodes.get(inner.node)
    let result = ref
    if (source?.kind === 'concat') {
      const part = builder.partOf(source, node.low!, ref.width)
      if (part) { builder.path = node.path; result = resolve(builder.slice(part.ref, part.low, ref.width, node.spans[0]), reader) }
    }
    resolving.delete(key)
    return result
  }

  // Resolving can create nodes (bus parts), so walk until no unseen node remains.
  for (const signal of signals.values()) if (!signal.memory) driverOf(signal)
  const done = new Set<string>()
  for (let progress = true; progress;) {
    progress = false
    for (const node of [...nodes.values()]) {
      if (done.has(node.id)) continue
      done.add(node.id); progress = true
      for (const port of Object.keys(node.inputs)) node.inputs[port] = resolve(node.inputs[port], node.id)
    }
  }
  const named: Record<string, NamedSignal> = {}
  for (const signal of signals.values()) {
    const { declaration, width, signed, path } = signal, name = signal.hier
    if (signal.memory) { named[name] = { name, path, node: signal.memory.node.id, port: '', width, signed, kind: 'memory', span: declaration.span, hdl: signal.hdl }; continue }
    const ref = resolve(driverOf(signal)), node = nodes.get(ref.node)!
    if (node.path === path && !['const', 'port', 'input', 'register'].includes(node.kind) && !node.names.includes(signal.name)) node.names.push(signal.name)
    named[name] = { name, path, node: ref.node, port: ref.port, width, signed, kind: path === '' && declaration.direction ? declaration.direction : signal.register ? 'register' : 'wire', span: declaration.span, hdl: signal.hdl }
  }

  // Unnamed logic that feeds nothing is scaffolding from constant folding and path guards.
  const uses = new Map<string, number>()
  for (const node of nodes.values()) for (const ref of Object.values(node.inputs)) uses.set(ref.node, (uses.get(ref.node) ?? 0) + 1)
  const keptBySignal = new Set(Object.values(named).map(s => s.node))
  const removable = (node: DraftNode) => !uses.get(node.id) && !keptBySignal.has(node.id) && ['const', 'op', 'mux', 'slice', 'concat', 'extend'].includes(node.kind)
  const queue = [...nodes.values()].filter(removable)
  for (let node = queue.pop(); node; node = queue.pop()) {
    nodes.delete(node.id)
    for (const ref of Object.values(node.inputs)) { uses.set(ref.node, uses.get(ref.node)! - 1); const source = nodes.get(ref.node); if (source && removable(source)) queue.push(source) }
  }

  const wires: Wire[] = [], index = new Map<string, CircuitNode>(nodes)
  for (const node of nodes.values()) for (const [port, ref] of Object.entries(node.inputs)) {
    const ends = { source: ref.node, sourcePort: ref.port, target: node.id, targetPort: port }, check = validateWire({ nodes: [] }, ends, index)
    if (!check.ok) throw new Error(`Internal compiler error: ${check.error} (${portKey(ref.node, ref.port)} -> ${portKey(node.id, port)})`)
    wires.push({ id: `${portKey(ref.node, ref.port)}>${portKey(node.id, port)}`, ...ends, width: check.width! })
  }
  const netlist: Netlist = {
    name: top.name, wires, instances, signals: named,
    nodes: [...nodes.values()].map(({ inputs: _, ...node }) => node),
  }
  markAliases(netlist, nodes)
  checkLoops(netlist, report)
  checkClocks(netlist, nodes, edges, report)
  for (const signal of signals.values()) {
    const { declaration: d } = signal
    if (signal.readSpans.length || d.direction === 'output' || d.net === 'integer') continue
    report.add('info', 'unused', d.span, { ru: `${d.direction === 'input' ? 'Вход' : 'Сигнал'} ${signal.name} нигде не используется.`, en: `${d.direction === 'input' ? 'Input' : 'Signal'} ${signal.name} is never used.` })
  }
  attachNodes(netlist, report, blame, readers)
  return netlist
}

/** `output pc` of the top module and the register `u_pc.pc` behind it are one value with two names. */
function markAliases(netlist: Netlist, drafts: Map<string, DraftNode>) {
  const origin = (signal: NamedSignal): string => { let ref = { node: signal.node, port: signal.port }; for (let node = drafts.get(ref.node)!; node.kind === 'port'; node = drafts.get(ref.node)!) ref = node.inputs.in; return portKey(ref.node, ref.port) }
  const outputs = new Map(Object.values(netlist.signals).filter(s => s.kind === 'output').map(s => [origin(s), s.name]))
  for (const signal of Object.values(netlist.signals)) if (signal.kind === 'register') { const name = outputs.get(origin(signal)); if (name) signal.aliasOf = name }
}

function checkLoops(netlist: Netlist, report: Reporter) {
  const byId = new Map(netlist.nodes.map(n => [n.id, n]))
  for (const loop of schedule(netlist).loops) {
    const members = loop.map(id => byId.get(id)!), names = [...new Set(members.flatMap(n => n.names))], spans = members.flatMap(n => n.spans).sort((a, b) => a.from - b.from)
    const what = names.length ? names.join(' → ') : members[0].label
    report.add('error', 'comb-loop', spans[0], { ru: `Комбинационная петля: ${what} зависит сам от себя без регистра.`, en: `Combinational loop: ${what} depends on itself with no register in between.` },
      { ru: 'Сигнал будет бесконечно гоняться по кругу. Разорвите петлю регистром: always @(posedge clk) ... <= ...;', en: 'The signal would chase itself forever. Break the loop with a register: always @(posedge clk) ... <= ...;' }, { nodeIds: loop, related: spans.slice(1, 6) })
  }
}

/** The simulator has exactly one clock: every register must be clocked by the same top-level input and edge. */
function checkClocks(netlist: Netlist, drafts: Map<string, DraftNode>, edges: Map<string, 'posedge' | 'negedge'>, report: Reporter) {
  const root = (ref: Ref): DraftNode => { const node = drafts.get(ref.node)!; return node.kind === 'port' ? root(node.inputs.in) : node }
  const clocked = netlist.nodes.filter(n => edges.has(n.id))
  for (const node of clocked) {
    const source = root(drafts.get(node.id)!.inputs.clk), edge = edges.get(node.id)!, span = node.spans[1] ?? node.spans[0]
    if (source.kind !== 'input') {
      report.add('error', 'derived-clock', span, { ru: `${node.label} тактируется не входом clk, а вычисленным сигналом.`, en: `${node.label} is clocked by computed logic instead of a clock input.` }, { ru: 'Тактируйте все регистры общим clk, а условие перенесите в if (enable).', en: 'Clock every register from the shared clk and move the condition into if (enable).' }, { nodeIds: [node.id, source.id] })
      continue
    }
    if (netlist.clock === undefined) { netlist.clock = source.label; netlist.clockEdge = edge }
    else if (netlist.clock !== source.label || netlist.clockEdge !== edge) report.add('error', 'multiple-clocks', span, { ru: `${node.label} работает от ${edge} ${source.label}, а остальные регистры — от ${netlist.clockEdge} ${netlist.clock}.`, en: `${node.label} uses ${edge} ${source.label}, but other registers use ${netlist.clockEdge} ${netlist.clock}.` }, { ru: 'Симулятор поддерживает один тактовый сигнал с одним фронтом.', en: 'The simulator supports a single clock with a single edge.' }, { nodeIds: [node.id] })
  }
}

const overlaps = (a: SourceSpan, b: SourceSpan) => a.from < b.to && b.from < a.to
/** Connects each diagnostic to the part of the schematic it is about. */
function attachNodes(netlist: Netlist, report: Reporter, blame: Elaboration['blame'], readers: Map<string, Set<string>>) {
  const alive = new Set(netlist.nodes.map(n => n.id)), hidden = new Set(netlist.nodes.filter(n => ['slice', 'extend', 'const'].includes(n.kind)).map(n => n.id))
  for (const diagnostic of report.items) {
    const ids = new Set(diagnostic.nodeIds.filter(id => alive.has(id)))
    for (const signal of blame.get(diagnostic) ?? []) {
      const driver = netlist.signals[signal.hier]?.node
      const driverNode = netlist.nodes.find(n => n.id === driver)
      if (driverNode && driverNode.kind !== 'const') ids.add(driver)
      else for (const reader of readers.get(signal.hier) ?? []) if (alive.has(reader)) ids.add(reader)
      if (signal.declaration.direction === 'output' && signal.path === '' && alive.has(`out:${signal.name}`)) ids.add(`out:${signal.name}`)
    }
    if (!ids.size) for (const node of netlist.nodes) if (node.kind !== 'const' && node.spans.some(s => overlaps(s, diagnostic.span))) ids.add(node.id)
    if (!ids.size) for (const node of netlist.nodes) if (node.kind === 'error' && node.spans.some(s => s.line <= diagnostic.span.line && s.endLine >= diagnostic.span.line)) ids.add(node.id)
    if (!ids.size && diagnostic.severity !== 'info') for (const node of netlist.nodes) if (node.kind !== 'const' && node.spans.some(s => s.line === diagnostic.span.line && s.endLine === s.line)) ids.add(node.id)
    // Slices and extensions are drawn as wire labels, so also mark the blocks they feed.
    for (const id of ids) if (hidden.has(id)) for (const wire of netlist.wires) if (wire.source === id) ids.add(wire.target)
    diagnostic.nodeIds = [...ids]
  }
}
