import { existsSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import type { HdlJob, HdlReport, HdlProgress } from '../src/types/desktop'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, session, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { AiUpdate, ChatRequest, ExportedFolder, OpenedFile, SavedFile } from '../src/types/desktop'
import * as ollama from './ollama'
import * as providers from './providers'

const devServer = app.isPackaged ? undefined : process.env.CHIP_STUDIO_DEV_URL
const page = join(__dirname, '../dist/index.html')
const MAX_FILE = 2 * 1024 * 1024
let window: BrowserWindow | undefined

/** Only the app's own page may use the bridge. */
const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) => {
  const url = event.senderFrame?.url ?? ''
  if (!url.startsWith(devServer ?? pathToFileURL(page).href)) throw new Error('Untrusted sender')
}
const text = (value: unknown, limit: number): string => { if (typeof value !== 'string' || value.length > limit) throw new Error('Invalid argument'); return value }

let cancelHdl: (() => void) | undefined
ipcMain.on('hdl:cancel', event => { trusted(event); cancelHdl?.() })
ipcMain.handle('hdl:run', (event, job: HdlJob, id: string) => {
  trusted(event)
  const channel = 'hdl:progress:' + text(id, 64)
  if (cancelHdl || !['icarus', 'yosys', 'fpga'].includes(job.tool)) throw new Error('Invalid request or HDL tool busy')
  const workerData = { tool: job.tool, source: text(job.source, MAX_FILE), tests: text(job.tests, MAX_FILE), mhz: job.mhz, pcf: text(job.pcf ?? '', 65536) }
  const worker = new Worker(join(__dirname, 'hdlWorker.cjs'), { workerData, resourceLimits: { maxOldGenerationSizeMb: 384 } })
  return new Promise<HdlReport>(resolve => {
    const finish = (report: HdlReport) => {
      if (cancelHdl !== cancel) return
      cancelHdl = undefined
      clearTimeout(timer)
      void worker.terminate()
      resolve(report)
    }
    let tail = ''
    const cancel = () => finish({ ok: false, cancelled: true, log: tail + '\nCancelled' })
    cancelHdl = cancel
    const timer = setTimeout(() => finish({ ok: false, log: tail + '\nTimeout (60 s)' }), 60000)
    worker.on('message', (message: HdlProgress | HdlReport) => {
      if (cancelHdl !== cancel) return
      if ('ok' in message) return finish(message)
      tail = message.log
      if (!event.sender.isDestroyed()) event.sender.send(channel, message)
    })
    worker.once('error', error => finish({ ok: false, log: String(error) }))
    worker.once('exit', code => finish({ ok: false, log: 'Worker exited: ' + code }))
  })
})

ipcMain.handle('hdl:save', async (event, data: Uint8Array) => {
  trusted(event)
  if (!(data instanceof Uint8Array) || !data.length || data.length > MAX_FILE) throw Error('Invalid bitstream')
  const result = await dialog.showSaveDialog(window!, { defaultPath: 'hx8k-ct256.bin', filters: [{ name: 'iCE40', extensions: ['bin'] }] })
  if (!result.filePath || result.canceled) return undefined
  if (!/\.bin$/i.test(result.filePath)) throw Error('Expected .bin')
  await writeFile(result.filePath, data)
  return { name: basename(result.filePath) }
})

function createWindow() {
  window = new BrowserWindow({
    width: 1480, height: 920, minWidth: 1040, minHeight: 680, show: false, backgroundColor: '#EDF1EF', title: 'Chip Studio',
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  // The schematic needs all the room it can get.
  window.once('ready-to-show', () => { window?.maximize(); window?.show() })
  window.on('closed', () => { cancelHdl?.(); window = undefined })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(page)
}

ipcMain.handle('file:open', async (event): Promise<OpenedFile[]> => {
  trusted(event)
  const result = await dialog.showOpenDialog(window!, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Chip Studio, Verilog', extensions: ['chip', 'v', 'sv', 'vh', 'svh', 'hex', 'mem', 's', 'asm'] }] })
  if (result.canceled) return []
  return Promise.all(result.filePaths.slice(0, 200).map(async path => {
    if ((await stat(path)).size > MAX_FILE) throw new Error('The file is larger than 2 MB.')
    return { name: basename(path), text: await readFile(path, 'utf8') }
  }))
})
ipcMain.handle('file:export', async (event, files: OpenedFile[], question: { message: string; yes: string; no: string }): Promise<ExportedFolder | undefined> => {
  trusted(event)
  if (!Array.isArray(files) || !files.length || files.length > 200) throw new Error('Invalid argument')
  const clean = files.map(f => ({ name: basename(text(f?.name, 200)), text: text(f?.text, MAX_FILE) }))
  if (clean.some(f => !/^[^\\/:*?"<>|]+\.(s?vh?|hex|mem|s|asm|tcl|qsf|xdc|bat|sh|md)$/i.test(f.name))) throw new Error('Invalid file name')
  const result = await dialog.showOpenDialog(window!, { properties: ['openDirectory', 'createDirectory'] })
  if (result.canceled) return undefined
  const folder = result.filePaths[0], taken = clean.filter(f => existsSync(join(folder, f.name)))
  if (taken.length) {
    const answer = await dialog.showMessageBox(window!, { type: 'warning', message: text(question?.message, 500), detail: taken.map(f => f.name).join('\n'), buttons: [text(question?.no, 60), text(question?.yes, 60)], defaultId: 0, cancelId: 0 })
    if (answer.response !== 1) return undefined
  }
  for (const f of clean) await writeFile(join(folder, f.name), f.text, 'utf8')
  return { folder: basename(folder), count: clean.length }
})
ipcMain.handle('file:save', async (event, request: { suggestedName: string; text: string }): Promise<SavedFile | undefined> => {
  trusted(event)
  const content = text(request?.text, MAX_FILE * 4), name = basename(text(request?.suggestedName, 200)), extension = name.split('.').pop() ?? 'chip'
  const result = await dialog.showSaveDialog(window!, { defaultPath: join(app.getPath('documents'), name), filters: [{ name: extension, extensions: [extension] }] })
  if (result.canceled || !result.filePath) return undefined
  await writeFile(result.filePath, content, 'utf8')
  return { name: basename(result.filePath) }
})
const isLocal = () => providers.current() === 'ollama'
ipcMain.handle('ai:settings', event => { trusted(event); return providers.settings() })
ipcMain.handle('ai:configure', (event, update: AiUpdate) => { trusted(event); return providers.configure(update ?? {}) })
ipcMain.handle('llm:status', event => { trusted(event); return isLocal() ? ollama.status() : providers.status() })
ipcMain.handle('llm:start', event => { trusted(event); return isLocal() ? ollama.start() : providers.status() })
ipcMain.handle('llm:warm', (event, model: string) => { trusted(event); return isLocal() ? ollama.warm(text(model, 100)) : undefined })
ipcMain.handle('llm:chat', (event, id: string, request: ChatRequest) => {
  trusted(event)
  if (!isLocal()) return ollama.deliver(event.sender, text(id, 64), (emit, signal) => providers.chat(request, emit, signal))
  const { toolChoice, ...local } = request
  return ollama.stream(event.sender, text(id, 64), '/api/chat', toolChoice === 'none' ? { ...local, tools: undefined } : local)
})
ipcMain.handle('llm:pull', (event, id: string, model: string) => { trusted(event); return ollama.stream(event.sender, text(id, 64), '/api/pull', { model: text(model, 100) }) })
ipcMain.on('llm:cancel', (event, id: string) => { trusted(event); ollama.cancel(text(id, 64)) })

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus() })
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false))
    if (process.platform !== 'darwin') Menu.setApplicationMenu(app.isPackaged ? null : Menu.buildFromTemplate([{ role: 'viewMenu' }]))
    createWindow()
    app.on('activate', () => { if (!window) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('will-quit', ollama.shutdown)
}
