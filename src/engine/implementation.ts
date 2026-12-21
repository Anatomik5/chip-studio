import type { LogicCell, Placement } from '../types/desktop'

type Cell = {
  type: string
  port_directions: Record<string, string>
  connections: Record<string, (number | string)[]>
  attributes: { NEXTPNR_BEL?: string }
}
type Module = { cells: Record<string, Cell>; ports: Record<string, { direction: string; bits: (number | string)[] }> }

/** Read-only connectivity by Yosys bit ID. String constants are not shared nets. */
export function logicGraph(json: string, top: string): LogicCell[] {
  const mod: Module = JSON.parse(json).modules[top]
  const nodes: LogicCell[] = []
  const drivers = new Map<number, number>()
  const loads: number[][] = []
  function add(name: string, type: string, pins: Cell['connections'], directions: Cell['port_directions']) {
    const index = nodes.length
    nodes.push({ name, type, inputs: [], outputs: [] })
    loads.push([])
    for (const [port, bits] of Object.entries(pins)) for (const bit of bits) {
      if (typeof bit !== 'number') continue
      if (directions[port] === 'output') drivers.set(bit, index)
      else loads[index].push(bit)
    }
  }
  for (const [name, pin] of Object.entries(mod.ports)) add(name, pin.direction === 'input' ? 'IN' : 'OUT',
    { pin: pin.bits }, { pin: pin.direction === 'input' ? 'output' : 'input' })
  for (const [name, cell] of Object.entries(mod.cells)) add(name, cell.type, cell.connections, cell.port_directions)
  loads.forEach((bits, i) => {
    for (const src of new Set(bits.map(bit => drivers.get(bit)))) {
      if (src === undefined) continue
      nodes[i].inputs.push(src)
      nodes[src].outputs.push(i)
    }
  })
  return nodes
}

interface Timing {
  utilization: Placement['utilization']
  fmax: Record<string, { achieved: number; constraint: number }>
  critical_paths: { from: string; to: string; path: { to: { cell: string; port: string }; delay: number; type: string }[] }[]
}

export function placementReport(routed: string, timing: string): Placement {
  const modules: Record<string, Module> = JSON.parse(routed).modules
  const data: Timing = JSON.parse(timing)
  const sites = Object.entries(Object.values(modules)[0].cells).map(([name, cell]) => {
    const bel = cell.attributes.NEXTPNR_BEL ?? ''
    const match = /^X(\d+)\/Y(\d+)\//.exec(bel)
    if (!match) throw Error('Missing placement: ' + name)
    return { name, type: cell.type, bel, x: Number(match[1]), y: Number(match[2]) }
  })
  const clocks = Object.entries(data.fmax).filter(([, c]) => c.achieved > 0 && c.constraint > 0)
    .map(([name, c]) => ({ name, ...c, slack: 1000 / c.constraint - 1000 / c.achieved }))
  const paths = data.critical_paths.map(({ from, to, path }) => ({
    from, to, delay: path.reduce((sum, step) => sum + step.delay, 0),
    steps: path.map(s => ({ cell: s.to.cell, port: s.to.port, type: s.type, delay: s.delay })),
  }))
  return { sites, clocks, paths, utilization: data.utilization }
}
