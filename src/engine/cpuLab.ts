import { joinFiles, splitFiles } from './files'
import { assemble, disassemble, registerName } from './rv32'
import { CircuitSimulator, readSignal } from './simulator'
import type { CpuDesign, CpuReading, CpuPath, Netlist } from '../types/netlist'

/** A blocking RAM transaction includes its final commit edge. */
export function ramCycles({ ramNs = 0, mhz = 10 }: CpuDesign) {
  if (![0, 20, 60, 100].includes(ramNs) || ![1, 5, 10, 25, 50, 100].includes(mhz)) throw Error('Invalid memory timing')
  return Math.max(1, Math.ceil(ramNs * mhz / 1000))
}

/** Generate regular, editable project files. All visible I/O belongs to the HDL. */
export function designCpu(base: string, design: CpuDesign) {
  const { rom, ram, leds, input, program } = design
  if (![rom, ram].every(n => [32, 64, 128, 256].includes(n)) || ![4, 8, 16].includes(leds) ||
      !Number.isInteger(input) || input < 0 || input > 0xffffffff) throw Error('Invalid CPU configuration')
  const files = splitFiles(base)
  const top = files.find(f => f.name === 'riscv.v')!
  const memory = files.find(f => f.name === 'memory.v')!
  files.find(f => f.name === 'program.s')!.text = program.replace(/^\/\/ @/gm, '# @')
  top.text = top.text.replace('output            halted', 'output            halted,\n  output [' + (leds - 1) + ':0] leds')
    .replace('  wire [31:0] instr', '  assign leds = out[' + (leds - 1) + ':0];\n  wire [31:0] instr')
  const address = (depth: number) => 'addr[' + (Math.log2(depth) + 1) + ':2]'
  if (design.timer) {
    top.text = top.text.replace('.load(load_value)', '.load(ram_value)')
      .replace('  data_memory u_data', `  // Read completed cycles with lw at 0x404. The counter freezes on halt.
  reg [31:0] ticks = 32'd0;
  always @(posedge clk) begin
    if (reset) ticks <= 32'd0;
    else if (!halted) ticks <= ticks + 32'd1;
  end
  wire [31:0] ram_value;
  wire from_timer = (result == 32'h404) && (funct3 == 3'b010);
  assign load_value = from_timer ? ticks : ram_value;
  data_memory u_data`)
  }
  // Keep the high I/O region from aliasing writes to low RAM addresses.
  top.text = top.text.replace('is_store && !to_output', 'is_store && (result < 32\'d' + ram * 4 + ')')
  const waits = ramCycles(design) - 1
  if (waits) {
    top.text = top.text.replace('one instruction per clock cycle', 'blocking RAM, single-cycle ALU')
      .replace('  registers u_regs', `  // RAM: ${design.ramNs} ns at ${design.mhz} MHz. MMIO bypasses the wait states.
  reg [3:0] elapsed = 4'd0;
  wire ram_access = (is_load || is_store) && (result < 32'd${ram * 4});
  wire stall = ram_access && (elapsed < 4'd${waits});
  wire [3:0] remaining = stall ? (4'd${waits} - elapsed) : 4'd0;
  always @(posedge clk) begin
    if (reset || !stall) elapsed <= 4'd0;
    else elapsed <= elapsed + 4'd1;
  end
  registers u_regs`)
      .replace('.write(reg_write &&', '.write(reg_write && !stall &&')
      .replace('.write(is_store &&', '.write(is_store && !stall &&')
      .replace('else if (halted)', 'else if (halted || stall)')
  }
  memory.text = memory.text.replace('64 instructions', rom + ' instructions').replace('64 words', ram + ' words')
    .replace('rom [0:63]', 'rom [0:' + (rom - 1) + ']')
    .replace('ram [0:63];', 'ram [0:' + (ram - 1) + '];\n  initial $readmemh("data.hex", ram);')
    .replace('rom[addr[7:2]]', 'rom[' + address(rom) + ']').replaceAll('ram[addr[7:2]]', 'ram[' + address(ram) + ']')
  const data = Array.from({ length: ram }, (_, i) => (i ? 0 : input).toString(16).padStart(8, '0')).join('\n')
  return joinFiles([...files, { name: 'data.hex', off: false, text: data }])
}

/** Runs the compiled circuit. Counters track committed instructions, not the next one. */
export class CpuRun {
  private sim: CircuitSimulator
  private lines: number[]
  private state
  private writes: CpuReading['writes'] = []
  private changed: number[] = []
  private loads = 0
  private stores = 0
  private taken = 0
  private waits = 0
  constructor(private net: Netlist, program: string) {
    this.sim = new CircuitSimulator(net)
    this.state = this.sim.state()
    this.lines = assemble(program).lines
  }
  private value(name: string) { return Number(readSignal(this.net, this.state, name) ?? 0n) }
  private bank(name: string) { return this.state.memories[this.net.signals[name].node] }
  get pc() { return this.value('pc') }
  get line() { return this.lines[this.pc / 4] ?? 0 }
  get cycle() { return this.state.cycle }
  get lastWriteCycle() { return this.writes.at(-1)?.cycle ?? 0 }
  get stop(): CpuReading['stop'] {
    const pc = this.pc
    if (pc % 4 || pc / 4 >= this.bank('u_program.rom').length) return 'address'
    const word = this.value('instr')
    if (this.value('halted')) return [0x73, 0x100073].includes(word) ? 'halt' : 'unknown'
    if (disassemble(word, pc).kind === 'unknown') return 'unknown'
    if (this.value('is_load') || this.value('is_store')) {
      const addr = this.value('result'), size = 1 << (this.value('funct3') & 3)
      const output = addr === 1024 && this.value('is_store')
      const timer = this.value('is_load') && this.net.signals.from_timer && this.value('from_timer')
      if (!output && !timer && (addr % size || addr + size > this.bank('u_data.ram').length * 4)) return 'address'
    }
    if (this.cycle >= 100000) return 'limit'
  }
  step() {
    if (this.stop) return false
    if (this.value('stall')) {
      this.waits++
      this.state = this.sim.step()
      this.changed = []
      return false
    }
    const old = this.bank('u_regs.regs')
    const out = this.value('is_store') && this.value('to_output')
    this.stores += this.value('is_store')
    this.loads += this.value('is_load')
    if (this.value('is_branch') && this.value('taken')) this.taken++
    this.state = this.sim.step()
    this.changed = this.bank('u_regs.regs').flatMap((v, i) => v !== old[i] ? [i] : [])
    if (out) {
      this.writes.push({ cycle: this.cycle, value: this.value('out') })
      if (this.writes.length > 64) this.writes.shift()
    }
    return true
  }
  reading(): CpuReading {
    const pc = this.pc
    const d = disassemble(this.value('instr'), pc)
    const address = this.value('result'), data = this.value('rs2_value'), rd = registerName(d.rd)
    const next = this.value('taken') ? d.imm : pc + 4
    const dest = address === 1024 ? 'OUT' : address === 1028 ? 'TIMER' : 'RAM[' + address + ']'
    const result = d.kind === 'load' ? this.value('load_value') : d.kind === 'jump' ? pc + 4 : address
    const remaining = this.value('remaining')
    // Trace the selected data paths before the next edge. The decoder also
    // drives unused ALU inputs on branches and while halted.
    const path:CpuPath={op:d.op,reads:[]}
    if(!this.stop){
      const rs1=!!this.value('is_jalr')||['register','immediate','load','store','branch'].includes(d.kind)
      if(rs1)path.reads.push(registerName(d.rs1))
      if(['register','store','branch'].includes(d.kind))path.reads.push(registerName(d.rs2))
      if(this.value('is_branch')){
        path.branch=!!this.value('taken')
        path.target=next>>>0
      }else if(this.value('is_jump')){
        path.target=this.value('is_jalr')?address-address%2:d.imm>>>0
      }
      if(this.value('is_jalr')||(!['jump','branch','system'].includes(d.kind)))path.alu=address
      const store=!!this.value('is_store')
      if(store||this.value('is_load')){
        path.memory={name:address===1024?'OUT':address===1028?'TIMER':'RAM',address,store,value:store?data:result}
      }
      if(!remaining&&this.value('reg_write')&&d.rd)path.write={name:rd,value:result>>>0}
    }
    const explanation = remaining ? {
      ru: `Ожидание ${dest} · ещё ${remaining} т. до готовности. Адрес команды пока не меняется.`,
      en: `Waiting for ${dest} · ${remaining} stall cycles left. The instruction address stays fixed.`,
    } : this.stop === 'halt' ? { ru: 'Программа остановилась. Проверьте выход и память.', en: 'Program halted. Inspect output and memory.' }
      : d.op === 'add' || d.op === 'sub' || d.op === 'addi' ? (() => {
        const rhs = d.op === 'addi' ? d.imm : data
        const equation = this.value('rs1_value') + (d.op === 'sub' || rhs < 0 ? ' − ' : ' + ') + Math.abs(rhs) + ' = ' + result + ' → ' + rd
        return d.rd ? { ru: equation, en: equation } : { ru: 'x0 всегда равен нулю.', en: 'x0 always reads zero.' }
      })()
      : d.kind === 'store' ? { ru: 'Записать ' + data + ' в ' + dest, en: 'Write ' + data + ' to ' + dest }
      : d.kind === 'branch' ? { ru: 'После сравнения перейти на адрес ' + next, en: 'After comparison, continue at address ' + next }
      : d.kind === 'load' ? { ru: 'Прочитать ' + result + ' из ' + dest + ' в ' + rd, en: 'Read ' + result + ' from ' + dest + ' into ' + rd }
      : d.kind === 'jump' ? { ru: 'Перейти на адрес ' + (d.op === 'jal' ? d.imm : address - address % 2), en: 'Jump to address ' + (d.op === 'jal' ? d.imm : address - address % 2) }
      : d.rd && this.value('reg_write') ? { ru: 'Записать ' + result + ' в ' + rd, en: 'Write ' + result + ' to ' + rd }
      : { ru: 'Регистры не изменятся.', en: 'Registers stay unchanged.' }
    return { path,cycle: this.cycle, pc, line: this.lines[pc / 4] ?? 0, explanation, leds: this.value('leds'),
      waitCycles: this.waits, instructions: this.cycle - this.waits, remaining,
      command: d.text, output: this.value('out'),
      registers: this.bank('u_regs.regs').map(Number), ram: this.bank('u_data.ram').map(Number),
      writes: [...this.writes], changed: this.changed, loads: this.loads, stores: this.stores,
      taken: this.taken, stop: this.stop }
  }
}
