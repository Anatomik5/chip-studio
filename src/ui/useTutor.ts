import {readPreference,writePreference} from './preferences'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { describeElement } from '../agent/explain'
import { createBackend, pickModel } from '../agent/llm'
import type { Proposal, Workspace } from '../agent/tools'
import { askTutor, type TutorTurn } from '../agent/tutor'
import { compile } from '../engine/compile'
import type { AiSettings, AiUpdate, LlmStatus } from '../types/desktop'
import type { Lang } from '../types/netlist'
import type { Studio } from './useStudio'

export interface ChatItem {
  fresh?: boolean
  id: number; role: 'user' | 'assistant' | 'notice'; text: string
  proposal?: Proposal; decision?: 'applied' | 'rejected' | 'undone'; undo?: { source: string; tests: string }
}
export interface Draft { text: string; thinking: boolean; tool?: string }
const modelKey = (provider: string) => `chip-studio-model-${provider}`
const unix = (text: string) => text.replace(/\r\n/g, '\n')

function workspaceOf(studio: Studio): Workspace {
  const source = unix(studio.source), compiled = compile(source), element = studio.selected && compiled.netlist && describeElement(compiled.netlist, studio.selected)
  return { source, tests: studio.tests, compiled, state: studio.frame?.state, selected: element ? `${element.title} (line ${element.line}): ${element.text.en}` : undefined }
}

/** Conversation with the local model. The user's project changes only in `decide`, after an explicit click. */
export function useTutor(studio: Studio, lang: Lang) {
  const backend = useMemo(createBackend, [])
  const [settings, setSettings] = useState<AiSettings>(), provider = useRef('ollama'), [status, setStatus] = useState<LlmStatus>(), [model, setModelState] = useState<string>(), [items, setItems] = useState<ChatItem[]>([]), [draft, setDraft] = useState<Draft>()
  const [think, setThink] = useState(false), [starting, setStarting] = useState(false), [download, setDownload] = useState<{ model: string; share: number; text: string }>()
  const abort = useRef<AbortController | null>(null), nextId = useRef(1), latest = useRef(studio), talk = useRef(items)
  latest.current = studio
  talk.current = items
  const t = (ru: string, en: string) => lang === 'ru' ? ru : en
  const reason = (error: unknown) => {
    const text = error instanceof Error ? error.message : String(error), cloud = /provider:(.*)$/s.exec(text)?.[1]
    if (cloud === 'key') return t('ключ API не подошёл', 'the API key was not accepted')
    if (cloud === 'limit') return t('исчерпан лимит запросов или баланс', 'the request limit or balance is used up')
    if (cloud === 'network') return t('нет связи с сервисом', 'the service cannot be reached')
    if (cloud === 'refused') return t('сервис отказался отвечать на этот запрос', 'the service declined this request')
    return cloud ?? text
  }

  const add = useCallback((item: Omit<ChatItem, 'id'>) => setItems(list => [...list, { ...item, id: nextId.current++ }]), [])
  const request = useRef<AbortController>()
  useEffect(() => {
    setItems([])
    return () => request.current?.abort()
  }, [studio.projectSession])
  const accept = useCallback((next: LlmStatus) => {
    const chosen = pickModel(next, readPreference(modelKey(provider.current)))
    setStatus(next)
    setModelState(chosen)
    return chosen
  }, [])
  const refresh = useCallback(async () => accept(await backend.status()), [backend, accept])
  const start = useCallback(async () => {
    setStarting(true)
    try { return accept(await backend.start()) } finally { setStarting(false) }
  }, [backend, accept])
  // Ollama starts together with the app unless that is switched off.
  useEffect(() => {
    // A standalone HTML file has an opaque origin. Probe localhost only on request.
    if (!window.chipStudio && location.protocol === 'file:') {
      accept({ running: false, installed: false, models: [] })
      return
    }
    void (async () => {
      const saved = await window.chipStudio?.aiSettings()
      if (saved) { setSettings(saved); provider.current = saved.provider }
      const now = await backend.status()
      accept(now)
      if (saved?.provider === 'ollama' && saved.autoStart && !now.running && now.installed) await start()
    })()
  }, [backend, accept, start])
  const configure = async (update: AiUpdate) => {
    const next = await window.chipStudio!.aiConfigure(update)
    setSettings(next)
    provider.current = next.provider
    setStatus(undefined)
    if (next.provider === 'ollama' && next.autoStart) await start(); else await refresh()
  }
  const setModel = (name: string) => { writePreference(modelKey(provider.current), name); setModelState(name) }
  /** Loading a local model takes seconds, so it begins when the person starts typing. */
  const warmed = useRef('')
  const warm = () => { if (model && provider.current === 'ollama' && warmed.current !== model) { warmed.current = model; void backend.warm?.(model) } }

  const ask = async (question: string, fresh = false) => {
    if (abort.current) return
    const now = latest.current
    const controller = new AbortController(), history: TutorTurn[] = fresh ? [] : talk.current.flatMap(i => i.role === 'notice' ? [] : [{ role: i.role, content: i.text.slice(0, 1500) }])
    abort.current = controller
    request.current = controller
    add({ role: 'user', text: question })
    setDraft({ text: '', thinking: false })
    try {
      const chosen = (await backend.status()).running && model ? model : await start()
      if (controller.signal.aborted || now.projectSession !== latest.current.projectSession) return
      if (!chosen) {
        add({ role: 'notice', text: provider.current !== 'ollama' ? t('Сервис ИИ не отвечает. Проверьте ключ и адрес в настройках наставника.', 'The AI service is not answering. Check the key and address in the tutor settings.') : t('Локальная модель не подключена. Кнопка вверху этой панели поможет её запустить или скачать. Подсказки к ошибкам и поиск неисправности работают и без неё.', 'No local model is connected. The button at the top of this panel helps you start or download one. Error hints and the fault finder work without it.') })
        return
      }
      const reply = await askTutor({
        backend, model: chosen, lang, think, question, step: now.step, history, signal: controller.signal,
        workspace: fresh ? { source: '', tests: '', compiled: compile('') } : workspaceOf(now),
        onEvent: event => setDraft(d => {
          if (!d) return d
          if (event.type === 'text') return { ...d, text: d.text + event.text, thinking: false }
          return event.type === 'thinking' ? { ...d, thinking: true } : { text: '', thinking: false, tool: event.text }
        }),
      })
      if (!controller.signal.aborted && now.projectSession === latest.current.projectSession)
        add({ role: 'assistant', text: reply.text, proposal: reply.proposal, fresh })
    } catch (error) {
      if (controller.signal.aborted) return
      add({ role: 'notice', text: `${t('Модель не ответила', 'The model did not answer')}: ${reason(error)}` })
      void refresh()
    } finally {
      request.current = undefined
      abort.current = null
      setDraft(undefined)
    }
  }
  const stop = () => abort.current?.abort()

  const decide = (id: number, decision: NonNullable<ChatItem['decision']>) => {
    const item = items.find(i => i.id === id), now = latest.current
    if (!item?.proposal) return
    if (decision === 'applied') {
      if (item.fresh || !now.source.trim()) now.open({ title: t('Новая схема', 'New design'), source: item.proposal.source, tests: item.proposal.tests ?? '' })
      else now.applyChange(item.proposal.source, item.proposal.tests)
    }
    if (decision === 'undone' && item.undo) now.applyChange(item.undo.source, item.undo.tests)
    setItems(list => list.map(i => i.id === id ? { ...i, decision, undo: decision === 'applied' ? { source: now.source, tests: now.tests } : undefined } : i))
  }
  /** Offers a change found by the engine itself, through the same review card. */
  const offer = (text: string, proposal?: Proposal) => {
    if (studio.projectSession === latest.current.projectSession && studio.source === latest.current.source && studio.tests === latest.current.tests)
      add({ role: 'assistant', text, proposal })
  }

  const pull = async (name: string) => {
    const controller = new AbortController()
    abort.current = controller
    setDownload({ model: name, share: 0, text: '' })
    try {
      await backend.pull(name, chunk => setDownload(d => d && { ...d, text: chunk.status ?? d.text, share: chunk.total ? (chunk.completed ?? 0) / chunk.total : d.share }), controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) add({ role: 'notice', text: `${t('Не удалось скачать модель', 'The model could not be downloaded')}: ${reason(error)}` })
    } finally {
      abort.current = null
      setDownload(undefined)
      void refresh()
    }
  }
  return { settings, configure, warm, status, model, setModel, items, draft, think, setThink, starting, start, refresh, ask, stop, decide, offer, pull, download, clear: () => setItems([]) }
}
export type Tutor = ReturnType<typeof useTutor>
