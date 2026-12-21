import type { controlCore } from '../engine/controlLab'
import type { CoreBlock, Lang } from '../types/netlist'
import type { LlmBackend } from './llm'
import { RECOMMENDED_MODEL } from './llm'

export type CoreTrace = ReturnType<NonNullable<ReturnType<typeof controlCore>['run']>>
export type Topic = 'out' | 'step' | 'branch'
type Evidence = { cycle:number; block:CoreBlock; text:string }

// Small bilingual reference indexed by the event observed in the trace.
const reference = {
  carry:['Сумма вышла за пределы разрядности. C = 1 означает перенос.',
    'The unsigned sum exceeded the register width. C = 1 marks a carry.'],
  alu:['АЛУ вычисляет результат из двух регистров. Запись происходит на следующем фронте.',
    'The ALU uses two register values. Writeback happens at the next edge.'],
  memory:['ST копирует регистр в память, LD читает ячейку. До первой записи ячейка в этой модели равна нулю.',
    'ST copies a register to memory. LD reads a cell. In this model cells start at zero.'],
  branch:['JNZ проверяет регистр. При ненулевом значении процессор переходит к метке, иначе идёт дальше.',
    'JNZ checks a register. A nonzero value jumps to the label. Zero continues in sequence.'],
  input:['IN копирует вход N в регистр. LI загружает число из команды.',
    'IN copies input N to a register. LI loads a constant from the instruction.'],
  initial:['OUT всегда показывает r3. В этой симуляции он начинается с нуля.',
    'OUT mirrors r3. This simulation starts it at zero.'],
  phases:['Сначала процессор читает команду, затем разбирает её и только потом исполняет.',
    'The CPU fetches an instruction, decodes it and then executes it.'],
  stop:['HALT останавливает выполнение. Значения регистров сохраняются.',
    'HALT stops execution. Registers keep their values.'],
  fault:['По адресу PC нет команды. Проверьте адрес перехода и расположение HALT.',
    'No instruction exists at PC. Check jump targets and HALT placement.'],
}

export function inspectTrace(frames:CoreTrace, cursor:number, topic:Topic, lang:Lang) {
  const t = (ru:string,en:string) => lang==='ru' ? ru : en
  const now = frames[cursor]
  const evidence:Evidence[] = []
  function result(key:keyof typeof reference, summary:string) {
    const note = reference[key][lang==='ru'?0:1]
    const guide = key==='carry' ? note+' '+t('Регистр сохраняет '+now.width+(now.width===4?' младших бита.':' младших бит.'),
      'The register keeps the low '+now.width+' bits.') : note
    return {key,summary,evidence,guide,width:now.width,cursor,out:now.out}
  }
  function mark(cycle:number,block:CoreBlock,text:string) { evidence.push({cycle,block,text}) }
  const last = (before:number, match:(f:CoreTrace[number])=>boolean) => {
    for(let i=before-1;i>=0;i--) if(match(frames[i])) return frames[i]
  }
  const f = topic==='out' ? last(cursor,x => x.write && x.activity.rd===3) :
    topic==='branch' ? last(cursor+1,x => x.phase===2 && x.op==='JNZ' && !x.fault && !x.halted) : now
  if(!f) {
    if(topic==='branch') return result('branch',t('До этого такта JNZ ещё не исполнялась.','No JNZ executed through this cycle.'))
    mark(0,'regs','r3 = '+frames[0].out)
    return result('initial',t('Записей в r3 пока не было.','No writes to r3 yet.'))
  }
  const {activity:a,cycle:i,op,pc,address} = f
  if(f.fault) return result('fault','PC = '+pc)
  if(f.halted || (f.phase===2 && op==='HALT')) return result('stop','HALT · OUT = '+f.out)
  if(f.phase!==2) {
    mark(i,f.phase===0?'rom':'control',f.phase===0?'ROM['+pc+'] = '+f.word:'IR = '+a.ir)
    return result('phases',f.phase===0?t('Чтение команды','Fetch'):t('Разбор команды','Decode'))
  }
  if(op==='JNZ') {
    mark(i,'pc','JNZ · r'+a.rd+' = '+a.a+' · PC '+pc+' → '+a.nextPc)
    return result('branch',f.taken?t('Переход выполнен','Branch taken'):t('Переход пропущен','Branch skipped'))
  }
  if(op==='ST') {
    mark(i,'ram',f.action)
    return result('memory','ST · r'+a.rd+' = '+a.a)
  }
  const alu = a.blocks.includes('alu')
  if(op==='LD') {
    const store = last(i,x => x.store && x.address===address)
    if(store) mark(store.cycle,'ram','ST · '+store.action)
    mark(i,'ram','LD · RAM['+address+'] = '+f.ram[address])
  } else if(alu) {
    mark(i,'alu',op+' ('+a.a+', '+a.b+') → '+a.y+' · C='+a.flags[0]+' Z='+a.flags[3])
  } else mark(i,'control',op+' · '+f.action)
  if(i<cursor) mark(i+1,'regs','r'+a.rd+' = '+frames[i+1].regs[a.rd]+' · OUT = '+frames[i+1].out)
  return result(op==='LD'?'memory':alu ? (op==='ADD' && a.flags[0]?'carry':'alu') : 'input',
    topic==='out' ? t('Последняя запись в r3','Last write to r3') : t('На следующем фронте ','Next edge ')+f.action)
}

export async function explainTrace(backend:LlmBackend, report:ReturnType<typeof inspectTrace>, lang:Lang,
  question:string, signal:AbortSignal) {
  let answer = ''
  await backend.chat({model:RECOMMENDED_MODEL,think:false,options:{temperature:0,num_predict:220,num_ctx:4096},
    messages:[
      {role:'system',content:'Teach a CPU beginner in '+(lang==='ru'?'Russian':'English')+
        '. Use only the supplied simulator evidence and guide. OUT mirrors r3. A write commits one cycle AFTER execution. Explain the cause in two short sentences. For ADD explicitly include both decimal operands and the stored result. Do not invent missing events or numbers. If evidence is insufficient say so. No markdown.'},
      {role:'user',content:JSON.stringify({report,question:question.slice(0,400)})+
        (lang==='ru'?' Укажи текущее OUT числом. Для ADD явно напиши оба слагаемых и результат в регистре.':' State current OUT numerically. For ADD include both operands and the register result.')},
    ]},chunk=>{if(chunk.error) throw Error(chunk.error); answer+=chunk.message?.content ?? ''},signal)
  if(!answer.trim()) throw Error('Empty answer')
  if(report.key==='carry' && /младший бит(?![а-яё])|only (?:the )?(?:least significant|lowest|low|one) bit\b/iu.test(answer))
    throw Error('Inconsistent bit count')
  return answer.trim()
}
