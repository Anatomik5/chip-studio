import type {InstructionDraft,LocalizedText,RiscDesign} from '../types/netlist'
import {buildRisc,compareRisc,seed,validShape,operators,executionModes} from './riscDesign'

export const starter:InstructionDraft={
  width:16,registers:4,execution:'single',mnemonic:'MAC',opcode:'42',operator:'*',combine:'+',expected:'14',
}

export function readDraft(value:unknown):InstructionDraft {
  const d=value as InstructionDraft
  if(!d || ![16,32].includes(d.width)||![4,8,16].includes(d.registers)||!executionModes.includes(d.execution)||
    !operators.includes(d.operator)||(d.combine!==''&&!operators.includes(d.combine))||
    typeof d.mnemonic!=='string'||d.mnemonic.length>16||typeof d.opcode!=='string'||d.opcode.length>3||
    typeof d.expected!=='string'||d.expected.length>10||
    (d.program!==undefined&&(typeof d.program!=='string'||d.program.length>32768)))return starter
  return d
}

export function previewProgram(d:InstructionDraft){
  return ['LI r1, 3','LI r2, 4','LI r3, 2',d.mnemonic+' r3, r1, r2','OUT r3','HALT'].join('\n')
}

const fixed=seed.rules.filter(r=>r.name!=='MIX')
export function ruleError(d:InstructionDraft):LocalizedText|undefined{
  if(!/^[A-Z][A-Z0-9_]{0,15}$/.test(d.mnemonic)||fixed.some(r=>r.name===d.mnemonic))
    return {ru:'Начните имя с латинской буквы. Выберите имя, которого ещё нет в наборе.',en:'Start with a Latin letter and use a name outside the existing instruction set.'}
  if(!/^\d+$/.test(d.opcode)||+d.opcode<1||+d.opcode>255||fixed.some(r=>r.opcode===+d.opcode))
    return {ru:'Нужен свободный код от 1 до 255. Например, 42.',en:'Choose an unused opcode from 1 to 255, for example 42.'}
}

export function checkInstruction(d:InstructionDraft){
  const error=ruleError(d)
  if(error)return {error}
  if(!/^\d+$/.test(d.expected)||Number(d.expected)>=2**d.width)
    return {error:{ru:'Введите ожидаемый OUT от 0 до '+(2**d.width-1)+'.',en:'Enter expected OUT from 0 to '+(2**d.width-1)+'.'}}
  const design:RiscDesign={
    name:'Core-'+d.mnemonic,width:d.width,registers:d.registers,execution:d.execution,
    rules:[...fixed,{name:d.mnemonic,opcode:+d.opcode,action:'alu',operator:d.operator,combine:d.combine||undefined}],
    program:d.program??previewProgram(d),expectedOut:Number(d.expected),
  }
  if(!validShape(design))return {error:{ru:'Проверьте параметры ядра.',en:'Check the core configuration.'}}
  const built=buildRisc(design)
  if(built.error)return {error:built.error,line:built.line}
  const end=built.frames.at(-1)!
  if(end.fault||!end.halted)return {error:end.fault?
    {ru:'Ядро вышло за пределы программы. Проверьте HALT.',en:'The core ran outside the program. Check HALT.'}:
    {ru:'За 256 тактов ядро не остановилось. Проверьте переходы.',en:'No halt within 256 cycles. Check branches.'}}
  const hit=built.frames.find(f=>f.valid&&f.row?.hex.startsWith(Number(d.opcode).toString(16).padStart(2,'0')))
  if(!hit)return {error:{ru:'Выполнение не дошло до '+d.mnemonic+'.',en:'Execution never reached '+d.mnemonic+'.'}}
  if(!built.frames.some(f=>f.cycle>hit.cycle && f.valid && f.row?.text.split(/[\s,]/)[0].toUpperCase()==='OUT'))
    return {error:{ru:'Выполните OUT после своей команды и до остановки.',en:'Execute OUT after your instruction and before stopping.'}}
  const comparison=compareRisc(design)
  return {design,comparison,hit,end,pass:comparison.match===true&&end.out===design.expectedOut}
}
