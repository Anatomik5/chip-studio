import { portKey, type ClockCycleState, type Netlist } from '../types/netlist'
import { CircuitSimulator, readSignal } from './simulator'
import { isTiny8, tinyFrame } from './tiny8'
import { disassemble, registerName } from './rv32'
import { seekFrame } from './debug'

export const isProcessor = (net: Netlist) => isTiny8(net) || (net.signals.instr?.width === 32 &&
  net.signals.pc?.width === 32 && net.signals['u_regs.regs']?.kind === 'memory' &&
  net.signals['u_regs.regs'].width === 32 && !!net.signals.halted && !!net.signals.reset)
export const isHalted = (net: Netlist, state: ClockCycleState) => isProcessor(net) &&
  readSignal(net, state, 'halted') === 1n && readSignal(net, state, 'reset') !== 1n
export const pcOf = (net: Netlist, state: ClockCycleState) => Number(readSignal(net, state, 'pc'))
export const atBreakpoint = (net: Netlist, state: ClockCycleState, stops: ReadonlySet<number>) =>
  stops.size > 0 && !readSignal(net, state, 'reset') && stops.has(pcOf(net, state)) &&
  !(net.signals.ram_access && net.signals.stall && readSignal(net, state, 'elapsed'))

export function continueCpu(net: Netlist, trace: ClockCycleState[], cursor: number, stops: ReadonlySet<number>, fixed: boolean) {
  return seekFrame(net, trace, cursor, (_, next) => atBreakpoint(net, next, stops), fixed,
    state => isHalted(net, state) || !!readSignal(net, state, 'reset'))
}

/** Tiny8 implements its ROM as combinational logic. Probe a private copy of
 * the PC register instead of guessing the program from comments or literals. */
export function tinyRom(net: Netlist) {
  const pc = net.signals['u_pc.pc'] ?? net.signals.pc
  if (!isTiny8(net) || pc.width !== 8 || !net.nodes.some(n => n.id === pc.node && n.kind === 'register')) return []
  const sim = new CircuitSimulator(net), snapshot = sim.state()
  return Array.from({ length: 256 }, (_, address) => {
    snapshot.signals[portKey(pc.node, pc.port)] = BigInt(address)
    sim.restore(snapshot)
    const { command, instr } = tinyFrame(net, sim.state())
    return { address, command, word: instr }
  })
}

export function cpuSnapshot(net: Netlist, state: ClockCycleState, before?: ClockCycleState) {
  const tiny = isTiny8(net), pc = pcOf(net, state)
  const memory = (name: string) => {
    const signal = net.signals[name]
    if (!signal) return []
    const prior = before?.memories[signal.node]
    return (state.memories[signal.node] ?? []).map((word, i) => ({
      i, value: word, width: signal.width, previous: prior?.[i], changed: !!prior && prior[i] !== word,
    }))
  }
  const registers = memory('u_regs.regs').map(r => ({
    ...r, label: tiny ? 'r' + r.i : 'x' + r.i + ' · ' + (registerName(r.i) ?? ''),
  }))
  const ram = memory('u_data.ram').map(r => ({ ...r, label: '0x' + (r.i * 4).toString(16).padStart(3, '0') }))
  const rom = memory('u_program.rom')
  const base = rom.length ? Math.floor(pc / (rom.length * 4)) * rom.length * 4 : 0
  const program = rom.map(({ i, value }) => {
    const address = base + i * 4
    return { address, command: disassemble(Number(value) | 0, address).text, word: Number(value) }
  })
  return { pc, tiny, registers, ram, program, reset: !!readSignal(net, state, 'reset'), halted: isHalted(net, state) }
}
