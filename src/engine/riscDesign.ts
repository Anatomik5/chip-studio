import type { RiscActivity, Writeback } from '../types/netlist'
import type { RiscDesign, RiscRule, RiscAction, RiscOperator, LocalizedText } from '../types/netlist'
import { joinFiles } from './files'
import { compile } from './compile'
import { CircuitSimulator, readSignal } from './simulator'
import { microDecode,validMicrocode } from './microcode'

import { operators, signalName, stageWires, usedSignals, validStages } from './aluRouting'
export { operators }
export const defaultWriteback:Writeback={source:'alu',destination:'rd',when:'always'}
export const formats: Record<RiscAction, string> = {
  alu: 'rd, ra, rb', imm: 'rd, imm', load: 'rd, ra, offset', store: 'rb, ra, offset',
  bne: 'ra, rb, label', beq: 'ra, rb, label', out: 'ra', halt: '',
}
export function instructionFormat(rule: RiscRule) {
  return rule.action === 'alu' && rule.operandB === 'imm' ? 'rd, ra, imm' : formats[rule.action]
}

export const seed: RiscDesign = {
  name: 'Core-1', width: 32, registers: 8,
  rules: [
    { name: 'LI', opcode: 1, action: 'imm' },
    { name: 'ADD', opcode: 2, action: 'alu', operator: '+' },
    { name: 'SUB', opcode: 3, action: 'alu', operator: '-' },
    { name: 'MIX', opcode: 4, action: 'alu', operator: '*', combine: '+' },
    { name: 'LD', opcode: 5, action: 'load' },
    { name: 'ST', opcode: 6, action: 'store' },
    { name: 'BNE', opcode: 7, action: 'bne' },
    { name: 'OUT', opcode: 8, action: 'out' },
    { name: 'HALT', opcode: 255, action: 'halt' },
  ],
  program: `LI r1, 3
LI r2, 4
LI r3, 2
MIX r3, r1, r2
ST r3, r0, 0
LD r1, r0, 0
OUT r1
HALT`,
}

export function validShape(d: RiscDesign) {
  return !!d && typeof d.name === 'string' && d.name.length <= 40 && [16, 32].includes(d.width) &&
    (d.miniSource===undefined || (typeof d.miniSource==='string' && d.miniSource.length<=8192)) &&
    (d.expectedOut===undefined || (Number.isSafeInteger(d.expectedOut)&&d.expectedOut>=0&&d.expectedOut<2**d.width)) &&
    (d.execution === undefined || executionModes.some(mode => mode === d.execution)) &&
    [4, 8, 16].includes(d.registers) && typeof d.program === 'string' && d.program.length <= 32768 &&
    Array.isArray(d.rules) && d.rules.length > 0 && d.rules.length <= 32 && d.rules.every(r =>
      r && typeof r.name === 'string' && r.name.length <= 16 && Number.isInteger(r.opcode) &&
      typeof r.action === 'string' && Object.hasOwn(formats, r.action) &&
      (r.microcode===undefined || (r.action==='alu' && !r.stages && validMicrocode(r.microcode))) &&
      (r.writeback === undefined || (r.action==='alu' && !!r.writeback &&
        ['alu','a','b','ram'].includes(r.writeback.source) &&
        ['rd','ram'].includes(r.writeback.destination) &&
        ['always','zero','nonzero'].includes(r.writeback.when))) &&
      (r.stages === undefined || (r.action==='alu' && validStages(r.stages,d.width))) &&
      (r.operandB === undefined || (r.action === 'alu' && (r.operandB === 'rb' || r.operandB === 'imm'))) &&
      (r.operator === undefined ? r.action !== 'alu' : operators.includes(r.operator)) &&
      (r.combine === undefined || operators.includes(r.combine)))
}

function failure(ru: string, en: string, line?: number): never {
  throw new DesignError({ ru, en }, line)
}
class DesignError extends Error {
  constructor(readonly messagePair: LocalizedText, readonly line?: number) { super(messagePair.en) }
}

function assemble(d: RiscDesign) {
  if (!validShape(d)) failure('Проверьте параметры архитектуры и размер программы.', 'Check the architecture settings and program size.')
  const names = new Map<string, RiscRule>(), codes = new Set<number>()
  for (const r of d.rules) {
    const name = r.name.toUpperCase()
    if (!/^[A-Z][A-Z0-9_]{0,15}$/.test(name) || names.has(name))
      failure('Нужны уникальные имена команд латиницей.', 'Use unique instruction names starting with a Latin letter.')
    if (r.opcode < 1 || r.opcode > 255 || codes.has(r.opcode))
      failure('У каждой команды должен быть свой код от 1 до 255.', 'Give each instruction a unique code from 1 to 255.')
    names.set(name, r)
    codes.add(r.opcode)
  }
  if (!d.rules.some(r => r.action === 'halt')) failure('Добавьте команду остановки.', 'Add a halt instruction.')
  const labels = new Map<string, number>(), rows: { text: string; line: number }[] = []
  d.program.split('\n').forEach((raw, i) => {
    let text = raw.split(/[;#]|\/\//)[0].trim()
    const label = /^([a-z_]\w*):/i.exec(text)
    if (label) {
      if (labels.has(label[1])) failure('Метка уже существует.', 'Duplicate label.', i + 1)
      labels.set(label[1], rows.length)
      text = text.slice(label[0].length).trim()
    }
    if (text) rows.push({ text, line: i + 1 })
  })
  if (!rows.length || rows.length > 64) failure('Нужно от 1 до 64 команд.', 'Enter 1 to 64 instructions.')
  return rows.map(({ text, line }) => {
    if (/^,|,\s*,|,$/.test(text)) failure('Пропущен операнд.', 'Missing operand.', line)
    const [mnemonic, ...args] = text.split(/[\s,]+/)
    const rule = names.get(mnemonic.toUpperCase())
    if (!rule) return failure('Нет команды ' + mnemonic, 'Unknown instruction ' + mnemonic, line)
    const format = instructionFormat(rule)
    const fields = format ? format.split(', ') : []
    if (args.length !== fields.length) failure('Формат команды — ' + rule.name + ' ' + format, 'Expected ' + rule.name + ' ' + format, line)
    let word = rule.opcode << 24
    fields.forEach((f, i) => {
      const arg = args[i]
      if (f.startsWith('r')) {
        const n = Number(arg.slice(1))
        if (!/^r\d+$/i.test(arg) || n >= d.registers || (n === 0 && f === 'rd'))
          failure('Проверьте регистр ' + arg + '. В r0 нельзя писать.', 'Check register ' + arg + '. r0 is read-only.', line)
        word |= n << (f === 'rd' ? 20 : f === 'ra' ? 16 : 12)
      } else {
        const value = f === 'label' ? labels.get(arg) : Number(arg)
        if (value === undefined || !Number.isInteger(value) || value < -2048 || value > 2047 || (f === 'label' && value >= rows.length))
          failure('Нужна метка команды или число от −2048 до 2047.', 'Use an instruction label or integer from −2048 to 2047.', line)
        word |= value & 4095
      }
    })
    return { text, line, hex: (word >>> 0).toString(16).padStart(8, '0') }
  })
}

function operation(left: string, op: RiscOperator, right: string, width: number) {
  const b = op === '<<' || op === '>>' ? right + (width === 32 ? '[4:0]' : '[3:0]') : right
  return '(' + left + ' ' + op + ' ' + b + ')'
}

export function decode(r: RiscRule, width: number, five=false) {
  const actions: Record<RiscAction, string> = {
    imm: 'write_reg = 1; result = imm;',
    load: five ? "write_reg = 1; mux_sel = 2'd3;" : 'write_reg = 1; result = ram[address];',
    store: "write_ram = 1; mux_sel = 2'd2;",
    alu: '', bne: 'jump = (a != b);', beq: 'jump = (a == b);',
    out: 'write_out = 1;', halt: 'halted = 1;',
  }
  if (r.microcode) {
    actions.alu=microDecode(r,width)
  } else if (r.stages) {
    actions.alu = 'write_reg = 1; result = '+signalName(r,'Y'+r.stages.length)+';'
  } else if (r.action === 'alu') {
    const expr = operation('a', r.operator!, r.operandB === 'imm' ? 'imm' : 'b', width)
    actions.alu = 'write_reg = 1; result = ' + (r.combine ? operation(expr, r.combine, 'old_dest', width) : expr) + ';'
  }
  if (r.writeback) {
    const {source,destination,when}=r.writeback
    actions.alu += " mux_sel = 2'd"+({alu:0,a:1,b:2,ram:3})[source]+"; condition = 2'd"+({always:0,zero:1,nonzero:2})[when]+";"
    if(destination==='ram') actions.alu+=' write_reg = 0; write_ram = 1;'
  }
  if (r.action==='alu' && r.operandB==='imm') actions.alu+=' use_imm = 1;'
  if (r.action==='alu') actions.alu+=' alu_mode = 1;'
  const body=five?actions[r.action].replaceAll('halted =','stop_ex =').replaceAll('fault =','bad_ex ='):actions[r.action]
  return "      8'd" + r.opcode + ': begin ' + body + ' end // ' + r.name + ' ' + instructionFormat(r)
}

export const executionModes = ['single', 'serial', 'pipeline'] as const

// PC always names the architectural instruction. On a taken branch the
// sequential fetch is discarded and the target is fetched on the next edge.
function frontEnd(mode: RiscDesign['execution'] = 'single') {
  if (mode === 'single') return `wire valid = 1'b1;
  wire [6:0] fetch_pc = pc;
  wire [31:0] instr = rom[pc[5:0]];`
  const overlap = mode === 'pipeline'
  return `reg valid = 1'b0;
  reg [31:0] instr = 32'd0;
  wire [6:0] fetch_pc = ${overlap ? "valid ? pc + 7'd1 : pc" : 'pc'};
  always @(posedge clk) begin
    if (reset) begin valid <= 0; instr <= 0; end
    else if (!halted && !hold_pc) begin
      if (${overlap ? 'valid && jump' : 'valid'}) valid <= 0;
      else begin
        instr <= rom[fetch_pc[5:0]];
        valid <= 1;
      end
    end
  end`
}

function generate(d: RiscDesign, hex: string) {
  const w = d.width, bus = '[' + (w - 1) + ':0]', hi = Math.log2(d.registers) - 1
  const rtl = `// 32-bit instruction: opcode[31:24], rd[23:20], ra[19:16], rb[15:12], immediate[11:0]
// Word addresses. RAM wraps at 64 words. Register zero is hardwired to zero.
module custom_core(input clk, input reset, output reg [6:0] pc,
                   output reg ${bus} out, output reg halted, output reg fault,
                   output reg [3:0] micro_signals);
  reg [31:0] rom [0:63];
  initial $readmemh("program.hex", rom);
  reg ${bus} regs [0:${d.registers - 1}];
  reg ${bus} ram [0:63];
  initial $readmemh("data.hex", ram);
  reg write_reg, write_ram, write_out, jump;
  reg [1:0] mux_sel, condition;
  reg use_imm, alu_mode;
  reg hold_pc;
  reg [1:0] micro_pc = 2'd0;
  reg ${bus} temp = ${w}'d0;
  wire ${bus} micro_zero = ${w}'d0;
  ${frontEnd(d.execution)}
  wire [7:0] opcode = instr[31:24];
  wire [${hi}:0] rd = instr[${20 + hi}:20];
  wire [${hi}:0] ra = instr[${16 + hi}:16];
  wire [${hi}:0] rb = instr[${12 + hi}:12];
  wire ${bus} a = (ra == 0) ? ${w}'d0 : regs[ra];
  wire ${bus} b = (rb == 0) ? ${w}'d0 : regs[rb];
  wire ${bus} old_dest = (rd == 0) ? ${w}'d0 : regs[rd];
  wire ${bus} imm = {{${w - 12}{instr[11]}}, instr[11:0]};
  wire [5:0] address = alu_mode ? a[5:0] : a[5:0] + instr[5:0];
${d.rules.some(r=>r.stages) ? '  wire '+bus+' alu_zero = '+w+"'d0;\n"+d.rules.map(r=>stageWires(r,w)).filter(Boolean).join('\n') : ''}
  reg ${bus} result;
  wire ${bus} memory_word = ram[address];
  wire ${bus} input_b = use_imm ? imm : b;
  wire ${bus} write_data = (mux_sel == 2'd1) ? a :
                         (mux_sel == 2'd2) ? input_b :
                         (mux_sel == 2'd3) ? memory_word : result;
  wire enabled = !hold_pc && ((condition == 2'd1) ? (result == 0) :
                 (condition == 2'd2) ? (result != 0) : 1'b1);
  always @(*) begin
    hold_pc = 0; micro_signals = 0;
    mux_sel = 0; condition = 0; use_imm = 0; alu_mode = 0;
    write_reg = 0; write_ram = 0; write_out = 0; jump = 0;
    halted = 0; fault = 0; result = ${w}'d0;
    if (valid) begin
    case (opcode)
${d.rules.map(r => decode(r, w)).join('\n')}
      default: begin halted = 1; fault = 1; end
    endcase
    if (pc[6]) begin halted = 1; fault = 1; end
    end
  end
  always @(posedge clk) begin
    if (reset) begin pc <= 0; out <= 0; micro_pc <= 0; temp <= 0; end
    else if (valid && !halted && hold_pc) begin
      temp <= result;
      micro_pc <= micro_pc + 2'd1;
    end
    else if (valid && !halted) begin
      micro_pc <= 0;
      if (jump) pc <= instr[6:0];
      else pc <= pc + 7'd1;
      if (enabled && write_reg && rd != 0) regs[rd] <= write_data;
      if (enabled && write_ram) ram[address] <= write_data;
      if (write_out) out <= a;
    end
  end
endmodule`
  return joinFiles([{ name: 'custom_core.v', text: rtl, off: false }, { name: 'program.hex', text: hex, off: false },
    {name:'data.hex',text:Array(64).fill('0').join('\n'),off:false}], 'custom_core')
}

export function buildRisc(d: RiscDesign) {
  try {
    const rows = assemble(d)
    const hex = rows.map(r => r.hex).concat(Array(64 - rows.length).fill('00000000')).join('\n')
    const source = generate(d, hex)
    const compiled = compile(source)
    if (!compiled.ok || !compiled.netlist) {
      const problem = compiled.diagnostics.find(p => p.severity === 'error')!
      failure(problem.message.ru, problem.message.en)
    }
    const net = compiled.netlist
    const sim = new CircuitSimulator(net)
    const frames = []
    let retired = 0, discarded = 0
    for (let n = 0; n <= 256; n++) {
      const state = n ? sim.step() : sim.state()
      const read = (key: string) => Number(readSignal(net, state, key))
      const pc = read('pc'), halted = !!read('halted')
      const valid = !!read('valid'), jump = valid && !halted && !!read('jump')
      const step=read('micro_pc'), hold=!!read('hold_pc')
      const fetch = !halted && (!valid || (d.execution==='pipeline' ? !hold : d.execution!=='serial' && step===0)) ? read('fetch_pc') : undefined
      const flush = d.execution === 'pipeline' && jump
      const regs = Array.from({ length: d.registers }, (_, i) => read('regs[' + i + ']'))
      const rule = valid && !read('fault') ? d.rules.findIndex(r => r.opcode === read('opcode')) : -1
      const immediate = d.rules[rule]?.operandB === 'imm'
      const enabled=valid && !halted && !!read('enabled')
      const activity: RiscActivity = { rule, paths: [], stages:[], ra: read('ra'), rb: read('rb'), a: read('a'), old: read('old_dest'),
        micro:{step,hold,temp:read('temp'),pulse:read('micro_signals'),save:valid&&!halted&&hold},
        enabled, alu:read('result'), selected:read('write_data'), memory:read('memory_word'),
        operandB: read(immediate ? 'imm' : 'b') }
      const { paths } = activity
      const store = enabled && !!read('write_ram')
      const rd = read('rd'), write = enabled && !!rd && !!read('write_reg')
      if (fetch !== undefined) paths.push('fetch', 'decode')
      if (valid && !halted) {
        if(!hold) paths.push('advance')
        paths.push('control')
        const op = d.rules[rule]
        if (op?.action === 'alu') {
          paths.push('operands')
          const u=op.microcode?.[step]
          const used=u?new Set([u.left,u.right]):op.stages && usedSignals(op.stages)
          if (immediate && (!used || used.has('B'))) paths.push('immediate')
          if (used ? used.has('D') : op.combine) paths.push('feedback')
          if (op.stages) activity.stages=op.stages.map((_,i)=>read(signalName(op,'Y'+(i+1))))
          const sel=read('mux_sel')
          if (!hold && (sel===3 || read('write_ram'))) paths.push('address')
          if (write) paths.push(sel===3?'load':sel===0?'result':'bypass')
          if (store && sel===0) paths.push('aluStore')
        }
        if (op?.action === 'beq' || op?.action === 'bne') paths.push('compare')
        if (op?.action === 'store' || op?.action === 'load') paths.push('address')
        if (store && (op?.action==='store' || read('mux_sel')===1 || read('mux_sel')===2)) paths.push('store')
        if (op?.action === 'load' && write) paths.push('load')
        if (read('write_out')) paths.push('output')
      }
      frames.push({ activity, pc, halted, fault: !!read('fault'), out: read('out'), regs, row: rows[pc], cycle: n,
        ram:state.memories[net.signals.ram?.node]?.map(Number),
        valid, fetch, flush, retired, discarded, jump, fetchRow: fetch === undefined ? undefined : rows[fetch],
        address: read('address'), store, data: store?activity.selected:read('b'), result: activity.selected, write, rd })
      if (halted) break
      if (valid && !hold) retired++
      if (flush) discarded++
    }
    const end = frames.at(-1)!
    const tests = end.halted && !end.fault ? (d.expectedOut===undefined?'test Replay':'test Expected OUT')+'\nreset=1\nclock\nreset=0\n' +
      (end.cycle ? 'clock ' + end.cycle + '\n' : '') + 'expect halted=1 fault=0 out=' + (d.expectedOut??end.out) + ' pc=' + end.pc + '\n' : ''
    const ram = sim.state().memories[net.signals.ram?.node]?.map(Number)
    return { rows, frames, source, tests, hex, ram }
  } catch (e) {
    if (e instanceof DesignError) return { error: e.messagePair, line: e.line }
    throw e
  }
}

/** Rewrite one source line, preserving its label, spacing and comment. */
export function withImmediate(d: RiscDesign, line: number, value: string): RiscDesign | undefined {
  if (!/^[+-]?\d+$/.test(value) || +value < -2048 || +value > 2047) return
  const lines = d.program.split('\n')
  const match = lines[line - 1]?.match(/^(\s*(?:[a-z_]\w*:\s*)?)(\w+)([\s,]+r\d+[\s,]+r\d+[\s,]+)([^\s,;#/]+)(\s*(?:(?:;|#|\/\/).*)?\r?)$/i)
  if (!match) return
  const [, prefix, mnemonic, inputs, , tail] = match
  const base = d.rules.find(r => r.name.toUpperCase() === mnemonic.toUpperCase())
  if (base?.action !== 'alu') return
  let rules = d.rules, name = base.name
  if (base.operandB !== 'imm') {
    if (rules.length >= 32) return
    let opcode = 1
    while (rules.some(r => r.opcode === opcode)) opcode++
    let suffix = 'I', n = 1
    do {
      name = base.name.slice(0, 16 - suffix.length) + suffix
      suffix = 'I' + n++
    } while (rules.some(r => r.name.toUpperCase() === name.toUpperCase()))
    rules = [...rules, { ...base, name, opcode, operandB: 'imm' }]
  }
  lines[line - 1] = prefix + name + inputs + value + tail
  return { ...d, rules, program: lines.join('\n') }
}

/** Compare only completed runs of the exact same program, including memory effects. */
export function compareRisc(design: RiscDesign) {
  const runs = executionModes.map(execution => {
    const built = buildRisc({ ...design, execution })
    const last = built.frames?.at(-1)
    const outcome = last?.halted && !last.fault
      ? JSON.stringify([built.hex, last.pc, last.retired, last.out, last.regs, built.ram]) : undefined
    return { execution, last, outcome }
  })
  return {
    match: runs.every(r => r.outcome !== undefined) ? runs.every(r => r.outcome === runs[0].outcome) : undefined,
    results: runs.map(({ execution, last }) => ({
      execution, cycles: last?.cycle, retired: last?.retired, discarded: last?.discarded, out: last?.out,
      status: !last || last.fault ? 'fault' : last.halted ? 'halt' : 'limit',
    })),
  }
}
