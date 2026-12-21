import type { KitDesign, RiscDesign } from '../types/netlist'
import { buildKit, validKit } from './cpuKit'
import { buildRisc, seed } from './riscDesign'

export const firstCore: KitDesign = {
  blocks: [], width: 4, program: [{ op: 'load', value: 15 }, { op: 'add', value: 4 }],
}
export const target = [12, 19, 16]

export function validCheckpoint(design: KitDesign, stage: number) {
  if (!Number.isInteger(stage) || stage < 0 || stage > 3 || !validKit(design)) return false
  if (stage && design.blocks.length !== 4) return false
  if (stage === 3) return design.width === 8 && design.program.length === target.length
  return (stage === 2 || design.width === 4) && design.program.length === 2 &&
    design.program.every(({ op, value }, i) => op === firstCore.program[i].op && value === firstCore.program[i].value)
}

// Grade the observable output after each active clock edge, including the last one.
export function checkTrace(frames: NonNullable<ReturnType<typeof buildKit>['frames']>) {
  const values = frames.slice(1).map(f => f.out)
  const mismatch = target.findIndex((v, i) => values[i] !== v)
  return { values, mismatch, passed: mismatch < 0 && values.length === target.length && !!frames.at(-1)?.halted }
}

// Replay this finite program on a wider datapath and check each visible result.
// This translation is only offered for the final lab, where no wrap is allowed.
export function transferCore(design: KitDesign) {
  if (!validCheckpoint(design, 3)) return
  const frames = buildKit(design).frames
  if (!frames || !checkTrace(frames).passed || frames.some(f => f.wrapped)) return
  const lines = ['LI r1, 0']
  const commits = design.program.map(cmd => {
    if (cmd.op === 'load') lines.push('LI r1, ' + cmd.value)
    else lines.push('LI r2, ' + cmd.value, cmd.op.toUpperCase() + ' r1, r1, r2')
    return lines.length
  })
  const core: RiscDesign = {
    ...seed, name: 'Lab-16', width: 16, execution: 'pipeline',
    rules: [...seed.rules, { name: 'XOR', opcode: 9, action: 'alu', operator: '^' }],
    program: [...lines, 'OUT r1', 'HALT'].join('\n'),
  }
  const trace = buildRisc(core).frames
  const end = trace?.at(-1)
  if (!trace || !end?.halted || end.fault || end.out !== frames.at(-1)?.out) return
  if (commits.some((count, i) => trace.find(f => f.retired === count)?.regs[1] !== frames[i + 1].out)) return
  return core
}
