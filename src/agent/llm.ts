import type { ChatChunk, ChatRequest, LlmStatus, PullChunk } from '../types/desktop'

/** Language model access. The tutor depends only on this interface; which provider answers is decided behind it. */
export interface LlmBackend {
  status(): Promise<LlmStatus>
  start(): Promise<LlmStatus>
  chat(request: ChatRequest, onChunk: (chunk: ChatChunk) => void, signal?: AbortSignal): Promise<void>
  /** Loads a local model ahead of the first question. */
  warm?(model: string): Promise<void>
  pull(model: string, onChunk: (chunk: PullChunk) => void, signal?: AbortSignal): Promise<void>
}

export const RECOMMENDED_MODEL = 'qwen3.5:4b'
export const CLAUDE_MODEL = 'claude-opus-5-5'
export const OLLAMA_URL = 'http://127.0.0.1:11434'

/** Prefers Qwen models, then anything else that is installed. */
export const pickModel = (status: LlmStatus, saved?: string | null): string | undefined => {
  const names = status.models.map(m => m.name)
  return names.find(n => n === saved) ?? names.find(n => n === CLAUDE_MODEL) ?? names.find(n => n === RECOMMENDED_MODEL) ?? names.find(n => /qwen.*coder|qwen/i.test(n)) ?? names[0]
}

export async function* jsonLines<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader(), decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    const lines = buffer.split('\n')
    buffer = done ? '' : lines.pop()!
    for (const line of lines) if (line.trim()) yield JSON.parse(line) as T
    if (done) return
  }
}
async function post<T>(path: string, body: unknown, onChunk: (chunk: T) => void, signal?: AbortSignal) {
  const response = await fetch(OLLAMA_URL + path, { method: 'POST', body: JSON.stringify(body), signal })
  if (!response.ok) throw new Error((await response.json().catch(() => undefined) as { error?: string } | undefined)?.error ?? `HTTP ${response.status}`)
  for await (const chunk of jsonLines<T & { error?: string }>(response.body!)) { if (chunk.error) throw new Error(chunk.error); onChunk(chunk) }
}

/** Talks to Ollama directly. Used by tests and by the browser build. */
export const directBackend: LlmBackend = {
  async status() {
    try {
      const response = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2500) })
      return { running: true, installed: true, models: ((await response.json()) as LlmStatus).models.map(({ name, size }) => ({ name, size })) }
    } catch { return { running: false, installed: false, models: [] } }
  },
  start() { return this.status() },
  chat: ({ toolChoice, ...request }, onChunk, signal) => post('/api/chat', { ...request, tools: toolChoice === 'none' ? undefined : request.tools, stream: true }, onChunk, signal),
  pull: (model, onChunk, signal) => post('/api/pull', { model, stream: true }, onChunk, signal),
}

/** Routes requests through the Electron main process, which also can start Ollama. */
function desktopBackend(): LlmBackend {
  const api = window.chipStudio!
  const run = async (signal: AbortSignal | undefined, start: (id: string) => Promise<void>) => {
    const id = crypto.randomUUID(), cancel = () => api.llmCancel(id)
    signal?.addEventListener('abort', cancel)
    try { await start(id) } finally { signal?.removeEventListener('abort', cancel) }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  }
  return {
    status: () => api.llmStatus(),
    start: () => api.llmStart(),
    warm: model => api.llmWarm(model),
    chat: (request, onChunk, signal) => run(signal, id => api.llmChat(id, request, onChunk)),
    pull: (model, onChunk, signal) => run(signal, id => api.llmPull(id, model, onChunk)),
  }
}
export const createBackend = (): LlmBackend => typeof window !== 'undefined' && window.chipStudio ? desktopBackend() : directBackend
