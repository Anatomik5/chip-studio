import { joinFiles } from '../engine/files'
import type { LocalizedText } from '../types/netlist'
import stopwatchTop from '../../examples/stopwatch/stopwatch.v?raw'
import stopwatchDigit from '../../examples/stopwatch/digit.v?raw'
import stopwatchDisplay from '../../examples/stopwatch/seven_segment.v?raw'
import stopwatchHeader from '../../examples/stopwatch/segments.vh?raw'
import stopwatchTests from '../../examples/stopwatch/stopwatch.test?raw'
import aluSource from '../../examples/simple_alu.v?raw'
import aluTests from '../../examples/simple_alu.test?raw'
import counterSource from '../../examples/counter.v?raw'
import counterTests from '../../examples/counter.test?raw'
import trafficSource from '../../examples/traffic_light.v?raw'
import trafficTests from '../../examples/traffic_light.test?raw'
import cpuSource from '../../examples/tiny_cpu.v?raw'
import cpuTests from '../../examples/tiny_cpu.test?raw'
import miniSource from '../../examples/mini_cpu.v?raw'
import miniTests from '../../examples/mini_cpu.test?raw'
import brokenMuxSource from '../../examples/challenges/broken_mux.v?raw'
import brokenMuxTests from '../../examples/challenges/broken_mux.test?raw'
import brokenAdderSource from '../../examples/challenges/broken_adder.v?raw'
import brokenAdderTests from '../../examples/challenges/broken_adder.test?raw'
import brokenCpuSource from '../../examples/challenges/broken_cpu.v?raw'
import brokenCpuTests from '../../examples/challenges/broken_cpu.test?raw'
import riscvTop from '../../examples/riscv/riscv.v?raw'
import riscvDecoder from '../../examples/riscv/decoder.v?raw'
import riscvAlu from '../../examples/riscv/alu.v?raw'
import riscvMemory from '../../examples/riscv/memory.v?raw'
import riscvProgram from '../../examples/riscv/program.s?raw'
import riscvTests from '../../examples/riscv/riscv.test?raw'

export interface Project { id: string; title: LocalizedText; summary: LocalizedText; source: string; tests: string; challenge?: boolean }

const stopwatch = joinFiles([['stopwatch.v', stopwatchTop], ['digit.v', stopwatchDigit], ['seven_segment.v', stopwatchDisplay], ['segments.vh', stopwatchHeader]].map(([name, text]) => ({ name, text, off: false })))
const riscv = joinFiles([['program.s', riscvProgram], ['riscv.v', riscvTop], ['decoder.v', riscvDecoder], ['alu.v', riscvAlu], ['memory.v', riscvMemory]].map(([name, text]) => ({ name, text, off: false })))

export const projects: Project[] = [
  { id: 'counter', title: { ru: 'Счётчик', en: 'Counter' }, summary: { ru: 'Один регистр и сумматор. Здесь проще всего понять, что такое такт.', en: 'One register and an adder. The easiest place to see what a clock cycle is.' }, source: counterSource, tests: counterTests },
  { id: 'alu', title: { ru: 'АЛУ на 4 бита', en: '4-bit ALU' }, summary: { ru: 'Складывает или делает XOR. Чистая логика без памяти и такта.', en: 'Adds or XORs. Pure logic: no memory, no clock.' }, source: aluSource, tests: aluTests },
  { id: 'traffic', title: { ru: 'Светофор', en: 'Traffic light' }, summary: { ru: 'Конечный автомат с таймером: состояние решает, что будет дальше.', en: 'A state machine with a timer: the state decides what happens next.' }, source: trafficSource, tests: trafficTests },
  { id: 'stopwatch', title: { ru: 'Секундомер', en: 'Stopwatch' }, summary: { ru: 'Проект из четырёх файлов: цифра, индикатор, константы и общая схема.', en: 'A project of four files: a digit, a display, constants and the whole circuit.' }, source: stopwatch, tests: stopwatchTests },
  { id: 'cpu', title: { ru: 'Процессор Tiny8', en: 'Tiny8 processor' }, summary: { ru: 'Настоящий 8-битный процессор из пяти блоков. Выполняет программу 5+4+3+2+1.', en: 'A working 8-bit processor made of five blocks. It runs the program 5+4+3+2+1.' }, source: cpuSource, tests: cpuTests },
  { id: 'riscv', title: { ru: 'Процессор RISC-V', en: 'RISC-V processor' }, summary: { ru: 'Настоящий 32-битный набор команд RV32I. Программу пишете вы, на ассемблере.', en: 'The real 32-bit RV32I instruction set. You write the program in assembly.' }, source: riscv, tests: riscvTests },
  { id: 'mini', title: { ru: 'Ядро с аккумулятором', en: 'Accumulator core' }, summary: { ru: 'Инструкции подаёте вы сами через вход instruction_in.', en: 'You feed the instructions yourself through instruction_in.' }, source: miniSource, tests: miniTests },
  { id: 'fix-mux', challenge: true, title: { ru: 'Селектор не собирается', en: 'The selector does not build' }, summary: { ru: 'Две ошибки: одна в записи, другая в логике.', en: 'Two mistakes: one in the syntax, one in the logic.' }, source: brokenMuxSource, tests: brokenMuxTests },
  { id: 'fix-adder', challenge: true, title: { ru: 'Короткое замыкание', en: 'Short circuit' }, summary: { ru: 'У выхода два источника, а ещё теряется перенос.', en: 'The output has two sources, and the carry gets lost.' }, source: brokenAdderSource, tests: brokenAdderTests },
  { id: 'fix-cpu', challenge: true, title: { ru: 'Процессор не останавливается', en: 'The processor never halts' }, summary: { ru: 'Код собирается без ошибок, но программа зациклилась. Найдите неверный блок.', en: 'The code builds cleanly, but the program loops forever. Find the wrong block.' }, source: brokenCpuSource, tests: brokenCpuTests },
]
