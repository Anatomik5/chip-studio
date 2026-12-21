import { describe, expect, it } from 'vitest'
import { analyze } from '../src/engine/analysis'
import { blockHeat, chipModel, treemap } from '../src/engine/chip'
import { compile } from '../src/engine/compile'
import { isTiny8 } from '../src/engine/tiny8'
import { findRepairs } from '../src/engine/repair'
import { schedule } from '../src/engine/schedule'
import { measureCoverage, parseTests, randomRun, runTest } from '../src/engine/testbench'
import { buildView } from '../src/engine/view'
import { splitFiles } from '../src/engine/files'
import { exportForTools, makeTestbench, programImage } from '../src/engine/toolchain'
import { projects } from '../src/library'
import { lessons } from '../src/library/lessons'

const load = (id: string) => { const p = projects.find(x => x.id === id)!, r = compile(p.source); return { ...p, ...r, netlist: r.netlist! } }

describe('library', () => {
  it.each(projects.filter(p => !p.challenge).map(p => p.id))('%s builds without warnings and passes its tests', id => {
    const { diagnostics, netlist, tests } = load(id), parsed = parseTests(tests, netlist)
    expect(diagnostics.filter(d => d.severity === 'error')).toEqual([])
    if (id !== 'mini') expect(diagnostics.filter(d => d.severity === 'warning')).toEqual([])
    expect(parsed.problems).toEqual([])
    for (const t of parsed.tests) expect(runTest(netlist, t).checks.filter(c => !c.pass)).toEqual([])
  })
  it('challenges are really broken, and solvable', () => {
    const fails = (source: string, tests: string) => { const r = compile(source); return !r.ok || parseTests(tests, r.netlist).tests.some(t => !runTest(r.netlist!, t).pass) }
    const fixes: Record<string, (s: string) => string> = {
      'fix-mux': s => s.replace('y = b\n', 'y = b;\n').replace('y = b\r\n', 'y = b;\r\n').replace('    endcase', '      default: y = 0;\n    endcase'),
      'fix-adder': s => s.replace('wire [3:0] total', 'wire [4:0] total').replace("assign sum = {1'b0, a};", ''),
      'fix-cpu': s => s.replace('b - a', 'a - b'),
    }
    for (const p of projects.filter(x => x.challenge)) { expect(fails(p.source, p.tests)).toBe(true); expect(fails(fixes[p.id](p.source), p.tests)).toBe(false) }
  })
})

describe('test language', () => {
  it('explains mistakes with line numbers', () => {
    const { netlist } = load('counter'), { problems } = parseTests('test a\nfoo=1\nenable=2\nexpect count==3\nexpect nope=1\nclock x\nreset 1', netlist)
    expect(problems.map(p => p.line)).toEqual([2, 3, 5, 6, 7])
  })
  it('reads every number format', () => {
    const { netlist } = load('alu'), { tests, problems } = parseTests("a=0xA b=4'b0011, op = 1\nexpect result=9", netlist)
    expect(problems).toEqual([])
    expect(runTest(netlist, tests[0]).pass).toBe(true)
  })
  it('coverage names untested branches', () => {
    const { netlist } = load('counter'), { tests } = parseTests('reset=1\nclock\nexpect count=0', netlist), c = measureCoverage(netlist, tests.map(t => runTest(netlist, t).trace))
    expect(c.stuck.map(s => s.name)).toContain('count')
    expect(c.untaken.length).toBeGreaterThan(0)
    expect(measureCoverage(netlist, [randomRun(netlist)]).stuck).toEqual([])
  })
})

describe('views', () => {
  it.each(projects.map(p => p.id))('%s: every edge connects two drawn ports at every level', id => {
    const { netlist } = load(id), plan = schedule(netlist)
    for (const path of ['', ...netlist.instances.map(i => i.path)]) {
      const view = buildView(netlist, plan, path)
      expect(view.nodes.length).toBeGreaterThan(0)
      for (const e of view.edges) {
        expect(view.nodes.find(n => n.id === e.source)?.outputs.some(p => p.id === e.sourcePort), `${e.id} source`).toBe(true)
        expect(view.nodes.find(n => n.id === e.target)?.inputs.some(p => p.id === e.targetPort), `${e.id} target`).toBe(true)
      }
      expect(new Set(view.edges.map(e => e.id)).size).toBe(view.edges.length)
    }
  })
})

describe('estimates', () => {
  it('are plausible and internally consistent', () => {
    const { netlist } = load('cpu')
    for (const tech of ['fpga', 'asic130', 'asic28'] as const) {
      const r = analyze(netlist, tech)
      expect(r.flipFlops).toBe(16)
      expect(r.memoryBits).toBe(32)
      expect(r.maxFrequency).toBeGreaterThan(20)
      expect(r.maxFrequency).toBeLessThan(5000)
      expect(r.critical.reduce((s, p) => s + p.delay, 0)).toBeCloseTo(r.critical[r.critical.length - 1].arrival, 5)
      expect(r.blocks('').reduce((s, b) => s + b.gates, 0)).toBeCloseTo(r.gates, -1)
      expect(r.power(200)).toBeCloseTo(2 * r.power(100))
    }
    expect(analyze(load('alu').netlist, 'fpga').maxFrequency).toBeUndefined()
  })
})

describe('automatic repair', () => {
  it('finds the swapped subtraction in the broken processor', async () => {
    const { source, tests } = load('fix-cpu'), [first] = await findRepairs(source, tests, { budgetMs: 20000 })
    expect(first.before).toContain('b - a')
    expect(first.after).toContain('a - b')
  }, 30000)
  it('has nothing to say about a working design', async () => expect(await findRepairs(load('counter').source, load('counter').tests)).toEqual([]))
})

describe('chip model', () => {
  it.each(projects.map(p => p.id))('%s: links join existing blocks or pins at every level', id => {
    const { netlist } = load(id), plan = schedule(netlist), report = analyze(netlist, 'fpga')
    for (const path of ['', ...netlist.instances.map(i => i.path)]) {
      const model = chipModel(netlist, plan, report, path), known = new Set([...model.blocks.map(b => b.id), ...model.pins.map(p => p.id)])
      for (const link of model.links) { expect(known.has(link.from), link.from).toBe(true); expect(known.has(link.to), link.to).toBe(true) }
    }
  })
  it('places blocks without overlap and fills the die', () => {
    const { netlist } = load('cpu'), placed = treemap(analyze(netlist, 'fpga').blocks('').map(b => ({ weight: b.gates })), { x: 0, y: 0, w: 10, h: 10 })
    expect(placed.reduce((s, p) => s + p.rect.w * p.rect.h, 0)).toBeCloseTo(100)
    for (const a of placed) for (const b of placed) if (a !== b) expect(a.rect.x + a.rect.w > b.rect.x + 1e-9 && b.rect.x + b.rect.w > a.rect.x + 1e-9 && a.rect.y + a.rect.h > b.rect.y + 1e-9 && b.rect.y + b.rect.h > a.rect.y + 1e-9).toBe(false)
  })
  it('warms up while the processor runs and cools down after it halts', () => {
    const { netlist } = load('cpu'), report = analyze(netlist, 'fpga'), blocks = report.blocks(''), trace = runTest(netlist, parseTests('clock 60', netlist).tests[0]).trace
    const at = (cycle: number) => blockHeat(netlist, report, blocks, trace.slice(0, cycle + 1)).get('u_alu')!
    expect(at(0)).toBe(0)
    expect(at(15)).toBeGreaterThan(at(1))
    expect(at(60)).toBeLessThan(at(15) / 2)
  })
  it('keeps a place on the chip for code that could not be understood', () => {
    const { netlist } = compile('module t(input a, output y); assign y = (a; endmodule')
    expect(analyze(netlist!, 'fpga').blocks('').some(b => b.kind === 'error')).toBe(true)
  })
  it('recognises edited and broken versions of Tiny8', () => expect([isTiny8(load('cpu').netlist), isTiny8(load('fix-cpu').netlist), isTiny8(load('counter').netlist)]).toEqual([true, true, false]))
})

describe('lessons', () => {
  it.each(lessons.map(l => l.id))('%s starts unsolved but buildable, and the shown solution is correct', id => {
    const lesson = lessons.find(l => l.id === id)!
    const solved = (source: string) => { const r = compile(source); expect(r.ok).toBe(true); const { tests, problems } = parseTests(lesson.tests, r.netlist); return !problems.length && tests.every(t => runTest(r.netlist!, t).pass) }
    expect(solved(lesson.starter)).toBe(false)
    expect(solved(lesson.solution)).toBe(true)
    expect(compile(lesson.solution).diagnostics.filter(d => d.severity !== 'info')).toEqual([])
  })
})

describe('export for professional tools', () => {
  it('exports a ROM word per line and refuses malformed assembly', () => {
    const file = splitFiles('// @file program.s\nli a0, 5\necall')[0]
    expect(programImage(file)).toEqual({ name: 'program.hex', text: '00500513\n00000073\n' })
    expect(() => programImage({ ...file, text: 'oops' })).toThrow()
  })
  it('uses the project clock for Vivado constraints', () => {
    const { netlist, source, tests } = load('riscv')
    const files = exportForTools(splitFiles(source), netlist, tests, 25)
    expect(files.find(f => f.name === 'riscv.xdc')?.text).toContain('create_clock -period 40.000')
    expect(() => exportForTools(splitFiles(source), netlist, tests, 0)).toThrow()
  })
  it('writes the sources, an assembled program, a testbench and scripts', () => {
    const { netlist, source, tests } = load('riscv'), files = exportForTools(splitFiles(source), netlist, tests), get = (name: string) => files.find(f => f.name === name)!.text
    expect(files.map(f => f.name)).toEqual(['program.s', 'riscv.v', 'decoder.v', 'alu.v', 'memory.v', 'program.hex', 'riscv_tb.v', 'run_icarus.bat', 'run_icarus.sh', 'vivado.tcl', 'riscv.xdc', 'quartus.tcl'])
    expect(get('program.hex').split('\n')[1]).toBe('00100593')
    expect(get('riscv_tb.v')).toContain("dut.u_data.ram[9] !== 32'h22")
    for (const reset of ['dut.pc = 0;', 'dut.out = 0;', 'dut.u_regs.regs[i] = 0;']) expect(get('riscv_tb.v')).toContain(reset)
    expect(get('riscv_tb.v')).not.toContain('rom[i] = 0')
    expect(get('vivado.tcl')).toContain('"program.hex"')
    for (const script of ['vivado.tcl', 'quartus.tcl', 'run_icarus.bat']) expect(get(script)).not.toContain('"program.s"')
  })
  it('balances every testbench and drives every input', () => {
    for (const p of projects) {
      const { netlist, tests, ok } = load(p.id)
      if (!ok) continue
      const bench = makeTestbench(netlist, tests)!, count = (re: RegExp) => bench.match(re)?.length ?? 0
      expect(count(/\bmodule\b/g)).toBe(count(/\bendmodule\b/g))
      expect(count(/\bbegin\b/g)).toBe(count(/\bend\b/g))
      for (const s of Object.values(netlist.signals)) if (s.kind === 'input') expect(bench).toMatch(new RegExp(`pin_${s.name} = [01];`))
    }
  })
})
