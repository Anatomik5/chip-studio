import type { CircuitNode, MuxCase, NodeKind, OpCode, SourceSpan } from '../../types/netlist'
import { maskFor } from '../../types/netlist'
import { evalOp, unaryOps } from '../ops'

/** A reference to a driven value. Declared nets are referenced by placeholder ('net:<name>') until every driver is known. */
export interface Ref { node: string; port: string; width: number }
export interface DraftNode extends CircuitNode { inputs: Record<string, Ref> }

const symbols: Record<OpCode, string> = {
  ADD: '+', SUB: '−', MUL: '×', DIV: '÷', MOD: 'mod', NEG: '−x', AND: 'AND', OR: 'OR', XOR: 'XOR', NOT: 'NOT', EQ: '=', NE: '≠', LT: '<', LE: '≤', GT: '>', GE: '≥',
  SHL: '<<', SHR: '>>', SAR: '>>>', RAND: '&all', ROR: '|any', RXOR: '^parity',
}
const sameRef = (a: Ref, b: Ref) => a.node === b.node && a.port === b.port && a.width === b.width

/** Creates graph nodes, sharing identical logic and folding constants so the schematic stays readable. */
export class Builder {
  readonly nodes = new Map<string, DraftNode>()
  private counters = new Map<string, number>()
  private shared = new Map<string, Ref>()
  path = ''

  private freshId(kind: string) {
    const key = `${this.path || 'top'}/${kind}`, n = (this.counters.get(key) ?? 0) + 1
    this.counters.set(key, n)
    return `${key}${n}`
  }
  add(kind: NodeKind, label: string, inputs: [id: string, label: string, ref: Ref][], outputs: [id: string, label: string, width: number][], span: SourceSpan, extra: Partial<CircuitNode> = {}, id = this.freshId(kind)): DraftNode {
    const node: DraftNode = {
      id, label, kind, path: this.path, spans: [span], names: [], inputs: Object.fromEntries(inputs.map(([port, , ref]) => [port, ref])),
      ports: [...inputs.map(([port, text, ref]) => ({ id: port, label: text, direction: 'input' as const, width: ref.width })), ...outputs.map(([port, text, width]) => ({ id: port, label: text, direction: 'output' as const, width }))],
      ...extra,
    }
    this.nodes.set(id, node)
    return node
  }
  addInput(node: DraftNode, port: string, label: string, ref: Ref) {
    node.ports.push({ id: port, label, direction: 'input', width: ref.width })
    node.inputs[port] = ref
  }
  /** Reuses a structurally identical node instead of drawing the same logic twice. */
  private share(key: string, span: SourceSpan, make: () => DraftNode, width: number): Ref {
    const full = `${this.path}|${key}`, hit = this.shared.get(full)
    if (hit) {
      const spans = this.nodes.get(hit.node)!.spans
      if (!spans.some(s => s.from === span.from && s.to === span.to)) spans.push(span)
      return hit
    }
    const ref = { node: make().id, port: 'out', width }
    this.shared.set(full, ref)
    return ref
  }
  private key = (ref: Ref) => `${ref.node}:${ref.port}`

  constOf(ref: Ref): bigint | undefined { const node = this.nodes.get(ref.node); return node?.kind === 'const' ? node.value : undefined }

  constant(value: bigint, width: number, span: SourceSpan): Ref {
    const masked = value & maskFor(width)
    return this.share(`const ${masked} ${width}`, span, () => this.add('const', String(masked), [], [['out', '', width]], span, { value: masked }), width)
  }
  slice(ref: Ref, low: number, width: number, span: SourceSpan): Ref {
    if (low === 0 && width === ref.width) return ref
    const node = this.nodes.get(ref.node)
    if (node?.kind === 'const') return this.constant(node.value! >> BigInt(low), width, span)
    if (node?.kind === 'slice') return this.slice(node.inputs.in, node.low! + low, width, span)
    if (node?.kind === 'extend' && low + width <= node.inputs.in.width) return this.slice(node.inputs.in, low, width, span)
    if (node?.kind === 'concat') {
      const part = this.partOf(node, low, width)
      if (part) return this.slice(part.ref, part.low, width, span)
    }
    const label = width === 1 ? `[${low}]` : `[${low + width - 1}:${low}]`
    return this.share(`slice ${this.key(ref)} ${low} ${width}`, span, () => this.add('slice', label, [['in', '', ref]], [['out', label, width]], span, { low }), width)
  }
  /** Finds the concat input that fully contains the given bit range. */
  partOf(node: DraftNode, low: number, width: number): { ref: Ref; low: number } | undefined {
    let offset = 0
    for (const port of node.ports.filter(p => p.direction === 'input').reverse()) {
      if (low >= offset && low + width <= offset + port.width) return { ref: node.inputs[port.id], low: low - offset }
      offset += port.width
    }
  }
  /** Parts are given most significant first, like Verilog's {a, b}. */
  concat(parts: Ref[], span: SourceSpan): Ref {
    const flat = parts.flatMap(part => { const node = this.nodes.get(part.node); return node?.kind === 'concat' ? node.ports.filter(p => p.direction === 'input').map(p => node.inputs[p.id]) : [part] })
    const merged: Ref[] = []
    for (const part of flat) {
      const last = merged[merged.length - 1]
      if (last) {
        const a = this.constOf(last), b = this.constOf(part)
        if (a !== undefined && b !== undefined) { merged[merged.length - 1] = this.constant((a << BigInt(part.width)) | b, last.width + part.width, span); continue }
        const upper = this.nodes.get(last.node), lower = this.nodes.get(part.node)
        if (upper?.kind === 'slice' && lower?.kind === 'slice' && sameRef(upper.inputs.in, lower.inputs.in) && upper.low === lower.low! + part.width) { merged[merged.length - 1] = this.slice(upper.inputs.in, lower.low!, last.width + part.width, span); continue }
      }
      merged.push(part)
    }
    if (merged.length === 1) return merged[0]
    const width = merged.reduce((sum, part) => sum + part.width, 0)
    return this.share(`concat ${merged.map(this.key).join(' ')}`, span, () => this.add('concat', '{ }', merged.map((ref, i) => [`in${i}`, '', ref]), [['out', '', width]], span), width)
  }
  resize(ref: Ref, width: number, signed: boolean, span: SourceSpan): Ref {
    if (ref.width === width) return ref
    if (ref.width > width) return this.slice(ref, 0, width, span)
    const value = this.constOf(ref)
    if (value !== undefined) return this.constant(signed && (value >> BigInt(ref.width - 1)) & 1n ? value - (1n << BigInt(ref.width)) : value, width, span)
    return this.share(`extend ${this.key(ref)} ${width} ${signed}`, span, () => this.add('extend', signed ? 'sign' : 'zero', [['in', '', ref]], [['out', '', width]], span, { signed }), width)
  }
  unary(op: OpCode, a: Ref, span: SourceSpan): Ref {
    const width = op === 'NOT' || op === 'NEG' ? a.width : 1, value = this.constOf(a)
    if (value !== undefined) return this.constant(evalOp(op, value, 0n, a.width, width), width, span)
    if (a.width === 1 && op !== 'NOT') return a
    const node = this.nodes.get(a.node)
    if (op === 'NOT' && node?.op === 'NOT') return node.inputs.a
    return this.share(`${op} ${this.key(a)}`, span, () => this.add('op', symbols[op], [['a', '', a]], [['out', '', width]], span, { op }), width)
  }
  binary(op: OpCode, a: Ref, b: Ref, width: number, span: SourceSpan, signed = false): Ref {
    if (unaryOps.has(op)) throw new Error(`${op} is unary`)
    const va = this.constOf(a), vb = this.constOf(b)
    if (va !== undefined && vb !== undefined) return this.constant(evalOp(op, va, vb, a.width, width, signed), width, span)
    if (op === 'AND' || op === 'OR') {
      for (const [value, other] of [[va, b], [vb, a]] as const) {
        if (value === undefined) continue
        if (value === 0n) return op === 'AND' ? this.constant(0n, width, span) : other
        if (value === maskFor(width)) return op === 'AND' ? other : this.constant(value, width, span)
      }
      if (sameRef(a, b)) return a
    }
    if ((op === 'ADD' || op === 'SUB') && vb === 0n) return a
    if (op === 'ADD' && va === 0n) return b
    if ((op === 'EQ' || op === 'NE') && a.width === 1 && vb !== undefined) return (vb === 1n) === (op === 'EQ') ? a : this.unary('NOT', a, span)
    return this.share(`${op} ${signed} ${this.key(a)} ${this.key(b)} ${width}`, span, () => this.add('op', symbols[op], [['a', 'A', a], ['b', 'B', b]], [['out', '', width]], span, { op, signed: signed || undefined }), width)
  }
  mux(cond: Ref, yes: Ref, no: Ref, span: SourceSpan): Ref {
    const value = this.constOf(cond)
    if (value !== undefined) return value ? yes : no
    if (sameRef(yes, no)) return yes
    const node = this.nodes.get(cond.node)
    if (node?.op === 'NOT' && node.ports[0].width === 1) return this.mux(node.inputs.a, no, yes, span)
    return this.share(`mux ${this.key(cond)} ${this.key(yes)} ${this.key(no)}`, span, () => this.add('mux', 'MUX', [['sel', 'sel', cond], ['in0', '1', yes], ['default', '0', no]], [['out', '', yes.width]], span, { cases: [{ port: 'in0', labels: [{ value: 1n, mask: 1n }] }] }), yes.width)
  }
  /** One selector, many constant labels: drawn as a single wide multiplexer instead of a tower of comparators. */
  caseMux(selector: Ref, arms: { labels: { value: bigint; mask: bigint }[]; ref: Ref }[], fallback: Ref, span: SourceSpan): Ref {
    const full = maskFor(selector.width), labels = arms.flatMap(arm => arm.labels)
    const disjoint = labels.every(l => l.mask === full) && new Set(labels.map(l => l.value)).size === labels.length
    let list = arms
    if (disjoint) { // With non-overlapping labels arms can be merged and dropped freely.
      list = []
      for (const arm of arms) {
        if (sameRef(arm.ref, fallback)) continue
        const twin = list.find(other => sameRef(other.ref, arm.ref))
        if (twin) twin.labels = [...twin.labels, ...arm.labels]
        else list.push({ ...arm })
      }
      if (!list.length) return fallback
      if (list.length === 1 && list[0].labels.length === 1) return this.mux(this.binary('EQ', selector, this.constant(list[0].labels[0].value, selector.width, span), 1, span), list[0].ref, fallback, span)
    }
    const show = (l: { value: bigint; mask: bigint }) => l.mask === full ? (selector.width <= 3 ? String(l.value) : `0x${l.value.toString(16).toUpperCase()}`) : Array.from({ length: selector.width }, (_, i) => { const bit = BigInt(selector.width - 1 - i); return (l.mask >> bit) & 1n ? String((l.value >> bit) & 1n) : '?' }).join('')
    const cases: MuxCase[] = list.map((arm, i) => ({ port: `in${i}`, labels: arm.labels }))
    const key = `case ${this.key(selector)} ${list.map(arm => `${arm.labels.map(show).join(',')}=${this.key(arm.ref)}`).join(' ')} ${this.key(fallback)}`
    return this.share(key, span, () => this.add('mux', 'CASE', [['sel', 'sel', selector], ...list.map((arm, i): [string, string, Ref] => [`in${i}`, arm.labels.map(show).join(', '), arm.ref]), ['default', 'default', fallback]], [['out', '', fallback.width]], span, { cases }), fallback.width)
  }
}
