import type { ClockCycleState, Netlist } from '../types/netlist'
import { maskFor, portKey } from '../types/netlist'
import type { Block, ChipReport } from './analysis'
import type { Schedule } from './schedule'
import { buildView } from './view'

/** Geometry-free description of one hierarchy level as a chip: what to place, what is connected, what the pins are. */
export interface ChipLink { from: string; to: string; keys: string[]; width: number; level: number }
export interface ChipPin { id: string; name: string; width: number; side: 'input' | 'output'; key: string }
export interface ChipModel { blocks: Block[]; links: ChipLink[]; pins: ChipPin[] }

export function chipModel(netlist: Netlist, plan: Schedule, report: ChipReport, path = ''): ChipModel {
  const blocks = report.blocks(path), known = new Set(blocks.map(b => b.id)), view = buildView(netlist, plan, path)
  const pins = view.nodes.flatMap<ChipPin>(v => {
    const kind = v.node?.kind === 'port' ? v.node.pin : v.node?.kind
    if (kind !== 'input' && kind !== 'output') return []
    const port = v.outputs[0] ?? v.inputs[0]
    return [{ id: v.id, name: v.title, width: port.width, side: kind, key: port.key }]
  })
  for (const pin of pins) known.add(pin.id)
  // Bus joins are only wiring: continue to whatever feeds them.
  const sources = (id: string, seen = new Set<string>()): string[] => known.has(id) ? [id] : seen.has(id) ? [] : view.edges.filter(e => e.target === id).flatMap(e => sources(e.source, seen.add(id)))
  const links = new Map<string, ChipLink>()
  for (const edge of view.edges) {
    if (!known.has(edge.target)) continue
    for (const from of new Set(sources(edge.source))) {
      if (from === edge.target) continue
      const id = `${from}>${edge.target}`, link = links.get(id)
      if (link) { link.keys.push(edge.key); link.width = Math.max(link.width, edge.width); link.level = Math.min(link.level, edge.level) }
      else links.set(id, { from, to: edge.target, keys: [edge.key], width: edge.width, level: edge.level })
    }
  }
  return { blocks, links: [...links.values()], pins }
}

export interface Rect { x: number; y: number; w: number; h: number }
/** Splits an area so that each item is proportional to its weight. */
export function treemap<T extends { weight: number }>(items: T[], area: Rect): { item: T; rect: Rect }[] {
  if (!items.length) return []
  if (items.length === 1) return [{ item: items[0], rect: area }]
  const total = items.reduce((s, b) => s + b.weight, 0)
  let sum = 0, cut = 0
  while (cut < items.length - 1 && (cut === 0 || sum + items[cut].weight / 2 < total / 2)) sum += items[cut++].weight
  const share = sum / total, wide = area.w >= area.h
  const first: Rect = wide ? { ...area, w: area.w * share } : { ...area, h: area.h * share }
  const second: Rect = wide ? { ...area, x: area.x + first.w, w: area.w - first.w } : { ...area, y: area.y + first.h, h: area.h - first.h }
  return [...treemap(items.slice(0, cut), first), ...treemap(items.slice(cut), second)]
}

/** Average share of switching bits that counts as 100% heat. */
const HOT_ACTIVITY = 0.25
const CLOCK_LOAD = 0.06

/**
 * Relative heat per block: how much of its logic switched in the latest cycles, 1 = the 100% mark.
 * Heat spreads through silicon, so a tiny busy gate takes on the temperature of its surroundings.
 * It is a comparison between blocks, not a temperature. `decay` 1 averages the whole trace;
 * below 1 recent cycles count more, so blocks warm up and cool down while the clock runs.
 */
export function blockHeat(netlist: Netlist, report: ChipReport, blocks: Block[], trace: ClockCycleState[], decay = 0.85): Map<string, number> {
  const steps = trace.slice(-40), weights = steps.slice(1).map((_, i) => decay ** (steps.length - 2 - i)), norm = decay < 1 ? 1 / (1 - decay) : Math.max(1, weights.length)
  const byId = new Map(netlist.nodes.map(n => [n.id, n])), result = new Map<string, number>()
  for (const block of blocks) {
    let heat = 0
    for (const id of block.nodeIds) {
      const node = byId.get(id)!, gates = report.gatesOf(id), outputs = node.ports.filter(p => p.direction === 'output'), bits = outputs.reduce((s, p) => s + p.width, 0)
      if (!gates || !bits) continue
      let activity = 0
      for (let i = 1; i < steps.length; i++) {
        let flips = 0
        for (const port of outputs) { const key = portKey(id, port.id); for (let d = ((steps[i].signals[key] ?? 0n) ^ (steps[i - 1].signals[key] ?? 0n)) & maskFor(port.width); d; d &= d - 1n) flips++ }
        const clocked = (node.kind === 'register' || node.kind === 'memory') && steps[i].cycle !== steps[i - 1].cycle
        activity += (flips / bits + (clocked ? CLOCK_LOAD : 0)) * weights[i - 1]
      }
      heat += (activity / norm) * gates
    }
    result.set(block.id, block.gates ? heat / block.gates / HOT_ACTIVITY : 0)
  }
  const total = blocks.reduce((s, b) => s + b.gates, 0) || 1, average = blocks.reduce((s, b) => s + result.get(b.id)! * b.gates, 0) / total
  for (const b of blocks) { const own = b.gates / (b.gates + total * 0.06); result.set(b.id, result.get(b.id)! * own + average * (1 - own)) }
  return result
}
