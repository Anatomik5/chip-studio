import { disassemble, registerName } from '../engine/rv32'
import { readSignal } from '../engine/simulator'
import { isTiny8, tinyFrame } from '../engine/tiny8'
import type { ClockCycleState, Netlist } from '../types/netlist'
import { useLang } from './lang'

type Translate = (ru: string, en: string) => string
export { isProcessor, isHalted } from '../engine/cpuDebug'

function tiny(net: Netlist, state: ClockCycleState, t: Translate) {
  const { registers: r, rd, rs, op, result, reset, halted, jump, imm, command, out } = tinyFrame(net, state)
  const math: Record<string, [string, string, string]> = { ADD: ['Сложить', 'Add', '+'], SUB: ['Вычесть', 'Subtract', '−'], AND: ['Логическое И:', 'AND:', '&'], OR: ['Логическое ИЛИ:', 'OR:', '|'], XOR: ['Исключающее ИЛИ:', 'XOR:', '^'] }
  const hint = reset ? t('Сброс включён. Выключите reset, чтобы начать с адреса 0.', 'Reset is on. Turn it off to start at address 0.')
    : halted ? t(`Программа остановилась. На выходе ${out}.`, `The program has stopped. The output is ${out}.`)
    : op === 'LDI' ? t(`Записать число ${imm} в регистр r${rd}`, `Load the number ${imm} into register r${rd}`)
    : op === 'MOV' ? t(`Скопировать r${rs} в r${rd}`, `Copy r${rs} into r${rd}`)
    : math[op] ? `${t(math[op][0], math[op][1])} ${r[rd]} ${math[op][2]} ${r[rs]} = ${result} → r${rd}`
    : op === 'JNZ' ? jump ? t(`r${rd} ещё не ноль: вернуться к команде ${imm}`, `r${rd} is not zero yet: jump back to ${imm}`) : t(`r${rd} равен нулю: идти дальше`, `r${rd} is zero: carry on`)
    : op === 'JMP' ? t(`Перейти к команде ${imm}`, `Jump to ${imm}`)
    : op === 'OUT' ? t(`Отправить r${rd} = ${r[rd]} на выход`, `Send r${rd} = ${r[rd]} to the output`) : t('Ничего не делать', 'Do nothing')
  return { command, hint }
}
function riscv(net: Netlist, state: ClockCycleState, t: Translate) {
  const raw = (name: string) => readSignal(net, state, name) ?? 0n, signed = (name: string) => Number(BigInt.asIntN(32, raw(name))), pc = Number(raw('pc')), d = disassemble(Number(raw('instr')) | 0, pc)
  const value = (i: number) => i ? signed(`u_regs.regs[${i}]`) : 0, rd = registerName(d.rd), a = value(d.rs1), b = value(d.rs2), known = (name: string) => net.signals[name] ? signed(name) : undefined, result = known('result')
  const signs: Record<string, string> = { add: '+', sub: '−', and: '&', or: '|', xor: '^', sll: '<<', srl: '>>', sra: '>>', slt: '<', sltu: '<' }, sign = signs[d.op.replace(/i(u?)$/, '$1')]
  const second = d.kind === 'immediate' ? d.imm : b, taken = known('taken'), address = a + d.imm
  const hint = raw('reset') ? t('Сброс включён. Выключите reset, чтобы начать с адреса 0.', 'Reset is on. Turn it off to start at address 0.')
    : raw('halted') ? t(`Программа остановилась. На выходе ${known('out') ?? '—'}.`, `The program has stopped. The output is ${known('out') ?? '—'}.`)
    : raw('stall') && raw('ram_access') ? t(`Ожидание RAM по адресу ${address}. Осталось тактов ожидания — ${raw('remaining')}.`, `Waiting for RAM at address ${address}. Stall cycles left — ${raw('remaining')}.`)
    : d.kind === 'immediate' && d.op === 'addi' && d.rs1 === 0 ? t(`Записать число ${d.imm} в ${rd}`, `Load the number ${d.imm} into ${rd}`)
    : d.kind === 'immediate' && d.op === 'addi' && d.imm === 0 ? t(`Скопировать ${registerName(d.rs1)} в ${rd}`, `Copy ${registerName(d.rs1)} into ${rd}`)
    : d.kind === 'register' || d.kind === 'immediate' ? `${a} ${sign ?? d.op} ${second}${result !== undefined ? ` = ${result}` : ''} → ${rd}`
    : d.kind === 'load' ? t(`Прочитать память по адресу ${address} в ${rd}`, `Read memory at address ${address} into ${rd}`)
    : d.kind === 'store' ? t(`Записать ${registerName(d.rs2)} = ${b} в память по адресу ${address}`, `Write ${registerName(d.rs2)} = ${b} to memory at address ${address}`)
    : d.kind === 'branch' ? `${registerName(d.rs1)} = ${a}, ${registerName(d.rs2)} = ${b}: ${taken ? t(`перейти к адресу ${d.imm}`, `jump to address ${d.imm}`) : t('условие не выполнено, идти дальше', 'condition is false, carry on')}`
    : d.kind === 'jump' ? t(`Перейти к адресу ${d.op === 'jal' ? d.imm : address}${d.rd ? `, а адрес возврата записать в ${rd}` : ''}`, `Jump to address ${d.op === 'jal' ? d.imm : address}${d.rd ? ` and keep the return address in ${rd}` : ''}`)
    : d.kind === 'upper' ? t(`Записать в ${rd} большое число ${result ?? ''}`, `Load the large number ${result ?? ''} into ${rd}`)
    : d.kind === 'system' ? t('Ничего не делать', 'Do nothing') : t('Неизвестная команда', 'Unknown instruction')
  return { command: raw('reset') ? 'RESET' : d.text, hint }
}

/** Says in words what the processor is about to do. Numbers come from the simulation, so a broken ALU shows its wrong result here. */
export default function CommandBar({ netlist, state }: { netlist: Netlist; state: ClockCycleState }) {
  const { t } = useLang(), { command, hint } = isTiny8(netlist) ? tiny(netlist, state, t) : riscv(netlist, state, t)
  return <div className="command-bar" aria-live="polite"><small>{t('Такт', 'Cycle')} {state.cycle}</small><b>{command}</b><span>{hint}</span></div>
}
