import { randomUUID } from 'node:crypto'
import type { HdlJob, HdlReport, HdlProgress, HdlStage } from '../src/types/desktop'
import { compile } from '../src/engine/compile'
import { checkPins, pinNames } from '../src/engine/pins'
import { logicGraph, placementReport } from '../src/engine/implementation'
import { splitFiles, isData, isHeader } from '../src/engine/files'
import { exportForTools, makeTestbench } from '../src/engine/toolchain'
import { parseTests } from '../src/engine/testbench'

/** Both tools see only an in-memory project. Never execute exported shell scripts. */
export async function runHdl({ source, tests, tool, mhz = 50, pcf = '' }: HdlJob, progress?: (snapshot: HdlProgress) => void): Promise<HdlReport> {
  progress?.({ stage: 'compile', log: '' })
  if (!Number.isInteger(mhz) || mhz < 1 || mhz > 500) throw Error('Expected 1–500 MHz')
  const { netlist, ok } = compile(source)
  if (!ok || !netlist) throw Error('Fix Verilog errors first')
  const top = netlist.name
  const pins = tool === 'fpga' && pcf.trim() ? checkPins(pinNames(netlist), pcf) : undefined
  if (pins && !pins.valid) throw Error('Invalid or incomplete PCF')
  if (!/^[a-zA-Z_]\w*$/.test(top)) throw Error('Unsupported top module name')
  const files = splitFiles(source).filter(f => !f.off)
  const tree: Record<string, string> = Object.create(null)
  const sources: string[] = []
  for (const { name, text } of exportForTools(files, netlist, '')) {
    if (/\.(bat|sh|tcl|xdc|asm|s)$/i.test(name)) continue
    // Names also appear in the fixed Yosys command. Allow only plain identifiers.
    if (!/^[\w][\w.-]*\.(svh?|vh?|hex|mem)$/i.test(name) || name in tree) throw Error('Invalid or duplicate filename: ' + name)
    tree[name] = text + '\n'
    if (!isHeader(name) && !isData(name)) sources.push(name)
  }
  if (tool === 'icarus') {
    const parsed = parseTests(tests, netlist)
    const checks = parsed.tests.flatMap(t => t.steps).reduce((n, s) => n + (s.kind === 'expect' ? s.values.length : 0), 0)
    if (parsed.problems.length || !checks) throw Error('Valid tests with expect required')
    const runId = randomUUID()
    const name = 'studio_checks.sv'
    if (name in tree) throw Error('Reserved filename: ' + name)
    tree[name] = makeTestbench(netlist, tests, runId)!
    progress?.({ stage: 'icarus', log: top + '_tb · ' + checks + ' checks' })
    const { simulate } = await import('@veriflow/iverilog-wasm')
    const result = await simulate({
      files: Object.entries(tree).map(([path, data]) => ({ path, data })),
      sources: [...sources, name], top: top + '_tb', generation: '2012', timeoutMs: 45000,
    })
    const total = parsed.tests.filter(t => t.steps.length).length
    const pass = result.success && result.stdout.split(/\r?\n/).includes('ALL ' + total + ' TESTS PASSED ' + runId)
    return { ok: pass, log: result.combinedOutput.replace(' ' + runId, '').slice(-32000), checks }
  }

  let stage: HdlStage = 'yosys'
  progress?.({ stage, log: 'Yosys · ' + top })
  const { runYosys } = await import('@yowasp/yosys')
  const script = [
    'read_verilog -sv ' + sources.join(' '),
    'hierarchy -check -top ' + top,
    ...(tool === 'fpga' ? [
      // Normalize compound gates (including ANDNOT) before the built-in LUT mapper.
      'synth_ice40 -noabc -top ' + top + ' -run :map_luts', 'aigmap',
      'synth_ice40 -noabc -top ' + top + ' -run map_luts: -json chip.json', 'check -assert',
    ] : [
      'proc', 'flatten', 'opt_clean', 'write_json rtl.json', 'synth -flatten -noabc -top ' + top,
      'check -assert', 'tee -o stats.json stat -json', 'write_json gates.json',
    ]),
  ].join('; ')
  let log = ''
  const decoder = new TextDecoder()
  const capture = (bytes: Uint8Array | null) => {
    if (!bytes) return
    log = (log + decoder.decode(bytes, { stream: true })).slice(-32000)
    progress?.({ stage, log })
  }
  try {
    const out = await runYosys(['-Q', '-T', '-p', script], tree, {
      decodeASCII: true, stdout: capture, stderr: capture, fetchProgress: () => {},
    })
    if (tool === 'fpga') {
      stage = 'nextpnr'
      progress?.({ stage, log })
      const { commands } = await import('@yowasp/nextpnr-ice40')
      const routed = await commands['nextpnr-ice40']([
        '--hx8k', '--package', 'ct256', '--json', 'chip.json', '--write', 'routed.json',
        '--report', 'timing.json', '--freq', String(mhz), '--timing-allow-fail',
        ...(pins ? ['--pcf', 'pins.pcf', '--asc', 'chip.asc'] : ['--pcf-allow-unconstrained']),
      ], { 'chip.json': String(out?.['chip.json']), 'pins.pcf': pins?.pcf ?? '' }, { decodeASCII: true, stdout: capture, stderr: capture, fetchProgress: () => {} })
      const placement = placementReport(String(routed?.['routed.json']), String(routed?.['timing.json']))
      placement.constrained = !!pins
      if (pins && (!netlist.clock || placement.clocks.length) && placement.clocks.every(c => c.slack >= 0)) {
        stage = 'icepack'
        progress?.({ stage, log })
        const packed = await commands.icepack(['chip.asc', 'chip.bin'], { 'chip.asc': String(routed?.['chip.asc']) },
          { decodeASCII: false, stdout: capture, stderr: capture, fetchProgress: () => {} })
        const bitstream = packed?.['chip.bin']
        if (!(bitstream instanceof Uint8Array) || !bitstream.length) throw Error('IcePack did not produce chip.bin')
        return { ok: true, placement, bitstream, log }
      }
      return { ok: true, placement, log }
    }
    const stats = JSON.parse(String(out?.['stats.json']))
    const graphs = { rtl: logicGraph(String(out?.['rtl.json']), top), gates: logicGraph(String(out?.['gates.json']), top) }
    return { ok: true, cells: stats.design.num_cells_by_type, graphs, log }
  } catch (error) {
    return { ok: false, log: log + '\n' + String(error) }
  }
}
