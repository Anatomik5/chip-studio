import { compile } from '../engine/compile'
import { CpuRun, designCpu } from '../engine/cpuLab'
import type { CpuDesign, CpuReading, LocalizedText } from '../types/netlist'

export type Request = { action: 'init'; design: CpuDesign; base: string } |
  { action:'sourceStep'; lines:number[];speed:number;line:number } |
  { action: 'play' | 'step' | 'pause' | 'nextOutput' | 'demo'; speed: number; line: number }
export type Response = { reading?: CpuReading; playing: boolean; error?: LocalizedText }

let run: CpuRun | undefined
let timer: ReturnType<typeof setTimeout> | undefined
const send = (data: Response) => self.postMessage(data)
self.onmessage = ({ data }: MessageEvent<Request>) => {
  clearTimeout(timer)
  try {
    if (data.action === 'init') {
      run = undefined
      const design = compile(designCpu(data.base, data.design))
      if (!design.ok) return send({ playing: false, error: design.diagnostics.find(d => d.severity === 'error')!.message })
      run = new CpuRun(design.netlist!, data.design.program)
    }
    if (!run) return
    const cpu = run
    if (data.action === 'step') cpu.step()
    const guided = data.action === 'nextOutput' || data.action === 'demo'
    const lines=data.action==='sourceStep'?data.lines:undefined
    const startLine=lines?.[cpu.line-1]
    const startPc=cpu.pc
    if (data.action !== 'play' && !guided && data.action!=='sourceStep') return send({ playing: false, reading: cpu.reading() })
    // Yield after a small slice. Never queue missed ticks when timers are throttled.
    const tick = () => {
      const start = performance.now()
      let hit = false
      const before = cpu.lastWriteCycle
      for (let i = 0; i < (guided||lines ? 64 : Math.max(1, Math.floor(data.speed / 20))); i++) {
        const committed = cpu.step()
        if (cpu.stop) break
        if(committed&&lines&&(lines[cpu.line-1]!==startLine||cpu.pc<=startPc)){hit=true;break}
        if (guided && cpu.lastWriteCycle !== before) break
        if (committed && data.line && cpu.line === data.line) { hit = true; break }
        if (performance.now() - start >= 4) break
      }
      const reading = cpu.reading()
      if (hit && !lines && !reading.stop) reading.stop = 'breakpoint'
      const wrote = cpu.lastWriteCycle !== before
      const playing = !hit&&!reading.stop && !(data.action === 'nextOutput' && wrote)
      send({ reading, playing })
      if (playing) timer = setTimeout(tick, guided ? wrote ? 800 : 50 : Math.max(46, Math.max(50, 1000 / data.speed) - (performance.now() - start)))
    }
    tick()
  } catch (error) {
    send({ playing: false, error: { ru: String(error), en: String(error) } })
  }
}
