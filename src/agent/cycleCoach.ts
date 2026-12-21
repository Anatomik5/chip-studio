import { controlCore } from '../engine/controlLab'
import type { CoreBlock, Lang, AdderDesign } from '../types/netlist'
import type { CoreTrace } from './coreTutor'

export const skills = ['ADD','SUB','LD','JNZ'] as const
export type Skill = typeof skills[number]
export type Exercise = { frames:CoreTrace; cycle:number; skill:Skill; original:boolean }
export type Attempt = {skill:Skill; assisted:boolean}

export type Round = {
  history:Attempt[]
  pending?:{skill:Skill; index:number; assisted:boolean; originalCycle?:number}
  number:number
}

export function mastered(history:Attempt[]) {
  return skills.filter(skill=>history.some(h=>h.skill===skill&&!h.assisted))
}

export function readRound(value:unknown):Round {
  const empty={number:1,history:[]}
  if(!value || typeof value!=='object')return empty
  const {number,history,pending}=value as Round
  const valid=(h:Attempt)=>h && skills.includes(h.skill) && typeof h.assisted==='boolean'
  if(!Number.isSafeInteger(number)||number<1||!Array.isArray(history)||!history.every(valid))return empty
  if(pending && (!valid(pending)||!Number.isSafeInteger(pending.index)||pending.index<0))return empty
  if(pending?.originalCycle!==undefined && (!Number.isInteger(pending.originalCycle)||pending.originalCycle<0))return empty
  return {number,history,pending}
}

export function recordAttempt(round:Round,attempt:Attempt):Round {
  const history=[...round.history,attempt]
  if(mastered(history).length===skills.length)return {number:round.number,history}
  const skill=nextSkill(history)
  const index=(round.number-1)*2+history.filter(h=>h.skill===skill).length
  return {number:round.number,history,pending:{skill,index,assisted:false}}
}

export function fromTrace(frames:CoreTrace,cursor:number):Exercise|undefined {
  const events=frames.filter(f=>f.phase===2 && !f.halted && !f.fault && frames[f.cycle+1] &&
    skills.some(s=>s===f.op))
  const f=events.find(e=>e.cycle>=cursor) ?? events.at(-1)
  if(f) return {frames,cycle:f.cycle,skill:f.op as Skill,original:true}
}

export function resumeExercise(round:Round,frames:CoreTrace,cursor:number,gates?:AdderDesign){
  const p=round.pending
  if(!p)return fromTrace(frames,cursor)??practiceExample('ADD',0,frames[0].width,gates)
  if(p.originalCycle!==undefined){
    const original=fromTrace(frames,p.originalCycle)
    if(original?.cycle===p.originalCycle && original.skill===p.skill)return original
  }
  return practiceExample(p.skill,p.index,frames[0].width,gates)
}

// Repeat a missed concept before switching topics. After two assisted attempts,
// space it out by one different exercise.
export function nextSkill(history:Attempt[]):Skill {
  const last=history.at(-1)
  if(!last) return 'ADD'
  const previous=history.at(-2)
  if(last.assisted && previous?.skill!==last.skill) return last.skill
  const remaining=skills.filter(s=>!mastered(history).includes(s))
  const rest=remaining.filter(s=>s!==last.skill)
  if(!rest.length && remaining.length)return remaining[0]
  if(last.assisted && previous?.skill===last.skill)
    return rest.find(s=>!history.some(h=>h.skill===s)) ?? rest[0]
  const pending=rest.find(s=>history.filter(h=>h.skill===s).at(-1)?.assisted)
  return pending ?? rest[0] ?? skills[(skills.indexOf(last.skill)+1)%skills.length]
}

export function practiceExample(skill:Skill,index:number,width:4|8,gates?:AdderDesign):Exercise {
  const n=2+index%6
  const programs={
    ADD:index%2===0 ? 'LI r3, 15\nLI r1, '+n+'\nADD r3, r1' : 'LI r3, 3\nLI r1, '+n+'\nADD r3, r1',
    SUB:'LI r3, '+(index%2?12:1)+'\nLI r1, '+n+'\nSUB r3, r1',
    LD:'LI r0, '+n+'\nST r0, 2\nLI r0, '+(15-n)+'\nST r0, 5\nLD r3, '+(index%2?5:2),
    JNZ:'LI r0, '+(index%2?0:n)+'\nJNZ r0, end\nLI r3, 1\n'+('LI r1, 0\n').repeat(Math.floor(index/2)%3)+'end:',
  }
  const cpu=controlCore(programs[skill]+'\nHALT',gates,width)
  if(cpu.error) throw Error(cpu.error.en)
  const exercise=fromTrace(cpu.run(0),0)!
  return {...exercise,original:false}
}

export function lesson({frames,cycle,skill}:Exercise,lang:Lang){
  const t=(ru:string,en:string)=>lang==='ru'?ru:en
  const f=frames[cycle], after=frames[cycle+1], a=f.activity
  const dest='r'+a.rd
  const target=skill==='JNZ'?'PC':dest
  const value=skill==='JNZ'?after.pc:after.regs[a.rd]
  const block:CoreBlock=skill==='LD'?'ram':skill==='JNZ'?'pc':'alu'
  const question=t('Какое значение получит ','What value will ')+target+
    t(' на такте ',' hold at cycle ')+(cycle+1)+'?'
  const proof=target+' = '+value+' · OUT = '+after.out
  const common={question,value,block,proof}
  if(skill==='LD'){
    const stores=frames.slice(0,cycle).filter(e=>e.store && e.address===f.address)
    const last=stores.at(-1)
    return {...common, context:'RAM['+f.address+'] · '+t('записей','writes')+' '+stores.length,
      hint:t('Ищите последнюю запись по адресу ','Find the last write to address ')+f.address+
        t('. Если записей нет, ячейка начинается с нуля.','. Unwritten cells start at zero.'),
      clue:last?last.cycle+1:cycle-1,
      explanation:(last?t('На такте ','At cycle ')+(last.cycle+1):t('С начала программы','Since reset'))+
        ' RAM['+f.address+'] = '+f.ram[f.address]+'. LD → '+dest+'.'}
  }
  if(skill==='JNZ'){
    return {...common,context:dest+' = '+a.a+' · PC = '+f.pc+' · '+t('цель','target')+' '+f.address,
      hint:t('JNZ проверяет регистр. При нуле переход пропускается, и PC увеличивается на один.',
        'JNZ checks the register. Zero skips the jump and advances PC by one.'),
      clue:cycle-1, explanation:dest+' = '+a.a+' · '+(f.taken?t('переход к метке','jump to label'):t('следующая команда','next instruction'))+
        ' · PC '+f.pc+' → '+after.pc}
  }
  const add=skill==='ADD', carry=a.flags[0]
  const meaning=add?(carry?t('есть перенос','carry out'):t('переноса нет','no carry')):
    (carry?t('заём не нужен','no borrow'):t('нужен заём','borrow required'))
  return {...common,context:dest+' = '+a.a+' · r'+f.address+' = '+a.b,
    hint:t('В регистре остаются младшие биты. Диапазон без знака ','Only the low bits fit. Unsigned range ')+
      (f.width===4?'0…15':'0…255')+t('. При выходе за границу отсчёт продолжается с другого конца.','. Crossing either end wraps around.'),
    clue:cycle-1, explanation:skill+' ('+a.a+', '+a.b+') → '+a.y+' · C = '+carry+' · '+meaning+'.'}
}
