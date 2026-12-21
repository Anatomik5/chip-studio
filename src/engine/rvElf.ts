import type {RvImage} from '../types/netlist'
import {disassemble} from './rv32'

export const maxElfBytes=1024*1024

// The lab's Harvard core fetches at PC=0 and has separate, N-initialized RAM.
// Preserve every instruction bit. Disassembly is only a comment in program.s.
export function importRvElf(bytes:ArrayBuffer):RvImage{
  const fail=(ru:string,en:string)=>({error:{ru,en}})
  const v=new DataView(bytes)
  const u16=(at:number)=>v.getUint16(at,true)
  const u32=(at:number)=>v.getUint32(at,true)
  if(v.byteLength<52||v.byteLength>maxElfBytes||u32(0)!==0x464c457f||
    v.getUint8(4)!==1||v.getUint8(5)!==1||v.getUint8(6)!==1||
    u16(16)!==2||u16(18)!==243||u32(20)!==1||u16(40)!==52)
    return fail('Нужен исполняемый ELF32 RISC-V, little-endian, до 1 МиБ.','Choose a little-endian RISC-V ELF32 executable up to 1 MiB.')
  if(u32(24)!==0||u32(36)!==0)
    return fail('Нужны адрес входа 0 и параметры -march=rv32i -mabi=ilp32.','Use entry 0 and -march=rv32i -mabi=ilp32.')
  const start=u32(28),count=u16(44)
  if(start<52||u16(42)!==32||count>128||start+32*count>v.byteLength)
    return fail('Повреждена таблица сегментов ELF.','Invalid ELF program header table.')
  const lines:string[]=[]
  for(let i=0;i<count;i++){
    const p=start+32*i,type=u32(p)
    if(type===2||type===3||type===7)
      return fail('Загрузчик ОС, динамические библиотеки и TLS недоступны.','OS loaders, dynamic linking and TLS are unsupported.')
    if(type!==1)continue
    const offset=u32(p+4),size=u32(p+16)
    if(lines.length||u32(p+8)!==0||u32(p+12)!==0||u32(p+20)!==size||u32(p+24)!==5)
      return fail('Допустим один сегмент кода с адреса 0. Используйте rv32.ld.','Use rv32.ld for one read/execute segment at address 0.')
    if(!size||size%4||size>1024||offset<52||offset+size>v.byteLength)
      return fail('Проверьте размер кода и целостность ELF. ROM вмещает 256 команд.','Check ELF length and code size. ROM holds up to 256 instructions.')
    for(let pc=0;pc<size;pc+=4){
      const word=u32(offset+pc),decoded=disassemble(word,pc)
      const address='0x'+pc.toString(16).padStart(3,'0')
      if(decoded.kind==='unknown')return fail('Команда вне RV32I по адресу '+address+'.','Unsupported RV32I instruction at '+address+'.')
      lines.push('.word 0x'+word.toString(16).padStart(8,'0')+' # '+address+' '+decoded.text)
    }
  }
  if(!lines.length)return fail('Нет кода для загрузки.','No executable code found.')
  return {program:lines.join('\n'),words:lines.length}
}
