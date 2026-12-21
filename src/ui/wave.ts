import type { View } from '../engine/view'
import type { ClockCycleState } from '../types/netlist'

/**
 * Turns "before" and "after" snapshots into a sequence of waves, ordered by logic depth, so the
 * change can be shown travelling through the circuit. All values come from the simulator.
 */
export interface Wave { ranks: Map<string, number>; count: number }
export function planWave(view: View, before: ClockCycleState | undefined, after: ClockCycleState | undefined): Wave {
  const ranks = new Map<string, number>()
  if (!before || !after) return { ranks, count: 0 }
  const changed = view.edges.filter(e => before.signals[e.key] !== after.signals[e.key]), levels = [...new Set(changed.map(e => e.level))].sort((a, b) => a - b)
  for (const edge of changed) ranks.set(edge.key, levels.indexOf(edge.level))
  return { ranks, count: levels.length }
}
/** At `phase` p the wave with rank p is on the wires: its source already shows the new value, its destination not yet. */
export const visibleValue = (key: string, role: 'source' | 'destination', phase: number, wave: Wave, before: ClockCycleState | undefined, after: ClockCycleState): bigint => {
  const rank = wave.ranks.get(key)
  const arrived = rank === undefined || (role === 'source' ? rank <= phase : rank < phase)
  return (arrived || !before ? after : before).signals[key] ?? 0n
}
