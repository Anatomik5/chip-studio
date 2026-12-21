import { expect, test } from 'vitest'
import { compile } from '../src/engine/compile'
import { CircuitSimulator, readSignal } from '../src/engine/simulator'
import { runUntil, toVcd } from '../src/engine/debug'

const net = compile('module counter(input clk, output reg [3:0] count); always @(posedge clk) count <= count + 1; endmodule').netlist!
const watch = { name: 'count', equals: 4n }
const running = () => false

test('replays before extending and leaves the original state unchanged', () => {
  const sim = new CircuitSimulator(net)
  const trace = [sim.state(), sim.step(), sim.step()]
  expect(runUntil(net, trace, 0, { name: 'count' }, false, running)).toEqual({ cursor: 1, added: [], hit: true })
  expect(runUntil(net, trace, 0, watch, true, running)).toEqual({ cursor: 2, added: [], hit: false })
  const result = runUntil(net, trace, 0, watch, false, running)
  expect(result.cursor).toBe(4)
  expect(result.added.map(s => readSignal(net,s,'count'))).toEqual([3n,4n])
  expect(sim.read('count')).toBe(2n)
})

test('respects clock limits and processor halt', () => {
  const trace = [new CircuitSimulator(net).state()]
  expect(runUntil(net, trace, 0, watch, false, running, 2).cursor).toBe(2)
  expect(runUntil(net, trace, 0, watch, false, s => s.cycle === 1).cursor).toBe(1)
})

test('VCD has initial values, clock edges and no fake edge for input edits', () => {
  const sim = new CircuitSimulator(net)
  const text = toVcd(net,[{state:sim.state(),cause:'start'},{state:sim.state(),cause:'input'},{state:sim.step(),cause:'clock'}],['count'])
  expect(text).toContain('$var wire 4 v0 \\count $end')
  expect(text).toContain('#0\n$dumpvars\n0c\nb0 v0\n$end\n#2\n#4\n1c\nb1 v0\n#5\n0c')
})
