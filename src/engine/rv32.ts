import type { LocalizedText } from '../types/netlist'

/** RV32I assembler and disassembler. Enough for lessons: every RV32I instruction, common pseudo-instructions, labels, .word and .org. */
const abi = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6']
const R: Record<string, [funct3: number, funct7: number]> = { add: [0, 0], sub: [0, 0x20], sll: [1, 0], slt: [2, 0], sltu: [3, 0], xor: [4, 0], srl: [5, 0], sra: [5, 0x20], or: [6, 0], and: [7, 0] }
const I: Record<string, number> = { addi: 0, slti: 2, sltiu: 3, xori: 4, ori: 6, andi: 7 }
const SHIFT: Record<string, [number, number]> = { slli: [1, 0], srli: [5, 0], srai: [5, 0x20] }
const LOAD: Record<string, number> = { lb: 0, lh: 1, lw: 2, lbu: 4, lhu: 5 }
const STORE: Record<string, number> = { sb: 0, sh: 1, sw: 2 }
const BRANCH: Record<string, number> = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 }

export interface AssemblyProblem { line: number; message: LocalizedText }
export interface Assembly { words: number[]; /** 1-based source line of each word. */ lines: number[]; problems: AssemblyProblem[] }
class Mistake extends Error { constructor(readonly text: LocalizedText) { super(text.en) } }
const wrong = (ru: string, en: string): never => { throw new Mistake({ ru, en }) }

export function assemble(source: string): Assembly {
  const problems: AssemblyProblem[] = [], labels = new Map<string, number>(), queue: { line: number; address: number; op: string; args: string[] }[] = []
  let address = 0
  source.split(/\r\n?|\n/).forEach((raw, i) => {
    const line = i + 1
    let text = raw.replace(/(#|\/\/).*$/, '').trim()
    for (let m = /^([A-Za-z_.][\w.]*)\s*:/.exec(text); m; m = /^([A-Za-z_.][\w.]*)\s*:/.exec(text)) {
      if (labels.has(m[1])) problems.push({ line, message: { ru: `Метка ${m[1]} уже есть.`, en: `Label ${m[1]} already exists.` } })
      labels.set(m[1], address)
      text = text.slice(m[0].length).trim()
    }
    if (!text) return
    const [, op, rest = ''] = /^(\S+)\s*(.*)$/.exec(text)!, args = rest.split(',').map(a => a.trim()).filter(Boolean), name = op.toLowerCase()
    if (['.text', '.globl', '.global', '.align', '.section'].includes(name)) return
    if (name === '.org') {
      const location = Number(args[0])
      if (!Number.isInteger(location) || location < 0 || location >= 4096 * 4 || location % 4 !== 0)
        problems.push({ line, message: { ru: 'Для .org нужен адрес от 0 до 16380 с шагом 4.', en: 'Use a word-aligned .org address from 0 to 16380.' } })
      else address = location
      return
    }
    queue.push({ line, address, op: name, args })
    const value = name === 'li' ? Number(args[1]) | 0 : 0
    address += name === '.word' ? 4 * args.length : name === 'li' && !(value >= -2048 && value < 2048) ? 8 : name === 'la' ? 8 : 4
  })

  const words: number[] = [], lines: number[] = []
  const register = (text: string | undefined): number => {
    const name = text?.toLowerCase() ?? '', number = /^x(\d{1,2})$/.exec(name), index = number ? Number(number[1]) : name === 'fp' ? 8 : abi.indexOf(name)
    return index >= 0 && index < 32 ? index : wrong(`«${text ?? ''}» — не регистр. Бывают x0–x31 или имена вроде a0, t1.`, `"${text ?? ''}" is not a register. Use x0 to x31 or names such as a0, t1.`)
  }
  const number = (text: string | undefined): number => {
    if (text !== undefined && labels.has(text)) return labels.get(text)!
    const value = text ? Number(text) : NaN
    return Number.isInteger(value) ? value : wrong(`Не понимаю число или метку «${text ?? ''}».`, `Unknown number or label "${text ?? ''}".`)
  }
  const fits = (value: number, bits: number) => value >= -(2 ** (bits - 1)) && value < 2 ** (bits - 1) ? value : wrong(`Число ${value} не помещается в ${bits} бит.`, `${value} does not fit in ${bits} bits.`)
  const typeI = (opcode: number, rd: number, f3: number, rs1: number, imm: number) => (fits(imm, 12) & 0xfff) << 20 | rs1 << 15 | f3 << 12 | rd << 7 | opcode
  const typeU = (opcode: number, rd: number, upper: number) => (upper & 0xfffff) << 12 | rd << 7 | opcode
  const branch = (f3: number, a: number, b: number, to: number, from: number) => { const d = fits(to - from, 13); return (d >> 12 & 1) << 31 | (d >> 5 & 0x3f) << 25 | b << 20 | a << 15 | f3 << 12 | (d >> 1 & 0xf) << 8 | (d >> 11 & 1) << 7 | 0x63 }
  const jump = (rd: number, to: number, from: number) => { const d = fits(to - from, 21); return (d >> 20 & 1) << 31 | (d >> 1 & 0x3ff) << 21 | (d >> 11 & 1) << 20 | (d >> 12 & 0xff) << 12 | rd << 7 | 0x6f }
  const memory = (text: string | undefined): [number, number] => { const m = /^(.*)\(\s*(\w+)\s*\)$/.exec(text ?? ''); return m ? [m[1].trim() ? number(m[1].trim()) : 0, register(m[2])] : wrong('Адрес пишут так: 4(x2).', 'Write an address like 4(x2).') }

  for (const { line, address: at, op, args } of queue) {
    const emit = (...list: number[]) => list.forEach((word, i) => { words[at / 4 + i] = word >>> 0; lines[at / 4 + i] = line })
    const [a, b, c] = args
    try {
      if (op === '.word') {
        if (!args.length || args.length > 4096) wrong('Укажите от 1 до 4096 слов.', 'Specify 1 to 4096 words.')
        emit(...args.map(number))
      }
      else if (op in R) emit(R[op][1] << 25 | register(c) << 20 | register(b) << 15 | R[op][0] << 12 | register(a) << 7 | 0x33)
      else if (op in I) emit(typeI(0x13, register(a), I[op], register(b), number(c)))
      else if (op in SHIFT) { const by = number(c); if (by < 0 || by > 31) wrong('Сдвиг бывает от 0 до 31.', 'A shift is between 0 and 31.'); emit(SHIFT[op][1] << 25 | by << 20 | register(b) << 15 | SHIFT[op][0] << 12 | register(a) << 7 | 0x13) }
      else if (op in LOAD) { const [offset, base] = memory(b); emit(typeI(0x03, register(a), LOAD[op], base, offset)) }
      else if (op in STORE) { const [offset, base] = memory(b), imm = fits(offset, 12); emit((imm >> 5 & 0x7f) << 25 | register(a) << 20 | base << 15 | STORE[op] << 12 | (imm & 0x1f) << 7 | 0x23) }
      else if (op in BRANCH) emit(branch(BRANCH[op], register(a), register(b), number(c), at))
      else if (op === 'beqz' || op === 'bnez') emit(branch(op === 'beqz' ? 0 : 1, register(a), 0, number(b), at))
      else if (op === 'bgt' || op === 'ble') emit(branch(op === 'bgt' ? 4 : 5, register(b), register(a), number(c), at))
      else if (op === 'lui' || op === 'auipc') emit(typeU(op === 'lui' ? 0x37 : 0x17, register(a), number(b)))
      else if (op === 'jal') emit(args.length === 1 ? jump(1, number(a), at) : jump(register(a), number(b), at))
      else if (op === 'j') emit(jump(0, number(a), at))
      else if (op === 'call') emit(jump(1, number(a), at))
      else if (op === 'jalr') { if (args.length === 1) emit(typeI(0x67, 1, 0, register(a), 0)); else if (c !== undefined) emit(typeI(0x67, register(a), 0, register(b), number(c))); else { const [offset, base] = memory(b); emit(typeI(0x67, register(a), 0, base, offset)) } }
      else if (op === 'jr') emit(typeI(0x67, 0, 0, register(a), 0))
      else if (op === 'ret') emit(typeI(0x67, 0, 0, 1, 0))
      else if (op === 'nop') emit(0x13)
      else if (op === 'mv') emit(typeI(0x13, register(a), 0, register(b), 0))
      else if (op === 'not') emit(typeI(0x13, register(a), 4, register(b), -1))
      else if (op === 'neg') emit(0x20 << 25 | register(b) << 20 | register(a) << 7 | 0x33)
      else if (op === 'li' || op === 'la') {
        const value = number(b) | 0
        if (op === 'li' && value >= -2048 && value < 2048) emit(typeI(0x13, register(a), 0, 0, value))
        else { const low = value << 20 >> 20; emit(typeU(0x37, register(a), (value - low) >>> 12), typeI(0x13, register(a), 0, register(a), low)) }
      }
      else if (op === 'ecall') emit(0x73)
      else if (op === 'ebreak') emit(0x100073)
      else if (op === 'fence') emit(0x0f)
      else wrong(`Неизвестная команда «${op}».`, `Unknown instruction "${op}".`)
    } catch (error) {
      if (!(error instanceof Mistake)) throw error
      problems.push({ line, message: error.text })
      emit(0x13)
    }
  }
  return { words: Array.from(words, w => w ?? 0), lines: Array.from(lines, l => l ?? 0), problems }
}

const find = (table: Record<string, number>, value: number) => Object.keys(table).find(k => table[k] === value)
/** Register name as programmers write it: x10 -> a0. */
export const registerName = (index: number) => abi[index]

export interface Decoded { text: string; op: string; rd: number; rs1: number; rs2: number; imm: number; kind: 'register' | 'immediate' | 'load' | 'store' | 'branch' | 'jump' | 'upper' | 'system' | 'unknown' }
export function disassemble(word: number, pc = 0): Decoded {
  const opcode = word & 0x7f, rd = word >>> 7 & 31, f3 = word >>> 12 & 7, rs1 = word >>> 15 & 31, rs2 = word >>> 20 & 31, f7 = word >>> 25, immI = word >> 20
  const make = (op: string, kind: Decoded['kind'], rest: string, imm = 0): Decoded => ({ text: rest ? `${op} ${rest}` : op, op, kind, rd, rs1, rs2, imm }), r = registerName
  switch (opcode) {
    case 0x33: { const op = Object.keys(R).find(k => R[k][0] === f3 && R[k][1] === f7); if (op) return make(op, 'register', `${r(rd)}, ${r(rs1)}, ${r(rs2)}`); break }
    case 0x13: {
      if (word === 0x13) return make('nop', 'system', '')
      const shift = Object.keys(SHIFT).find(k => SHIFT[k][0] === f3 && SHIFT[k][1] === f7), op = f3 === 1 || f3 === 5 ? shift : find(I, f3), imm = f3 === 1 || f3 === 5 ? rs2 : immI
      if (op) return make(op, 'immediate', `${r(rd)}, ${r(rs1)}, ${imm}`, imm)
      break
    }
    case 0x03: { const op = find(LOAD, f3); if (op) return make(op, 'load', `${r(rd)}, ${immI}(${r(rs1)})`, immI); break }
    case 0x23: { const op = find(STORE, f3), imm = (word >> 25) << 5 | rd; if (op) return make(op, 'store', `${r(rs2)}, ${imm}(${r(rs1)})`, imm); break }
    case 0x63: { const op = find(BRANCH, f3), d = (word >> 31) << 12 | (word >>> 7 & 1) << 11 | (word >>> 25 & 0x3f) << 5 | (word >>> 8 & 0xf) << 1; if (op) return make(op, 'branch', `${r(rs1)}, ${r(rs2)}, ${pc + d}`, pc + d); break }
    case 0x6f: { const d = (word >> 31) << 20 | (word >>> 12 & 0xff) << 12 | (word >>> 20 & 1) << 11 | (word >>> 21 & 0x3ff) << 1; return make('jal', 'jump', `${r(rd)}, ${pc + d}`, pc + d) }
    case 0x67: if (f3 === 0) return make('jalr', 'jump', `${r(rd)}, ${immI}(${r(rs1)})`, immI); break
    case 0x37: case 0x17: return make(opcode === 0x37 ? 'lui' : 'auipc', 'upper', `${r(rd)}, 0x${(word >>> 12).toString(16)}`, word & ~0xfff)
    case 0x0f: if(f3===0)return make('fence', 'system', ''); break
    case 0x73: if (word === 0x73 || word === 0x100073) return make(word === 0x73 ? 'ecall' : 'ebreak', 'system', '')
  }
  return make('?', 'unknown', `0x${(word >>> 0).toString(16).padStart(8, '0')}`)
}
