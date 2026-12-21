import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DesktopApi, HdlProgress } from '../src/types/desktop'

/** Streams one request: chunks arrive on a channel private to this id until the main process resolves the call. */
async function stream<T>(channel: string, id: string, payload: unknown, onChunk: (chunk: T) => void) {
  const name = `llm:chunk:${id}`
  let received = 0, arrived = () => {}
  const listener = (_: IpcRendererEvent, chunk: T) => { received++; onChunk(chunk); arrived() }
  ipcRenderer.on(name, listener)
  try {
    // The reply can overtake the last chunks, so wait until as many have arrived as were sent.
    const sent = await ipcRenderer.invoke(channel, id, payload) as number
    if (received < sent) await new Promise<void>(resolve => { const timer = setTimeout(resolve, 3000); arrived = () => { if (received >= sent) { clearTimeout(timer); resolve() } } })
  } finally { ipcRenderer.removeListener(name, listener) }
}

const api: DesktopApi = {
  runHdl: async (job, progress) => {
    const id = crypto.randomUUID()
    const channel = 'hdl:progress:' + id
    const listener = (_: IpcRendererEvent, snapshot: HdlProgress) => progress?.(snapshot)
    ipcRenderer.on(channel, listener)
    try { return await ipcRenderer.invoke('hdl:run', job, id) }
    finally { ipcRenderer.removeListener(channel, listener) }
  },
  cancelHdl: () => ipcRenderer.send('hdl:cancel'),
  saveBitstream: data => ipcRenderer.invoke('hdl:save', data),
  openFiles: () => ipcRenderer.invoke('file:open'),
  exportFiles: (files, question) => ipcRenderer.invoke('file:export', files, question),
  saveFile: request => ipcRenderer.invoke('file:save', request),
  aiSettings: () => ipcRenderer.invoke('ai:settings'),
  aiConfigure: update => ipcRenderer.invoke('ai:configure', update),
  llmWarm: model => ipcRenderer.invoke('llm:warm', model),
  llmStatus: () => ipcRenderer.invoke('llm:status'),
  llmStart: () => ipcRenderer.invoke('llm:start'),
  llmChat: (id, request, onChunk) => stream('llm:chat', id, request, onChunk),
  llmPull: (id, model, onChunk) => stream('llm:pull', id, model, onChunk),
  llmCancel: id => ipcRenderer.send('llm:cancel', id),
}
contextBridge.exposeInMainWorld('chipStudio', api)
