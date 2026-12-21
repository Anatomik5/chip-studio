import { useEffect, useRef } from 'react'
import { analyze } from '../../engine/analysis'
import { chipModel } from '../../engine/chip'
import { compile } from '../../engine/compile'
import { schedule } from '../../engine/schedule'
import { projects } from '../../library'

/** Slowly turning Tiny8 on the start screen. Purely decorative, so failures are silent. */
export default function HeroChip() {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let dispose: (() => void) | undefined, alive = true
    void Promise.all([import('./scene'), document.fonts.load('600 40px "IBM Plex Mono"')]).then(([{ ChipScene }]) => {
      if (!alive || !host.current) return
      const netlist = compile(projects.find(p => p.id === 'cpu')!.source).netlist!, plan = schedule(netlist), model = chipModel(netlist, plan, analyze(netlist, 'fpga'))
      const scene = new ChipScene(host.current, { onSelect: () => undefined, onOpen: () => undefined, onHover: () => undefined }, { title: 'TINY8', decorative: true })
      scene.setModel(model)
      scene.setLid(true)
      let beat = 0
      const pulse = () => { const links = model.links.filter((_, i) => (i + beat) % 4 === 0); beat++; scene.setLook({ mode: 'activity', heat: new Map(), marks: new Map(), high: new Set(), pulses: new Map(links.map((l, i) => [l, i % 4])), active: new Set(links.map(l => l.from)) }, true) }
      pulse()
      const timer = setInterval(pulse, 1500)
      dispose = () => { clearInterval(timer); scene.dispose() }
    }).catch(() => undefined)
    return () => { alive = false; dispose?.() }
  }, [])
  return <div className="hero-chip" ref={host} aria-hidden="true" />
}
