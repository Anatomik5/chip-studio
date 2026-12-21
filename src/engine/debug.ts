import type { ClockCycleState, Netlist } from '../types/netlist'
import { CircuitSimulator, readSignal } from './simulator'

export interface Watch { name: string; equals?: bigint }
export function matches(net: Netlist, watch: Watch, prev: ClockCycleState, next: ClockCycleState) {
  const value = readSignal(net, next, watch.name)
  return value !== undefined && (watch.equals === undefined
    ? value !== readSignal(net, prev, watch.name) : value === watch.equals)
}

/** Search the recorded future first. Only extend a live trace, never a fixed test. */
export function runUntil(net: Netlist, trace: ClockCycleState[], cursor: number, watch: Watch,
  fixed: boolean, halted: (state: ClockCycleState) => boolean, limit = 256) {
  return seekFrame(net, trace, cursor, (prev, next) => matches(net, watch, prev, next), fixed, halted, limit)
}

export function seekFrame(net: Netlist, trace: ClockCycleState[], cursor: number,
  match: (prev: ClockCycleState, next: ClockCycleState) => boolean,
  fixed: boolean, halted: (state: ClockCycleState) => boolean, limit = 256) {
  let prev = trace[cursor]
  const added: ClockCycleState[] = []
  let sim: CircuitSimulator | undefined
  for (let i = 1; i <= limit; i++) {
    let next = trace[cursor + i]
    if (!next) {
      if (fixed || !net.clock || halted(prev)) break
      if (!sim) {
        sim = new CircuitSimulator(net)
        sim.restore(prev)
      }
      next = sim.step()
      added.push(next)
    }
    if (match(prev, next)) return { cursor: cursor + i, added, hit: true }
    prev = next
  }
  return { cursor: Math.min(cursor + limit, trace.length + added.length - 1), added, hit: false }
}

/** Synthetic time axis: a recorded moment spans two ticks, rising edge first. */
export function toVcd(net: Netlist, frames: { state: ClockCycleState; cause: string }[], names: string[]) {
  const signals = [...new Set(names)].map(n => net.signals[n]).filter(s => s && s.kind !== 'memory' && s.name !== net.clock)
  const lines = ['$timescale 1 ns $end', '$scope module studio $end']
  if (net.clock) lines.push('$var wire 1 c ' + net.clock + ' $end')
  signals.forEach((s,i) => lines.push('$var wire ' + s.width + ' v' + i + ' \\' + s.name + ' $end'))
  lines.push('$upscope $end', '$enddefinitions $end', '#0', '$dumpvars')
  const last = new Map<string,bigint>()
  frames.forEach(({ state, cause }, index) => {
    if (index) lines.push('#' + (index * 2))
    if (net.clock && !index) lines.push('0c')
    if (net.clock && index && cause === 'clock') lines.push('1c')
    signals.forEach((s,i) => {
      const value = readSignal(net, state, s.name)
      if (value === undefined || last.get(s.name) === value) return
      last.set(s.name, value)
      lines.push((s.width === 1 ? String(value) : 'b' + value.toString(2) + ' ') + 'v' + i)
    })
    if (!index) lines.push('$end')
    if (net.clock && index && cause === 'clock') lines.push('#' + (index * 2 + 1), '0c')
  })
  lines.push('#' + frames.length * 2, '')
  return lines.join('\n')
}
