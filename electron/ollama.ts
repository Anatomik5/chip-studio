import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { WebContents } from 'electron'
import { jsonLines, OLLAMA_URL as BASE } from '../src/agent/llm'
import type { LlmStatus } from '../src/types/desktop'

/** Requests in flight for every provider, so that each can be cancelled. */
const active = new Map<string, AbortController>()
let server: ChildProcess | undefined

function findExecutable(): string | undefined {
  const file = process.platform === 'win32' ? 'ollama.exe' : 'ollama'
  const folders = [...(process.env.PATH ?? '').split(delimiter), join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama'), '/usr/local/bin', '/opt/homebrew/bin', '/Applications/Ollama.app/Contents/Resources']
  return folders.filter(Boolean).map(folder => join(folder, file)).find(path => existsSync(path))
}

export async function status(): Promise<LlmStatus> {
  try {
    const response = await fetch(`${BASE}/api/tags`, { signal: AbortSignal.timeout(2500) })
    const { models } = await response.json() as { models: { name: string; size: number }[] }
    return { running: true, installed: true, models: models.map(({ name, size }) => ({ name, size })) }
  } catch { return { running: false, installed: !!findExecutable(), models: [] } }
}

export async function start(): Promise<LlmStatus> {
  const current = await status(), executable = findExecutable()
  if (current.running || !executable) return current
  server = spawn(executable, ['serve'], { windowsHide: true, stdio: 'ignore' })
  server.on('error', () => { server = undefined })
  server.on('exit', () => { server = undefined })
  for (let i = 0; i < 40; i++) {
    await new Promise(resolve => setTimeout(resolve, 500))
    const now = await status()
    if (now.running) return now
    if (!server) break
  }
  return status()
}

/** Stops Ollama only if this app started it. On Windows the model runner is a child process, so the whole tree goes. */
export function shutdown() {
  for (const controller of active.values()) controller.abort()
  if (!server?.pid) return
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', detached: true }).unref()
  else server.kill()
  server = undefined
}

/** Runs a streaming request, passes its chunks to the page and makes it cancellable. Returns how many chunks were sent. */
export async function deliver(target: WebContents, id: string, run: (emit: (chunk: object) => void, signal: AbortSignal) => Promise<void>): Promise<number> {
  let sent = 0
  const controller = new AbortController(), cancel = () => controller.abort()
  active.set(id, controller)
  target.once('destroyed', cancel)
  try { await run(chunk => { if (!target.isDestroyed()) { target.send(`llm:chunk:${id}`, chunk); sent++ } }, controller.signal) } catch (error) { if (!controller.signal.aborted) throw error } finally {
    active.delete(id)
    if (!target.isDestroyed()) target.removeListener('destroyed', cancel)
  }
  return sent
}
/** An empty conversation makes Ollama load the model and keep it ready. */
export async function warm(model: string): Promise<void> {
  await fetch(`${BASE}/api/chat`, { method: 'POST', body: JSON.stringify({ model, messages: [], options: { num_ctx: 16384 } }), signal: AbortSignal.timeout(120000) }).catch(() => undefined)
}
export const stream = (target: WebContents, id: string, path: '/api/chat' | '/api/pull', body: object): Promise<number> => deliver(target, id, async (emit, signal) => {
  const response = await fetch(BASE + path, { method: 'POST', body: JSON.stringify({ ...body, stream: true }), signal })
  if (!response.ok || !response.body) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? `Ollama answered ${response.status}`)
  for await (const chunk of jsonLines<{ error?: string }>(response.body)) {
    if (chunk.error) throw new Error(chunk.error)
    emit(chunk)
  }
})
export const cancel = (id: string) => active.get(id)?.abort()
