import { describe, expect, it } from 'vitest'
import { describeElement } from '../src/agent/explain'
import type { LlmBackend } from '../src/agent/llm'
import { cleanCode, ToolRunner, type Workspace } from '../src/agent/tools'
import { askTutor } from '../src/agent/tutor'
import { compile } from '../src/engine/compile'
import { executedLines, CircuitSimulator } from '../src/engine/simulator'
import { projects } from '../src/library'
import type { ChatChunk, ChatRequest } from '../src/types/desktop'

const workspace = (id: string): Workspace => { const p = projects.find(x => x.id === id)!, source = p.source.replace(/\r\n/g, '\n'); return { source, tests: p.tests, compiled: compile(source) } }
const call = (name: string, args: Record<string, unknown>) => ({ function: { name, arguments: args } })
/** A model that answers from a script, so the loop can be tested without Ollama. */
const scripted = (answers: ChatChunk['message'][], seen: ChatRequest[] = []): LlmBackend => ({
  status: async () => ({ running: true, installed: true, models: [] }), start: async () => ({ running: true, installed: true, models: [] }), pull: async () => undefined,
  chat: async (request, onChunk) => { seen.push(structuredClone(request)); onChunk({ message: answers.shift() ?? { content: 'ok' } }) },
})
const ask = (backend: LlmBackend, id: string, question: string) => askTutor({ backend, model: 'test', workspace: workspace(id), step: 'code', history: [], question, lang: 'ru' })

describe('agent tools', () => {
  it('rejects code that does not compile and never turns it into a proposal', async () => {
    const runner = new ToolRunner(workspace('counter'))
    expect(await runner.run(call('replace_lines', { start_line: 14, end_line: 14, new_code: '      count <= cuont + 4\'d1;', summary: '' }))).toContain('REJECTED')
    expect(runner.proposal).toBeUndefined()
  })
  it('keeps the original project untouched and reports test results', async () => {
    const space = workspace('counter'), before = space.source, runner = new ToolRunner(space)
    expect(await runner.run(call('replace_lines', { start_line: 14, end_line: 14, new_code: "      count <= count + 4'd2;", summary: 's' }))).toContain('Tests: 0 of 3 pass')
    expect(space.source).toBe(before)
  })
  it('survives nonsense arguments', async () => {
    const runner = new ToolRunner(workspace('cpu'))
    for (const c of [call('nope', {}), call('replace_lines', {}), call('replace_lines', { start_line: 900, end_line: 901, new_code: '' }), call('write_code', { code: '' }), call('simulate', { script: '???', watch: '' }), call('simulate', { script: 'clock 2', watch: 'ghost' }), call('inspect_signal', { name: 'ghost' }), call('write_tests', { tests: 'expect ghost=1' })]) expect(await runner.run(c)).toMatch(/ERROR|REJECTED/)
    expect(runner.proposal).toBeUndefined()
  })
  it('cleans copied line numbers and fences', () => {
    expect(cleanCode('```verilog\n12| a;\n13|   b;\n```')).toBe('a;\n  b;')
    expect(cleanCode('module t;\\nendmodule')).toBe('module t;\nendmodule')
  })
})
describe('tutor loop', () => {
  it('turns a code block in plain text into a checked proposal', async () => {
    const reply = await ask(scripted([{ content: 'Готово\n```verilog\nmodule t(input a, output y); assign y = ~a; endmodule\n```' }]), 'alu', 'Создай инвертор')
    expect(reply.proposal?.source).toContain('~a')
    expect(reply.text).toBe('Готово')
  })
  it('reminds the model once when it promises an edit without making it', async () => {
    const seen: ChatRequest[] = [], reply = await ask(scripted([{ content: 'Сейчас исправлю' }, { content: 'Не вышло' }], seen), 'fix-adder', 'Исправь ошибки')
    expect(seen.length).toBe(2)
    expect(reply.proposal).toBeUndefined()
  })
  it('finds the processor fault before asking the model, and states the facts itself', async () => {
    const reply = await ask(scripted([{ content: 'Пояснение.' }]), 'fix-cpu', 'Исправь')
    expect(reply.proposal?.after.failures).toEqual([])
    expect(reply.text).toMatch(/строку 96.*b - a.*a - b/s)
  }, 20000)
  it('stops after a bounded number of rounds', async () => {
    const seen: ChatRequest[] = [], forever = { content: '', tool_calls: [call('inspect_signal', { name: 'count' })] }
    await ask(scripted(Array.from({ length: 50 }, () => forever), seen), 'counter', 'Что это?')
    expect(seen.length).toBeLessThanOrEqual(8)
  })
})
describe('explanations', () => {
  it('describe every element of every project', () => {
    for (const p of projects) { const { netlist } = compile(p.source); for (const n of netlist!.nodes) expect(describeElement(netlist!, n.id)!.text.ru).toBeTruthy() }
  })
  it('point at the statement that ran, not at the whole block', () => {
    const { netlist, source } = { ...compile(workspace('counter').source), source: workspace('counter').source }, sim = new CircuitSimulator(netlist!)
    sim.setInput('enable', 1n)
    const before = sim.state(), lines = executedLines(netlist!, sim.plan, before, sim.step())
    expect(lines.map(l => source.split('\n')[l - 1].trim())).toEqual(["count <= count + 4'd1;"])
  })
})
