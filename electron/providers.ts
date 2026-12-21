import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { app, safeStorage } from 'electron'
import OpenAI from 'openai'
import type { AiProvider, AiSettings, AiUpdate, ChatChunk, ChatMessage, ChatRequest, LlmStatus } from '../src/types/desktop'

/**
 * Cloud models, used only when the person chooses them and enters a key.
 * Keys are encrypted by the operating system and never sent back to the page.
 */
type Cloud = Exclude<AiProvider, 'ollama'>
interface Stored { provider: AiProvider; baseUrl: string; autoStart: boolean; keys: Partial<Record<Cloud, string>> }
const DEFAULT_URL = 'https://api.openai.com/v1'
const file = () => join(app.getPath('userData'), 'ai.json')
const isProvider = (value: unknown): value is AiProvider => value === 'ollama' || value === 'claude' || value === 'openai'
let stored: Stored | undefined
/** Keys that could not be encrypted live only until the app closes. */
const session: Partial<Record<Cloud, string>> = {}

function load(): Stored {
  if (stored) return stored
  let saved: Partial<Stored> = {}
  try { saved = JSON.parse(readFileSync(file(), 'utf8')) as Partial<Stored> } catch { /* first start, or a damaged file: use the defaults */ }
  return stored = { provider: isProvider(saved.provider) ? saved.provider : 'ollama', baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl : DEFAULT_URL, autoStart: saved.autoStart !== false, keys: saved.keys ?? {} }
}
function keyOf(provider: Cloud): string | undefined {
  const encrypted = load().keys[provider]
  if (session[provider]) return session[provider]
  try { return encrypted ? safeStorage.decryptString(Buffer.from(encrypted, 'base64')) : undefined } catch { return undefined }
}
/** Plain http would expose the key, so it is allowed only for servers on this computer. */
function checkUrl(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('The address must start with https://')
  return value.replace(/\/+$/, '')
}

export function settings(): AiSettings {
  const { provider, baseUrl, autoStart } = load()
  return { provider, baseUrl, autoStart, keys: { claude: !!keyOf('claude'), openai: !!keyOf('openai') }, secure: safeStorage.isEncryptionAvailable() }
}
export function configure(update: AiUpdate): AiSettings {
  const next = { ...load(), keys: { ...load().keys } }
  if (update.provider !== undefined) { if (!isProvider(update.provider)) throw new Error('Invalid argument'); next.provider = update.provider }
  if (typeof update.baseUrl === 'string') {
    const url = checkUrl(update.baseUrl.trim() || DEFAULT_URL)
    // A key belongs to the server it was entered for; never send it somewhere else.
    if (url !== next.baseUrl) { delete next.keys.openai; delete session.openai }
    next.baseUrl = url
  }
  if (typeof update.autoStart === 'boolean') next.autoStart = update.autoStart
  if (update.key) {
    const { provider, value } = update.key
    if ((provider !== 'claude' && provider !== 'openai') || (value !== null && (typeof value !== 'string' || value.length > 500))) throw new Error('Invalid argument')
    delete next.keys[provider]
    delete session[provider]
    const clean = value?.trim()
    if (clean) { if (safeStorage.isEncryptionAvailable()) next.keys[provider] = safeStorage.encryptString(clean).toString('base64'); else session[provider] = clean }
  }
  stored = next
  writeFileSync(file(), JSON.stringify(next), 'utf8')
  return settings()
}
export const current = () => load().provider

// ---------- clients ----------
// Everything is stated explicitly: the SDKs would otherwise read addresses and credentials from environment variables.
const claudeUrl = () => (!app.isPackaged && process.env.CHIP_STUDIO_CLAUDE_URL) || 'https://api.anthropic.com'
const claude = () => new Anthropic({ apiKey: keyOf('claude') ?? '', authToken: null, baseURL: claudeUrl(), maxRetries: 2 })
const openai = () => new OpenAI({ apiKey: keyOf('openai') ?? 'none', organization: null, project: null, baseURL: load().baseUrl, maxRetries: 2 })
const isLocal = () => /^http:/.test(load().baseUrl)

export async function status(): Promise<LlmStatus> {
  const provider = load().provider as Cloud
  if (!keyOf(provider) && !(provider === 'openai' && isLocal())) return { running: false, installed: true, models: [], needsKey: true }
  try {
    const models: string[] = []
    if (provider === 'claude') for await (const model of claude().models.list({ limit: 100 }, { timeout: 15000 })) models.push(model.id)
    else for await (const model of openai().models.list({ timeout: 15000 })) models.push(model.id)
    return { running: true, installed: true, models: models.map(name => ({ name, size: 0 })) }
  } catch (error) { return { running: false, installed: true, models: [], error: explain(error) } }
}
/** Short reason without request details, so a key can never end up in a message. */
function explain(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError || error instanceof OpenAI.AuthenticationError) return 'key'
  if (error instanceof Anthropic.RateLimitError || error instanceof OpenAI.RateLimitError) return 'limit'
  if (error instanceof Anthropic.APIConnectionError || error instanceof OpenAI.APIConnectionError) return 'network'
  if (error instanceof Anthropic.APIError || error instanceof OpenAI.APIError) return `${error.status ?? ''} ${error.message}`.trim().slice(0, 300)
  return error instanceof Error ? error.message.slice(0, 300) : 'unknown'
}

export async function chat(request: ChatRequest, emit: (chunk: ChatChunk) => void, signal: AbortSignal): Promise<void> {
  try { await (load().provider === 'claude' ? chatClaude : chatOpenAi)(request, emit, signal) } catch (error) { if (!signal.aborted) throw new Error(`provider:${explain(error)}`) }
}

// ---------- Claude ----------
type Beta = Anthropic.Beta.Messages.BetaMessageParam
interface ToolDefinition { function: { name: string; description: string; parameters: Anthropic.Beta.Messages.BetaTool.InputSchema } }
/** Our conversation format to Anthropic's: earlier answers are returned exactly as received, and tool results are grouped. */
export function toClaude(messages: ChatMessage[]): { system: string; messages: Beta[] } {
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n'), result: Beta[] = []
  for (const m of messages) {
    if (m.role === 'system') continue
    if (m.role === 'tool') {
      const block = { type: 'tool_result' as const, tool_use_id: m.tool_call_id ?? '', content: m.content }, last = result[result.length - 1]
      if (last?.role === 'user' && Array.isArray(last.content) && last.content.every(b => b.type === 'tool_result')) last.content.push(block)
      else result.push({ role: 'user', content: [block] })
    } else if (m.role === 'assistant') {
      if (!result.length) continue // a conversation must start with the user
      if (m.raw) result.push({ role: 'assistant', content: m.raw as NonNullable<Beta['content']> })
      else if (m.content.trim()) result.push({ role: 'assistant', content: m.content })
    } else result.push({ role: 'user', content: m.content })
  }
  return { system, messages: result }
}
async function chatClaude(request: ChatRequest, emit: (chunk: ChatChunk) => void, signal: AbortSignal) {
  const { system, messages } = toClaude(request.messages), current = /^claude-(opus|sonnet|fable|mythos|haiku)-5/.test(request.model), fallback = /^claude-(fable-5-[12]|opus-5|sonnet-5-5)/.test(request.model)
  const stream = claude().beta.messages.stream({
    model: request.model, max_tokens: 32000, system, messages, cache_control: { type: 'ephemeral' },
    tools: (request.tools as ToolDefinition[] | undefined)?.map(({ function: f }) => ({ name: f.name, description: f.description, input_schema: f.parameters, eager_input_streaming: true })),
    ...(request.toolChoice === 'none' ? { tool_choice: { type: 'none' as const } } : {}),
    ...(current ? { output_config: { effort: request.think ? 'high' as const : 'medium' as const } } : {}),
    // If a safety filter wrongly declines a harmless request, Anthropic retries it on another model.
    ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  }, { signal })
  for await (const event of stream) {
    if (event.type === 'content_block_start' && event.content_block.type === 'thinking') emit({ message: { thinking: ' ' } })
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') emit({ message: { content: event.delta.text } })
  }
  const message = await stream.finalMessage(), calls = message.content.filter(b => b.type === 'tool_use')
  if (message.stop_reason === 'refusal') throw new Error('refused')
  if (message.stop_reason === 'max_tokens' && calls.length) throw new Error('the answer was cut off')
  emit({ message: { raw: JSON.parse(JSON.stringify(message.content)) as unknown[], tool_calls: calls.map(c => ({ id: c.id, function: { name: c.name, arguments: (c.input ?? {}) as Record<string, unknown> } })) }, done: true })
}

// ---------- OpenAI-compatible servers (OpenAI, OpenRouter, Groq, LM Studio, ...) ----------
export function toOpenAi(messages: ChatMessage[]): OpenAI.ChatCompletionMessageParam[] {
  return messages.map(m => {
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id ?? '', content: m.content }
    if (m.role === 'assistant') return { role: 'assistant', content: m.content || null, ...(m.tool_calls?.length ? { tool_calls: m.tool_calls.map(c => ({ id: c.id ?? '', type: 'function' as const, function: { name: c.function.name, arguments: JSON.stringify(c.function.arguments) } })) } : {}) }
    return { role: m.role, content: m.content }
  })
}
async function chatOpenAi(request: ChatRequest, emit: (chunk: ChatChunk) => void, signal: AbortSignal) {
  const stream = await openai().chat.completions.create({
    model: request.model, messages: toOpenAi(request.messages), stream: true,
    ...(request.tools?.length ? { tools: request.tools as OpenAI.ChatCompletionTool[], tool_choice: request.toolChoice === 'none' ? 'none' as const : 'auto' as const } : {}),
  }, { signal })
  const calls: { id: string; name: string; args: string }[] = []
  let reason: string | null = null
  for await (const part of stream) {
    const choice = part.choices[0]
    if (!choice) continue
    if (choice.delta?.content) emit({ message: { content: choice.delta.content } })
    for (const piece of choice.delta?.tool_calls ?? []) {
      const call = calls[piece.index] ??= { id: '', name: '', args: '' }
      if (piece.id) call.id = piece.id
      if (piece.function?.name) call.name += piece.function.name
      if (piece.function?.arguments) call.args += piece.function.arguments
    }
    reason = choice.finish_reason ?? reason
  }
  if (reason === 'length' && calls.length) throw new Error('the answer was cut off')
  emit({ message: { tool_calls: calls.filter(Boolean).map((c, i) => ({ id: c.id || `call_${i}`, function: { name: c.name, arguments: parse(c.args) } })) }, done: true })
}
/** Broken arguments become an empty object; the tool then answers with an error the model can react to. */
function parse(text: string): Record<string, unknown> {
  try { const value = JSON.parse(text || '{}') as unknown; return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {} } catch { return {} }
}
