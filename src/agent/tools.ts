import { compile, type CompileResult } from '../engine/compile'
import { restoreFiles } from '../engine/files'
import { findRepairs } from '../engine/repair'
import { describeChanges, readSignal } from '../engine/simulator'
import { parseTests, runTest, type TestResult } from '../engine/testbench'
import type { ChatToolCall } from '../types/desktop'
import { formatSignal, type ClockCycleState } from '../types/netlist'

/** What the agent may look at. It never receives the netlist itself to edit: structure changes only through source code. */
export interface Workspace { source: string; tests: string; compiled: CompileResult; state?: ClockCycleState; selected?: string }

export interface TestSummary { passed: number; total: number; failures: string[] }
/** A change the user still has to accept. It is only offered when the engine accepted the code. */
export interface Proposal { source: string; tests?: string; summary: string; before: TestSummary; after: TestSummary }

const object = (properties: Record<string, { type: string; description: string }>, required: string[]) => ({ type: 'object', properties: Object.fromEntries(Object.entries(properties)), required })
const tool = (name: string, description: string, parameters: object) => ({ type: 'function', function: { name, description, parameters } })
const text = (description: string) => ({ type: 'string', description })

export const toolDefinitions = [
  tool('replace_lines', 'Change part of the Verilog code. Lines start_line..end_line (inclusive, as numbered in the code you were given) are replaced by new_code. The result is compiled and tested; you get the errors back. Best for fixes.', object({ start_line: { type: 'integer', description: 'First line to replace' }, end_line: { type: 'integer', description: 'Last line to replace' }, new_code: text('Replacement lines without line numbers'), summary: text('One sentence for the user: what changes and why') }, ['start_line', 'end_line', 'new_code', 'summary'])),
  tool('write_code', 'Replace the whole Verilog file. Use for new designs or large rewrites. The result is compiled and tested; you get the errors back.', object({ code: text('Complete Verilog source with every module'), summary: text('One sentence for the user: what changes and why') }, ['code', 'summary'])),
  tool('write_tests', 'Replace the test script for the current design. The tests are run and you get the results back.', object({ tests: text('Test script'), summary: text('One sentence for the user') }, ['tests', 'summary'])),
  tool('simulate', 'Run the current design and see signal values cycle by cycle. Use it to find out WHY something is wrong before fixing it.', object({ script: text('Test script lines, for example: reset=1\\nclock\\nreset=0\\nclock 5'), watch: text('Comma-separated signal names to print') }, ['script', 'watch'])),
  tool('find_fix', 'Let the application search for a small one-line change that makes all failing tests pass. Call this first when the code compiles but tests fail.', object({}, [])),
  tool('inspect_signal', 'Look up one signal: width, where it is defined, what drives it, who reads it, and its current value.', object({ name: text('Signal name, for example count or u_alu.result') }, ['name'])),
]

export const summarize = (results: TestResult[], problems: { line: number; message: { en: string } }[] = []): TestSummary => ({
  passed: results.filter(r => r.pass).length, total: results.length,
  failures: [...problems.map(p => `test script line ${p.line}: ${p.message.en}`), ...results.filter(r => !r.pass).map(r => `test "${r.name}": ${r.checks.filter(c => !c.pass).slice(0, 3).map(c => `${c.name} is ${c.actual}, expected ${c.expected} (cycle ${c.cycle})`).join('; ')}`)],
})
export function runTests(compiled: CompileResult, tests: string): TestSummary {
  if (!compiled.ok) return { passed: 0, total: parseTests(tests).tests.length, failures: ['the code does not compile'] }
  const parsed = parseTests(tests, compiled.netlist)
  return summarize(parsed.tests.map(t => runTest(compiled.netlist!, t)), parsed.problems)
}
/** A compact, factual story of the first failing test: what each clock cycle changed. Small models debug far better with this than with tools alone. */
export function traceFailure(compiled: CompileResult, tests: string, limit = 14): string | undefined {
  if (!compiled.ok) return undefined
  const netlist = compiled.netlist!, failed = parseTests(tests, netlist).tests.map(t => runTest(netlist, t)).find(r => !r.pass)
  return failed && `What each clock cycle changed in failing test "${failed.name}" (signal: old -> new):\n${changeLog(compiled, failed, limit)}`
}
function changeLog(compiled: CompileResult, result: TestResult, limit: number): string {
  const netlist = compiled.netlist!, lines: string[] = []
  for (let i = 1; i < result.trace.length && lines.length < limit; i++) {
    const changes = describeChanges(netlist, result.trace[i - 1], result.trace[i])
    lines.push(`${result.trace[i].cycle === result.trace[i - 1].cycle ? 'inputs set' : `cycle ${result.trace[i].cycle}`}: ${changes.slice(0, 8).map(c => `${c.name}: ${c.before} -> ${c.after}`).join(', ') || 'nothing changed'}`)
  }
  return lines.join('\n')
}
export const listProblems = (compiled: CompileResult, limit = 8) => compiled.diagnostics.filter(d => d.severity !== 'info').slice(0, limit).map(d => `line ${d.span.line}: ${d.severity}: ${d.message.en}${d.hint ? ` Hint: ${d.hint.en}` : ''}`)
export const numbered = (source: string) => source.split('\n').map((line, i) => `${i + 1}| ${line.replace(/\r$/, '')}`).join('\n')

/** Models often copy the line numbers or wrap code in a Markdown fence. */
export function cleanCode(code: string): string {
  let result = code.replace(/\r\n/g, '\n')
  const fence = /^\s*```[a-z]*\n([\s\S]*?)\n?```\s*$/i.exec(result)
  if (fence) result = fence[1]
  const lines = result.split('\n')
  if (lines.filter(l => l.trim()).every(l => /^\s*\d+\|/.test(l))) result = lines.map(l => l.replace(/^\s*\d+\| ?/, '')).join('\n')
  if (!result.includes('\n') && result.includes('\\n')) result = result.replace(/\\n/g, '\n').replace(/\\t/g, '  ') // double-escaped JSON
  return result
}

/** Executes tool calls against a private copy of the project. Nothing reaches the user's code without their approval. */
export class ToolRunner {
  proposal?: Proposal
  private source: string
  private tests: string
  private compiled: CompileResult
  private before: TestSummary
  private seen = new Map<string, string>()
  constructor(private workspace: Workspace) {
    this.source = workspace.source; this.tests = workspace.tests; this.compiled = workspace.compiled
    this.before = runTests(workspace.compiled, workspace.tests)
  }
  async run(call: ChatToolCall): Promise<string> {
    const key = JSON.stringify(call.function) + this.source.length
    if (this.seen.has(key)) return 'You already made exactly this call and the answer has not changed. Use what you know: either fix the code with replace_lines, or explain the cause to the user.'
    const result = await this.execute(call)
    this.seen.set(key, result)
    return result
  }
  private async execute(call: ChatToolCall): Promise<string> {
    const args = call.function.arguments ?? {}, str = (key: string) => typeof args[key] === 'string' ? args[key] as string : args[key] === undefined ? '' : String(args[key])
    switch (call.function.name) {
      case 'write_code': return this.change(restoreFiles(this.source, cleanCode(str('code'))), this.tests, str('summary'))
      case 'replace_lines': {
        const lines = this.source.replace(/\r\n/g, '\n').split('\n'), start = Number(args.start_line), end = Number(args.end_line)
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || start > lines.length) return `ERROR: the file has lines 1..${lines.length}; you asked for ${str('start_line')}..${str('end_line')}.`
        const code = cleanCode(str('new_code'))
        lines.splice(start - 1, end - start + 1, ...(code ? code.replace(/\n$/, '').split('\n') : []))
        return this.change(lines.join('\n'), this.tests, str('summary'))
      }
      case 'write_tests': return this.changeTests(cleanCode(str('tests')), str('summary'))
      case 'simulate': return this.simulate(str('script'), str('watch'))
      case 'find_fix': return this.findFix()
      case 'inspect_signal': return this.inspect(str('name'))
      default: return `ERROR: there is no tool named ${call.function.name}. Available: ${toolDefinitions.map(t => t.function.name).join(', ')}.`
    }
  }
  private change(source: string, tests: string, summary: string): string {
    if (!source.trim()) return 'ERROR: the code is empty.'
    const compiled = compile(source)
    if (this.verified && compiled.ok && runTests(compiled, tests).failures.length) return 'REJECTED: the prepared fix passes every test, but this change does not. Keep the prepared fix and explain it to the user.'
    if (!compiled.ok) {
      // Keep the working copy so the next line numbers stay predictable.
      return `REJECTED, your change was not applied. The resulting code has errors:\n${listProblems(compiled).join('\n')}\nResulting code was:\n${numbered(source)}\nFix the errors and call the tool again. Line numbers for replace_lines still refer to the original code.`
    }
    this.source = source; this.compiled = compiled
    const after = runTests(compiled, tests), untouched = tests === this.workspace.tests
    this.proposal = { source, tests: untouched ? undefined : tests, summary: summary || this.proposal?.summary || '', before: this.before, after }
    const warnings = listProblems(compiled)
    return `OK, the code compiles.${warnings.length ? ` Warnings:\n${warnings.join('\n')}` : ''}\nTests: ${after.passed} of ${after.total} pass.${after.failures.length ? `\n${after.failures.join('\n')}\nIf the user asked for new behaviour, the old tests may be outdated: then call write_tests with tests for the new behaviour. Otherwise fix the code.\nThe code after your change:\n${numbered(source)}` : after.total ? ' The change is ready for the user to review. Now explain it briefly; do not call more tools.' : ' There are no tests yet. Call write_tests with 2 or 3 tests that check what the user asked for.'}`
  }
  /** Set when the proposal came from the engine's own search, so the facts can be stated without the model. */
  verified?: { line: number; before: string; after: string }
  async findFix(): Promise<string> {
    if (!this.compiled.ok) return 'ERROR: the code does not compile. Fix the compiler errors with replace_lines first.'
    const found = await findRepairs(this.source, this.tests)
    if (!found.length) return 'No one-line change makes all tests pass (or no test fails). The problem needs a larger change: use replace_lines.'
    const list = found.map(f => `line ${f.line}: "${f.before}" -> "${f.after}"`).join('\n')
    this.change(found[0].source, this.tests, '')
    this.verified = found[0]
    return `These changes make every test pass:\n${list}\nThe first one is already prepared for the user to review. Do not edit the code again. The application already shows the user the line number and both versions. Write only 2 or 3 short sentences: what the old line computed, what the new line computes, and how that caused the failure. Do not discuss other instructions or lines.`
  }
  private changeTests(tests: string, summary: string): string {
    if (!this.compiled.ok) return 'ERROR: the code does not compile yet, so tests cannot run. Fix the code first.'
    const parsed = parseTests(tests, this.compiled.netlist)
    if (parsed.problems.length || !parsed.tests.length) return `REJECTED:\n${parsed.problems.map(p => `line ${p.line}: ${p.message.en}`).join('\n') || 'there are no tests'}`
    const after = runTests(this.compiled, tests)
    this.tests = tests
    this.proposal = { source: this.source, tests, summary: summary || this.proposal?.summary || '', before: this.before, after }
    return `Tests: ${after.passed} of ${after.total} pass.${after.failures.length ? `\n${after.failures.join('\n')}\nDecide whether the test or the code is wrong.` : ' The tests are ready for the user to review.'}`
  }
  private simulate(script: string, watch: string): string {
    if (!this.compiled.ok) return 'ERROR: the code does not compile, so it cannot be simulated.'
    const netlist = this.compiled.netlist!, parsed = parseTests(cleanCode(script), netlist)
    if (parsed.problems.length) return `ERROR in script:\n${parsed.problems.map(p => `line ${p.line}: ${p.message.en}`).join('\n')}`
    if (!parsed.tests.length) return 'ERROR: the script is empty.'
    const names = watch.split(/[\s,;]+/).filter(Boolean), unknown = names.filter(n => readSignal(netlist, { cycle: 0, signals: {}, registers: {}, memories: {} }, n) === undefined && netlist.signals[n.replace(/\[\d+\]$/, '')] === undefined)
    if (unknown.length) return `ERROR: unknown signals ${unknown.join(', ')}. Known: ${Object.keys(netlist.signals).slice(0, 60).join(', ')}.`
    const shown = names.length ? names.slice(0, 10) : Object.values(netlist.signals).filter(s => s.kind === 'output' || s.kind === 'register').slice(0, 10).map(s => s.name)
    const result = runTest(netlist, parsed.tests[0]), { trace, checks } = result, rows = trace.slice(-24)
    return [`cycle | ${shown.join(' | ')}`, ...rows.map(state => `${state.cycle} | ${shown.map(n => String(readSignal(netlist, state, n) ?? '?')).join(' | ')}`), ...checks.filter(c => !c.pass).map(c => `expect failed: ${c.name} is ${c.actual}, expected ${c.expected}`), 'All state changes:', changeLog(this.compiled, result, 24)].join('\n')
  }
  private inspect(name: string): string {
    const { netlist } = this.compiled
    if (!netlist) return 'ERROR: no design could be read.'
    const signal = netlist.signals[name] ?? Object.values(netlist.signals).find(s => s.name.endsWith(`.${name}`))
    if (!signal) return `ERROR: unknown signal ${name}. Known: ${Object.keys(netlist.signals).slice(0, 60).join(', ')}.`
    const lines = this.source.split('\n'), driver = netlist.nodes.find(n => n.id === signal.node), word = new RegExp(`\\b${signal.name.split('.').pop()}\\b`)
    const uses = lines.flatMap((line, i) => word.test(line.replace(/\/\/.*/, '')) ? [`${i + 1}| ${line.trim()}`] : []).slice(0, 12)
    const value = this.workspace.state && this.source === this.workspace.source ? readSignal(netlist, this.workspace.state, signal.name) : undefined
    return `${signal.name}: ${signal.width}-bit ${signal.kind}, declared on line ${signal.span.line}, driven by ${driver ? `${driver.kind}${driver.op ? ` ${driver.op}` : ''} (line ${driver.spans[driver.spans.length - 1].line})` : 'nothing'}.${value !== undefined ? ` Value now: ${formatSignal(value, signal.width)}.` : ''}\nLines that mention it:\n${uses.join('\n')}`
  }
}
