import { parentPort, workerData } from 'node:worker_threads'
import { runHdl } from './hdl'

// WASM may block this thread while writing thousands of tiny chunks.
// Rate-limit at the producer, without relying on timers inside the worker.
let last = -Infinity, stage = ''
runHdl(workerData, snapshot => {
  const now = performance.now()
  if (stage === snapshot.stage && now - last < 100) return
  last = now
  stage = snapshot.stage
  parentPort!.postMessage(snapshot)
}).then(
  report => parentPort!.postMessage(report),
  error => parentPort!.postMessage({ ok: false, log: String(error).slice(-16000) }),
)
