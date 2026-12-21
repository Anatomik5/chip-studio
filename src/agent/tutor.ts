import type { ChatMessage, ChatToolCall } from '../types/desktop'
import { formatSignal, type Lang } from '../types/netlist'
import { lineLabel, splitFiles } from '../engine/files'
import { readSignal } from '../engine/simulator'
import type { LlmBackend } from './llm'
import { cleanCode, listProblems, numbered, runTests, toolDefinitions, ToolRunner, traceFailure, type Proposal, type Workspace } from './tools'

export type StepId = 'start' | 'code' | 'schematic' | 'simulate' | 'verify' | 'chip'
export interface TutorTurn { role: 'user' | 'assistant'; content: string }
export interface TutorEvent { type: 'text' | 'thinking' | 'tool'; text: string }
export interface TutorReply { text: string; proposal?: Proposal; toolCalls: string[] }

const MAX_ROUNDS = 8
const MAX_SOURCE = 24000
const stepNames: Record<StepId, string> = {
  start: 'choosing what to build', code: 'writing Verilog code', schematic: 'exploring the schematic', simulate: 'stepping the clock and watching signals', verify: 'running tests and looking for problems', chip: 'looking at estimated chip area, speed and power',
}

const changeRequest = /исправ|почин|созда|сдела|добав|измен|напиш|замен|убер|удал|перепиш|fix|repair|create|make|build|add|change|write|replace|remove|rewrite/i

const systemPrompt = (lang: Lang) => `You are the built-in tutor of Chip Studio, a program that teaches people with no hardware background to design digital circuits, FPGAs and processors.

Always write to the user in ${lang === 'ru' ? 'Russian' : 'English'}. Use short sentences and everyday words. When you use a hardware term for the first time, explain it in a few words. Refer to concrete signal names and line numbers. Usually 3 to 6 sentences are enough.

Never invent simulation values, error messages or line numbers: use only what is in the context or what a tool returns.

When the user asks a question, answer it without changing code. When the user asks to fix, change or create something, you MUST use replace_lines or write_code; do not paste the code into the chat. The user sees your change as a diff and decides whether to accept it. When the code compiles but tests fail, read the list of cycle-by-cycle changes, find the FIRST change that is wrong, find the line that computes it, and fix that line.

When you create something, use exactly the signal names, widths and behaviour the user asked for. A signal that is on or off is 1 bit. After creating or changing behaviour, call write_tests so that the new behaviour is checked; the tests must describe what the user asked for, not just repeat what the code does.

Supported Verilog: module with ANSI ports, parameter/localparam, wire, reg, reg memories [7:0] m [0:15], assign, always @(*) with =, always @(posedge clk) with <=, if/else, case/casez with default, constant for loops, module instances, function, generate with genvar, $signed, $readmemh of project files. One clock input only. NOT supported: # delays, testbenches, task, typedef, enum, inout, while. Registers need a reset input. In always @(*) give every output a value on every path.

A project may have several files. Lines such as "// @file alu.v" separate them: keep those lines, and start every new file with one. Files marked [off] are not compiled. A .s file holds a RISC-V assembly program that the app assembles itself; change programs there, not in hex.

Test script language (write_tests, simulate), one command per line:
test Name of test        (each test starts from power-up, all inputs 0)
reset=1 a=5              (set inputs; the clock is not an input here)
clock 3                  (run 3 clock cycles)
expect count=3 done=1    (check signals)`

function context(workspace: Workspace, step: StepId): string {
  const { compiled, source, tests, state, selected } = workspace, parts = [`The user is now ${stepNames[step]}.`]
  if (!source.trim()) return `${parts[0]}\nThe project is empty: there is no code yet.`
  parts.push(`Current Verilog code (the numbers are not part of the code):\n${numbered(source.slice(0, MAX_SOURCE))}`)
  const problems = listProblems(compiled)
  parts.push(problems.length ? `Problems found by the compiler:\n${problems.join('\n')}` : 'The compiler found no problems.')
  if (tests.trim()) {
    const result = runTests(compiled, tests)
    parts.push(`Test script:\n${tests.trim()}\nTest results: ${result.passed} of ${result.total} pass.${result.failures.length ? `\n${result.failures.join('\n')}` : ''}`)
    const story = traceFailure(compiled, tests)
    if (story) parts.push(story)
  }
  if (state && compiled.netlist && (step === 'simulate' || step === 'verify')) {
    const signals = Object.values(compiled.netlist.signals).filter(s => s.kind !== 'memory' && s.kind !== 'wire').slice(0, 24)
    parts.push(`Simulation is at clock cycle ${state.cycle}. Values: ${signals.map(s => `${s.name}=${formatSignal(readSignal(compiled.netlist!, state, s.name) ?? 0n, s.width)}`).join(', ')}.`)
  }
  if (selected) parts.push(`The user has selected this element: ${selected}`)
  return parts.join('\n\n')
}

/** Small models sometimes answer with a code block instead of calling the tool. A complete file is treated as a write_code call. */
function codeInText(text: string): string | undefined {
  const blocks = [...text.matchAll(/```[a-z]*\n([\s\S]*?)```/gi)].map(m => m[1]).filter(b => /\bmodule\b/.test(b) && /\bendmodule\b/.test(b))
  return blocks.length ? cleanCode(blocks.join('\n')) : undefined
}

export interface AskOptions { backend: LlmBackend; model: string; workspace: Workspace; step: StepId; history: TutorTurn[]; question: string; lang: Lang; think?: boolean; signal?: AbortSignal; onEvent?: (event: TutorEvent) => void }

/** One user question: the model may look, simulate and edit in a loop, and every edit is compiled before anyone sees it. */
export async function askTutor(options: AskOptions): Promise<TutorReply> {
  const { backend, model, workspace, step, history, question, lang, signal, onEvent } = options
  const runner = new ToolRunner(workspace), used: string[] = [], wantsChange = changeRequest.test(question)
  // Debugging by search is cheap and exact for the engine but hard for a small model, so it runs before the model is asked.
  let hint = ''
  if (wantsChange && workspace.compiled.ok && runTests(workspace.compiled, workspace.tests).failures.length) {
    onEvent?.({ type: 'tool', text: 'find_fix' })
    used.push('find_fix')
    hint = `\n\nThe application searched for a fix:\n${await runner.findFix()}`
  }
  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt(lang) }, ...history.slice(-6), { role: 'user', content: `${context(workspace, step)}${hint}\n\nUser: ${question}` }]
  let finalText = '', nudged = false
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let content = ''
    const calls: ChatToolCall[] = []
    let raw: unknown[] | undefined
    await backend.chat({ model, messages, tools: toolDefinitions, toolChoice: round < MAX_ROUNDS - 1 ? undefined : 'none', think: !!options.think, options: { num_ctx: 16384, temperature: 0.2 } }, chunk => {
      if (chunk.message?.thinking) onEvent?.({ type: 'thinking', text: chunk.message.thinking })
      if (chunk.message?.content) { content += chunk.message.content; onEvent?.({ type: 'text', text: chunk.message.content }) }
      if (chunk.message?.raw) raw = chunk.message.raw
      if (chunk.message?.tool_calls) calls.push(...chunk.message.tool_calls)
    }, signal)
    if (!calls.length) {
      const code = !runner.proposal && codeInText(content)
      if (code && code.trim() !== workspace.source.trim() && round < MAX_ROUNDS - 1) {
        used.push('write_code')
        onEvent?.({ type: 'tool', text: 'write_code' })
        const result = await runner.run({ function: { name: 'write_code', arguments: { code, summary: '' } } })
        if (!runner.proposal) { messages.push({ role: 'assistant', content, raw }, { role: 'user', content: `The application checked the code from your message.\n${result}` }); continue }
        finalText = content.replace(/```[a-z]*\n[\s\S]*?```/gi, '').trim()
        break
      }
      // One reminder when the model stops half way: promised an edit without making it, or left failing tests behind.
      const failures = runner.proposal?.after.failures ?? []
      if (!nudged && round < MAX_ROUNDS - 2 && (failures.length || (wantsChange && !runner.proposal))) {
        nudged = true
        messages.push({ role: 'assistant', content, raw }, { role: 'user', content: runner.proposal
          ? `Some tests still fail:\n${failures.join('\n')}\nIf these tests describe the old behaviour, call write_tests with a full new test script. If the code is wrong, call replace_lines or write_code.`
          : 'You have not changed anything yet. Call replace_lines or write_code now to make the change.' })
        onEvent?.({ type: 'tool', text: 'retry' })
        continue
      }
      finalText = content.trim()
      break
    }
    messages.push({ role: 'assistant', content, tool_calls: calls, raw })
    for (const call of calls) {
      used.push(call.function.name)
      onEvent?.({ type: 'tool', text: call.function.name })
      messages.push({ role: 'tool', tool_name: call.function.name, tool_call_id: call.id, content: await runner.run(call) })
    }
  }
  const useless = runner.proposal && workspace.compiled.ok && runner.proposal.tests === undefined && runner.proposal.before.failures.length > 0 && runner.proposal.after.passed <= runner.proposal.before.passed
  const proposal = runner.proposal && !useless && (runner.proposal.source !== workspace.source || runner.proposal.tests !== undefined) ? runner.proposal : undefined
  if (runner.verified) {
    const { line, before, after } = runner.verified
    finalText = `${lang === 'ru' ? `Нашёл строку ${lineLabel(splitFiles(workspace.source), line)}. Было: \`${before}\` Стало: \`${after}\` С этой правкой проходят все тесты.` : `Found line ${lineLabel(splitFiles(workspace.source), line)}. Before: \`${before}\` After: \`${after}\` Every test passes with this change.`}\n\n${finalText}`
  }
  if (useless) finalText = lang === 'ru' ? 'Я попробовал исправить схему, но тесты по-прежнему не проходят, поэтому не предлагаю эту правку. Посмотрите на первый неверный такт на шаге «Симуляция» или уточните, как схема должна работать.' : 'I tried to fix the design, but the tests still fail, so I am not offering that change. Look at the first wrong cycle in the Simulate step, or tell me more about the intended behaviour.'
  if (!finalText) finalText = proposal?.summary || (lang === 'ru' ? 'Не получилось найти рабочее решение. Уточните вопрос или попробуйте режим «Думать дольше».' : 'I could not find a working solution. Try rephrasing, or turn on "Think longer".')
  return { text: finalText, proposal, toolCalls: used }
}
