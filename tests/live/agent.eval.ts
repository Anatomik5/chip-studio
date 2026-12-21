// Live evaluation against a local Ollama model. Run with: npm run eval:agent
import { appendFileSync, writeFileSync } from 'node:fs'
import { describe, it } from 'vitest'
import { directBackend, RECOMMENDED_MODEL } from '../../src/agent/llm'
import { askTutor, type StepId } from '../../src/agent/tutor'
import { compile } from '../../src/engine/compile'
import { projects } from '../../src/library'

const model = process.env.MODEL ?? RECOMMENDED_MODEL, log = process.env.EVAL_LOG ?? 'agent-eval.log'
const cases: { name: string; project?: string; step: StepId; question: string; change: boolean }[] = [
  { name: 'explain', project: 'counter', step: 'code', question: 'Что делает эта схема и зачем нужен reset?', change: false },
  { name: 'explain-cpu', project: 'cpu', step: 'schematic', question: 'Как процессор понимает, что пора прыгнуть назад в цикле?', change: false },
  { name: 'fix-mux', project: 'fix-mux', step: 'code', question: 'Исправь ошибки', change: true },
  { name: 'fix-adder', project: 'fix-adder', step: 'code', question: 'Исправь ошибки', change: true },
  { name: 'fix-cpu', project: 'fix-cpu', step: 'verify', question: 'Тесты падают. Найди причину и исправь.', change: true },
  { name: 'modify', project: 'counter', step: 'code', question: 'Сделай счётчик 8-битным и добавь вход down: когда он равен 1, счёт идёт вниз.', change: true },
  { name: 'create', step: 'start', question: 'Создай схему: ШИМ-генератор (PWM) на 8 бит, вход duty задаёт яркость светодиода led.', change: true },
]
writeFileSync(log, `model ${model}\n`)
describe('agent', () => {
  for (const c of cases.filter(x => !process.env.CASE || x.name === process.env.CASE)) it(c.name, async () => {
    const p = projects.find(x => x.id === c.project), source = p?.source ?? '', started = Date.now()
    const reply = await askTutor({ backend: directBackend, model, workspace: { source, tests: p?.tests ?? '', compiled: compile(source) }, step: c.step, history: [], question: c.question, lang: 'ru', think: process.env.THINK === '1' })
    const good = c.change ? !!reply.proposal && reply.proposal.after.failures.length === 0 : !reply.proposal && reply.text.length > 80
    appendFileSync(log, `\n===== ${c.name}: ${good ? 'PASS' : 'FAIL'} in ${((Date.now() - started) / 1000).toFixed(0)} s, tools: ${reply.toolCalls.join(', ') || '-'}\n${reply.text}\n${reply.proposal ? `--- ${reply.proposal.summary} | before ${reply.proposal.before.passed}/${reply.proposal.before.total}, after ${reply.proposal.after.passed}/${reply.proposal.after.total} ${reply.proposal.after.failures}\n${c.name === 'create' || c.name === 'modify' ? reply.proposal.source : ''}` : ''}\n`)
    if (!good) throw new Error('see the log')
  }, 600000)
})
