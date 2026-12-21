import { validateWire, type CircuitNode, type AluStage, type AluSource, type RiscRule, type RiscOperator } from '../types/netlist'

export const operators: RiscOperator[] = ['+', '-', '&', '|', '^', '*', '<<', '>>']
export const inputs: AluSource[] = ['A','B','D','Z']
export function stagesOf(rule: RiscRule): AluStage[] {
  if (rule.stages) return rule.stages
  const stages: AluStage[] = [{left:'A',right:'B',op:rule.operator!}]
  if (rule.combine) stages.push({left:'Y1',right:'D',op:rule.combine})
  return stages
}

// Validate logical port descriptors before generating any RTL. Only earlier
// outputs are visible, so feedback must pass through the register bank.
export function validStages(stages: AluStage[], width: number) {
  if (!Array.isArray(stages) || !stages.length || stages.length>4 || ![16,32].includes(width)) return false
  const node=(id:string, block=false):CircuitNode=>({
    id,label:id,kind:block?'op':'input',path:'',spans:[],names:[],
    ports:[{id:'out',label:id,direction:'output',width},...(block?['left','right'].map(port=>({
      id:port,label:port,direction:'input' as const,width
    })):[])]
  })
  const nodes=inputs.map(id=>node(id))
  for (const [i,stage] of stages.entries()) {
    if (!stage || !operators.includes(stage.op)) return false
    const target='Y'+(i+1)
    nodes.push(node(target,true))
    for (const port of ['left','right'] as const) {
      const source=stage[port]
      if (source===target || !validateWire({nodes},{source,sourcePort:'out',target,targetPort:port}).ok) return false
    }
  }
  return true
}

export function usedSignals(stages: AluStage[]) {
  const used=new Set(['Y'+stages.length])
  for(let i=stages.length-1;i>=0;i--) {
    if(used.has('Y'+(i+1))) { used.add(stages[i].left); used.add(stages[i].right) }
  }
  return used
}

export function signalName(rule:RiscRule, id:string) {
  return 'alu_'+rule.opcode+'_'+id
}

export function stageWires(rule:RiscRule,width:number) {
  if(!rule.stages) return ''
  const source=(id:AluSource)=>({
    A:'a', B:rule.operandB==='imm'?'imm':'b', D:'old_dest', Z:'alu_zero',
    Y1:signalName(rule,'Y1'),Y2:signalName(rule,'Y2'),Y3:signalName(rule,'Y3')
  })[id]
  return rule.stages.map(({left,right,op},i)=>{
    const mask=op==='<<'||op==='>>'?(width===32?'[4:0]':'[3:0]'):''
    return '  wire ['+(width-1)+':0] '+signalName(rule,'Y'+(i+1))+' = '+source(left)+' '+op+' '+source(right)+mask+';'
  }).join('\n')
}
