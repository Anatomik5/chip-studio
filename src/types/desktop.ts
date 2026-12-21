/** Contract between the Electron main process, the preload bridge and the renderer. */
export type AiProvider = 'ollama' | 'claude' | 'openai'
/** What the page may know: whether a key exists, never the key itself. */
export interface AiSettings { provider: AiProvider; baseUrl: string; autoStart: boolean; keys: { claude: boolean; openai: boolean }; secure: boolean }
export interface AiUpdate { provider?: AiProvider; baseUrl?: string; autoStart?: boolean; key?: { provider: 'claude' | 'openai'; value: string | null } }

export interface ChatToolCall { id?: string; function: { name: string; arguments: Record<string, unknown> } }
export interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: ChatToolCall[]; tool_name?: string; tool_call_id?: string; /** The provider's own form of this answer; must be sent back unchanged. */ raw?: unknown[] }
export interface ChatRequest {
  model: string
  messages: ChatMessage[]
  tools?: unknown[]
  /** 'none' asks for a final answer in words. */
  toolChoice?: 'none'
  think?: boolean
  options?: Record<string, number>
}
/** One line of Ollama's streaming answer, as far as the app uses it. */
export interface ChatChunk { message?: { content?: string; thinking?: string; tool_calls?: ChatToolCall[]; raw?: unknown[] }; done?: boolean; error?: string }
export interface PullChunk { status?: string; total?: number; completed?: number; error?: string }

export interface LlmModel { name: string; size: number }
export interface LlmStatus { running: boolean; installed: boolean; models: LlmModel[]; needsKey?: boolean; /** 'key', 'limit', 'network' or the service's own message. */ error?: string }

export interface OpenedFile { name: string; text: string }
export interface SavedFile { name: string }
export interface ExportedFolder { folder: string; count: number }

export type HdlTool = 'yosys' | 'icarus' | 'fpga'
export interface HdlJob { tool: HdlTool; source: string; tests: string; mhz?: number; pcf?: string }
export interface LogicCell { name: string; type: string; inputs: number[]; outputs: number[] }
export interface Placement {
  constrained?: boolean
  sites: { name: string; type: string; x: number; y: number; bel: string }[]
  utilization: Record<string, { used: number; available: number }>
  clocks: { name: string; achieved: number; constraint: number; slack: number }[]
  paths: { from: string; to: string; delay: number; steps: { cell: string; port: string; type: string; delay: number }[] }[]
}
export type HdlStage = 'compile' | 'icarus' | 'yosys' | 'nextpnr' | 'icepack'
export interface HdlProgress { stage: HdlStage; log: string }
export interface HdlReport {
  cancelled?: boolean
  elapsedMs?: number
  graphs?: { rtl: LogicCell[]; gates: LogicCell[] }
  placement?: Placement
  bitstream?: Uint8Array
  ok: boolean
  log: string
  cells?: Record<string, number>
  checks?: number
}

export interface DesktopApi {
  runHdl(job: HdlJob, progress?: (snapshot: HdlProgress) => void): Promise<HdlReport>
  cancelHdl(): void
  saveBitstream(data: Uint8Array): Promise<SavedFile | undefined>
  /** Several files may be chosen at once. Empty when the dialog is cancelled. */
  openFiles(): Promise<OpenedFile[]>
  /** Asks for a folder and writes every file into it; existing files are replaced only after confirmation. */
  exportFiles(files: OpenedFile[], question: { message: string; yes: string; no: string }): Promise<ExportedFolder | undefined>
  saveFile(request: { suggestedName: string; text: string }): Promise<SavedFile | undefined>
  aiSettings(): Promise<AiSettings>
  aiConfigure(update: AiUpdate): Promise<AiSettings>
  llmStatus(): Promise<LlmStatus>
  /** Loads the local model ahead of the first question. */
  llmWarm(model: string): Promise<void>
  llmStart(): Promise<LlmStatus>
  /** Streams JSON lines; resolves when the stream ends. Cancel with `llmCancel(id)`. */
  llmChat(id: string, request: ChatRequest, onChunk: (chunk: ChatChunk) => void): Promise<void>
  llmPull(id: string, model: string, onChunk: (chunk: PullChunk) => void): Promise<void>
  llmCancel(id: string): void
}
declare global { interface Window { chipStudio?: DesktopApi } }
