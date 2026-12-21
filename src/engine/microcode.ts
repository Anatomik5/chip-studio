import type {MicroStep,MicroInput,RiscRule} from '../types/netlist'
import {operators} from './aluRouting'

export const microInputs:MicroInput[]=['A','B','D','Z','T']

export function validMicrocode(steps:MicroStep[]) {
  return Array.isArray(steps) && steps.length>=2 && steps.length<=4 &&
    Array.from(steps).every((s,i)=>s && operators.includes(s.op) &&
      microInputs.includes(s.left) && microInputs.includes(s.right) &&
      (i>0 || (s.left!=='T' && s.right!=='T')) &&
      Number.isInteger(s.pulse) && s.pulse>=0 && s.pulse<=15)
}

export function splitFormula(rule:RiscRule):MicroStep[] {
  return [
    {left:'A',right:'B',op:rule.operator!,pulse:1},
    {left:'T',right:rule.combine?'D':'Z',op:rule.combine??'+',pulse:2},
  ]
}

export function microDecode(rule:RiscRule,width:number) {
  const sources={A:'a',B:rule.operandB==='imm'?'imm':'b',D:'old_dest',Z:'micro_zero',T:'temp'}
  const steps=rule.microcode!
  const lines=steps.map(({op,left,right,pulse},i)=>{
    const mask=op==='<<'||op==='>>'?(width===32?'[4:0]':'[3:0]'):''
    return "          2'd"+i+": begin result = "+sources[left]+' '+op+' '+sources[right]+mask+
      "; hold_pc = 1'b"+(i===steps.length-1?0:1)+"; micro_signals = 4'd"+pulse+"; end"
  })
  return "write_reg = 1; case (micro_pc)\n"+lines.join('\n')+"\n          default: begin halted = 1; fault = 1; end\n        endcase "
}
