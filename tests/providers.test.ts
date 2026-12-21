import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ChatChunk, ChatMessage } from '../src/types/desktop'

const folder = mkdtempSync(join(tmpdir(), 'chip-studio-ai-'))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => folder }, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from([...s].reverse().join('')), decryptString: (b: Buffer) => [...b.toString()].reverse().join('') } }))

/** Stands in for both services: checks nothing, records requests, answers with one tool call. */
let server: Server, requests: { path: string; headers: IncomingMessage['headers']; body: Record<string, any> }[] = []
beforeAll(async () => {
  server = createServer((req, res) => {
    let text = ''
    req.on('data', d => { text += d }).on('end', () => {
      requests.push({ path: req.url!, headers: req.headers, body: text ? JSON.parse(text) : {} })
      if (req.headers['x-api-key'] === 'bad' || req.headers.authorization === 'Bearer bad') { res.writeHead(401, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"authentication_error","message":"secret detail"}}'); return }
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'claude-opus-5-5', type: 'model' }, { id: 'other', type: 'model' }], has_more: false, first_id: 'a', last_id: 'b' })); return }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (data: object, event?: string) => res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`)
      if (req.url!.includes('/messages')) {
        const ev = (type: string, rest: object) => send({ type, ...rest }, type)
        ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
        ev('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }); ev('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'SIG' } }); ev('content_block_stop', { index: 0 })
        ev('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }); ev('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'Смотрю' } }); ev('content_block_stop', { index: 1 })
        ev('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'tu_1', name: 'inspect_signal', input: {} } }); ev('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '{"name":' } }); ev('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '"count"}' } }); ev('content_block_stop', { index: 2 })
        ev('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 9 } }); ev('message_stop', {})
      } else {
        const part = (delta: object, finish: string | null = null) => send({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'x', choices: [{ index: 0, delta, finish_reason: finish }] })
        part({ role: 'assistant', content: 'Смотрю' }); part({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'inspect_signal', arguments: '{"name":' } }] }); part({ tool_calls: [{ index: 0, function: { arguments: '"count"}' } }] }); part({}, 'tool_calls')
        res.write('data: [DONE]\n\n')
      }
      res.end()
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  process.env.CHIP_STUDIO_CLAUDE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  // Load both SDKs during fixture setup, before timing the streaming assertions.
  await import('../electron/providers')
})
afterAll(() => { server.close(); delete process.env.CHIP_STUDIO_CLAUDE_URL })

const talk: ChatMessage[] = [{ role: 'system', content: 'Rules' }, { role: 'assistant', content: 'old' }, { role: 'user', content: 'Что это?' }]
const tools = [{ type: 'function', function: { name: 'inspect_signal', description: 'd', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } }]
async function collect(messages: ChatMessage[], think = false, toolChoice?: 'none') {
  const { chat } = await import('../electron/providers'), chunks: ChatChunk[] = []
  await chat({ model: 'claude-opus-5-5', messages, tools, think, toolChoice }, c => chunks.push(c), new AbortController().signal)
  return { text: chunks.map(c => c.message?.content ?? '').join(''), calls: chunks.flatMap(c => c.message?.tool_calls ?? []), raw: chunks.find(c => c.message?.raw)?.message?.raw }
}

describe('cloud providers', () => {
  it('Claude: streams text, returns tool calls, and gets its own blocks back unchanged', async () => {
    const { configure, status } = await import('../electron/providers')
    configure({ provider: 'claude', key: { provider: 'claude', value: ' sk-test ' } })
    expect((await status()).models.map(m => m.name)).toContain('claude-opus-5-5')
    const first = await collect(talk)
    expect(first).toMatchObject({ text: 'Смотрю', calls: [{ id: 'tu_1', function: { name: 'inspect_signal', arguments: { name: 'count' } } }] })
    const sent = requests[requests.length - 1]
    expect(sent.headers.authorization ?? sent.headers['x-api-key']).toMatch(/^(Bearer )?sk-test$/)
    expect(sent.body).toMatchObject({ model: 'claude-opus-5-5', system: 'Rules', messages: [{ role: 'user', content: 'Что это?' }], output_config: { effort: 'medium' }, fallbacks: 'default' })
    for (const key of ['temperature', 'thinking', 'budget_tokens']) expect(sent.body).not.toHaveProperty(key)
    await collect([...talk, { role: 'assistant', content: first.text, tool_calls: first.calls, raw: first.raw }, { role: 'tool', tool_call_id: 'tu_1', content: '4-bit' }, { role: 'tool', tool_call_id: 'tu_2', content: 'x' }], true, 'none')
    const next = requests[requests.length - 1].body
    expect(next.messages[1].content).toEqual(first.raw)
    expect(next.messages[2].content.map((b: { tool_use_id: string }) => b.tool_use_id)).toEqual(['tu_1', 'tu_2'])
    expect(next).toMatchObject({ tool_choice: { type: 'none' }, output_config: { effort: 'high' } })
    expect(next.tools).toEqual(sent.body.tools)
  })
  it('OpenAI-compatible: joins split tool arguments and answers by call id', async () => {
    const { configure } = await import('../electron/providers')
    configure({ provider: 'openai', baseUrl: process.env.CHIP_STUDIO_CLAUDE_URL!, key: { provider: 'openai', value: 'k1' } })
    const first = await collect(talk)
    expect(first).toMatchObject({ text: 'Смотрю', calls: [{ id: 'call_1', function: { name: 'inspect_signal', arguments: { name: 'count' } } }] })
    await collect([...talk, { role: 'assistant', content: '', tool_calls: first.calls }, { role: 'tool', tool_call_id: 'call_1', content: 'ok' }])
    expect(requests[requests.length - 1].body.messages.slice(-2)).toEqual([{ role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'inspect_signal', arguments: '{"name":"count"}' } }] }, { role: 'tool', tool_call_id: 'call_1', content: 'ok' }])
  })
  it('never exposes a key, never stores it in the clear, and never sends it to another address', async () => {
    const { configure, settings } = await import('../electron/providers')
    configure({ provider: 'openai', baseUrl: process.env.CHIP_STUDIO_CLAUDE_URL!, key: { provider: 'openai', value: 'sk-secret' } })
    expect(JSON.stringify(settings())).not.toContain('sk-secret')
    expect(readFileSync(join(folder, 'ai.json'), 'utf8')).not.toContain('sk-secret')
    expect(configure({ baseUrl: 'https://other.example/v1' }).keys.openai).toBe(false)
    expect(() => configure({ baseUrl: 'http://other.example/v1' })).toThrow()
  })
  it('explains a rejected key without leaking the response', async () => {
    const { configure, status, chat } = await import('../electron/providers')
    configure({ provider: 'claude', key: { provider: 'claude', value: 'bad' } })
    expect(await status()).toMatchObject({ running: false, error: 'key' })
    await expect(chat({ model: 'claude-opus-5-5', messages: talk }, () => undefined, new AbortController().signal)).rejects.toThrow('provider:key')
  })
})
