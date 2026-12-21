import type {LocalizedText,MiniArray,MiniFrame,MiniPrediction,MiniStop,RiscAction,RiscDesign,RiscOperator} from '../types/netlist'
import {buildRisc} from './riscDesign'

export const starterC = [
  'int n = 8;',
  'int sum = 0;',
  'while (n != 0) {',
  '  sum = sum + n;',
  '  n = n - 1;',
  '}',
  'out(sum);',
].join('\n')

type Token={text:string;line:number}
export const memoryC = `int twice(int x) {
  return x + x;
}
int plusOne(int x) {
  return twice(x) + 1;
}
int data[3] = {2, 4, 6};
int i = 0;
int sum = 0;
while (i != 3) {
  sum = sum + data[i];
  i = i + 1;
}
data[0] = plusOne(sum);
out(data[0]);`
type Expr={token:Token; left?:Expr;right?:Expr;index?:Expr;args?:Expr[]}
type Routine={name:string;params:string[];body:Expr;entry:string;calls:{id:number;label:string;size:number;parent:string}[]}
class CompileProblem extends Error {
  constructor(readonly line:number, readonly messagePair:LocalizedText){super(messagePair.en)}
}
const precedence=new Map(['|','^','&','<<','>>','+','-','*'].map((op,i)=>[op,[1,2,3,4,4,5,5,6][i]]))
const identifier=/^[a-zA-Z_]\w*$/
const reserved=['int','while','if','else','out','return']

// Emit assembly only. All execution, masking and tracing belong to the RTL simulator.
export function compileMiniC(design:RiscDesign,source:string){
  const fail=(line:number,ru:string,en:string):never=>{throw new CompileProblem(line,{ru,en})}
  try {
    if(source.length>8192)fail(1,'Лимит исходника — 8192 символа.','Source limit is 8192 characters.')
    const tokens:Token[]=[]
    const lines=source.split('\n')
    lines.forEach((s,i)=>{
      for(const text of s.split('//')[0].match(/[a-zA-Z_]\w*|\d+|==|!=|<<|>>|\S/g)??[])tokens.push({text,line:i+1})
    })
    tokens.push({text:'',line:lines.length})
    let pos=0,serial=0
    const peek=()=>tokens[pos]
    function accept(text:string){
      if(peek().text!==text)return false
      pos++;return true
    }
    function expect(text:string){
      if(!accept(text))fail(peek().line,'Ожидается «'+text+'».','Expected '+text+'.')
    }
    let vars=new Map<string,number>(),busy=new Set<number>()
    const arrays=new Map<string,MiniArray>(),functions=new Map<string,Routine>()
    const checks=new Map<number,{reg:number;array:MiniArray}>()
    const events=new Map<number,{name:string;returnId:number;argc:number}|'pop'>()
    let ramTop=0,parent='',callId=0
    const sp=design.registers-1
    const words:string[]=[],sourceLines:number[]=[]
    const synthetic=new Set<number>()
    const label=()=> 'L'+(++serial)
    const mark=(name:string)=>words.push(name+':')
    function emit(line:number,text:string){
      if(sourceLines.length>=64)fail(line,'Программа не помещается в ROM из 64 команд.','Program exceeds the 64-instruction ROM.')
      words.push(text);sourceLines.push(line)
    }
    function allocate(line:number){
      for(let i=1;i<(functions.size?sp:design.registers);i++)if(!busy.has(i)){busy.add(i);return i}
      return fail(line,'Не хватает регистров. Упростите выражение или увеличьте число регистров.','Out of registers. Simplify the expression or increase the register count.')
    }
    function release(reg:number){if(![...vars.values()].includes(reg)) busy.delete(reg)}
    function command(action:RiscAction,line:number){
      return design.rules.find(r=>r.action===action)?.name??fail(line,'Ядру нужна команда типа '+action+'.','Core needs an instruction of type '+action+'.')
    }
    function literal(value:number,line:number,dest?:number){
      if(!Number.isInteger(value)||value< -2048||value>2047)fail(line,'Число должно быть от −2048 до 2047.','Use an integer from −2048 to 2047.')
      if(!value&&dest===undefined)return 0
      const reg=dest??allocate(line)
      emit(line,command('imm',line)+' r'+reg+', '+value)
      return reg
    }
    function expression(min=1,depth=0):Expr{
      let token=peek(),node:Expr
      if(depth>32)fail(token.line,'Слишком много вложенных скобок.','Expression nesting limit reached.')
      if(accept('(')){node=expression(1,depth+1);expect(')')}
      else {
        if(accept('-')){
          if(!/^\d+$/.test(peek().text))fail(token.line,'После минуса нужно число.','Expected a negative integer.')
          token={text:'-'+peek().text,line:token.line}
        }else if(!identifier.test(token.text)&&!/^\d+$/.test(token.text))
          fail(token.line,'Нужна переменная или число.','Expected a variable or a number.')
        pos++;node={token}
        if(identifier.test(token.text)&&accept('[')){
          node.index=expression(1,depth+1);expect(']')
        }else if(identifier.test(token.text)&&accept('(')){
          node.args=[]
          if(!accept(')')){
            do{node.args.push(expression(1,depth+1))}while(accept(','))
            expect(')')
          }
        }
      }
      while((precedence.get(peek().text)??0)>=min){
        const op=tokens[pos++]
        node={token:op,left:node,right:expression(precedence.get(op.text)!+1,depth+1)}
      }
      return node
    }
    function arithmetic(op:RiscOperator,line:number){
      const rule=design.rules.find(r=>r.action==='alu'&&r.operator===op&&!r.combine&&!r.stages&&!r.microcode&&r.operandB!=='imm'&&
        (!r.writeback||(r.writeback.source==='alu'&&r.writeback.destination==='rd'&&r.writeback.when==='always')))
      return rule?.name??fail(line,'Добавьте обычную операцию АЛУ «'+op+'» с входами ra, rb и записью в rd.','Add a plain '+op+' ALU operation with ra, rb and unconditional rd writeback.')
    }
    function address(name:string,index:Expr,line:number,depth:number):{reg:number;offset:number;array?:MiniArray}{
      const array=arrays.get(name)??fail(line,'Нет массива '+name+'.','Unknown array '+name+'.')
      if(/^-?\d+$/.test(index.token.text)){
        const n=Number(index.token.text)
        if(n<0||n>=array.size)fail(line,'Индекс вне массива '+name+'.','Index outside '+name+'.')
        return {reg:0,offset:array.base+n}
      }
      const reg=calculate(index,undefined,depth+1)
      return {reg,offset:array.base,array}
    }
    function access(store:boolean,r:number,addr:ReturnType<typeof address>,line:number){
      if(addr.array)checks.set(sourceLines.length,{reg:addr.reg,array:addr.array})
      emit(line,command(store?'store':'load',line)+' r'+r+', r'+addr.reg+', '+addr.offset)
      release(addr.reg)
    }
    function call(name:string,args:Expr[],line:number,dest:number|undefined,depth:number){
      const fn=functions.get(name)??fail(line,'Нет функции '+name+'.','Unknown function '+name+'.')
      if(fn.params.length!==args.length)fail(line,'Проверьте число аргументов '+name+'.','Wrong argument count for '+name+'.')
      const saved=[...busy].filter(r=>r!==dest)
      const size=1+args.length+saved.length
      const site={id:++callId,label:label(),size,parent}
      fn.calls.push(site)
      // Arguments must all be evaluated before writing the outgoing frame:
      // an argument can itself call another function.
      const values=args.map(arg=>calculate(arg,undefined,depth+1))
      const st=command('store',line),ld=command('load',line)
      ;[...values,...saved].forEach((r,i)=>emit(line,st+' r'+r+', r'+sp+', '+(1+i-size)))
      values.forEach(release)
      const scratch=literal(size,line)
      emit(line,arithmetic('-',line)+' r'+sp+', r'+sp+', r'+scratch)
      literal(site.id,line,scratch)
      emit(line,st+' r'+scratch+', r'+sp+', 0')
      events.set(sourceLines.length,{name,returnId:site.id,argc:args.length})
      emit(line,command('bne',line)+' r'+scratch+', r0, '+fn.entry)
      mark(site.label)
      saved.forEach((r,i)=>emit(line,ld+' r'+r+', r'+sp+', '+(1+args.length+i)))
      literal(size,line,scratch)
      events.set(sourceLines.length,'pop')
      emit(line,arithmetic('+',line)+' r'+sp+', r'+sp+', r'+scratch)
      release(scratch)
      const result=dest??allocate(line)
      emit(line,ld+' r'+result+', r'+sp+', '+(-size))
      return result
    }
    function calculate(expr:Expr,dest?:number,depth=0):number{
      const {token:{text,line},left,right}=expr
      if(depth>64)fail(line,'Слишком длинное выражение.','Expression too long.')
      if(expr.args)return call(text,expr.args,line,dest,depth)
      if(expr.index){
        const addr=address(text,expr.index,line,depth)
        const reg=dest??allocate(line)
        access(false,reg,addr,line)
        return reg
      }
      if(!left&&!identifier.test(text))return literal(Number(text),line,dest)
      const a=left?calculate(left,undefined,depth+1):vars.get(text)??fail(line,'Неизвестная переменная '+text+'.','Unknown variable '+text+'.')
      if(!left&&(dest===undefined||dest===a))return a
      const op=(left?text:'+') as RiscOperator
      const rule=arithmetic(op,line)
      const b=right?calculate(right,undefined,depth+1):0
      release(a);release(b)
      const reg=dest??allocate(line)
      emit(line,rule+' r'+reg+', r'+a+', r'+b)
      return reg
    }
    const beq=design.rules.find(r=>r.action==='beq')
    function jump(to:string,line:number){
      if(beq)emit(line,beq.name+' r0, r0, '+to)
      else{
        const one=literal(1,line)
        emit(line,command('bne',line)+' r'+one+', r0, '+to);release(one)
      }
    }
    function block(depth:number){
      if(depth>16)fail(peek().line,'Слишком глубокая вложенность.','Block nesting limit reached.')
      expect('{')
      while(peek().text&&peek().text!=='}')statement(depth)
      expect('}')
    }
    function statement(depth:number){
      const {line,text}=peek()
      if(accept('if')||accept('while')){
        const start=label(),skip=label()
        if(text==='while')mark(start)
        expect('(')
        const a=calculate(expression())
        const equal=accept('==')
        if(!equal)expect('!=')
        const b=calculate(expression())
        expect(')')
        const inverse=design.rules.find(r=>r.action===(equal?'bne':'beq'))
        if(inverse)emit(line,inverse.name+' r'+a+', r'+b+', '+skip)
        else{
          const body=label()
          emit(line,command(equal?'beq':'bne',line)+' r'+a+', r'+b+', '+body)
          release(a);release(b);jump(skip,line);mark(body)
        }
        release(a);release(b)
        block(depth+1)
        // A loop back edge and the skip over an else are not new visits
        // to the condition, even if they take several instructions.
        function skipTo(target:string){
          const first=sourceLines.length
          jump(target,line)
          for(let pc=first;pc<sourceLines.length;pc++)synthetic.add(pc)
        }
        if(text==='while')skipTo(start)
        if(text==='if'&&accept('else')){
          const done=label()
          skipTo(done);mark(skip);block(depth+1);mark(done)
        }else mark(skip)
        return
      }
      if(accept('out')){
        expect('(');const reg=calculate(expression());expect(')');expect(';')
        emit(line,command('out',line)+' r'+reg);release(reg);return
      }
      const declaration=accept('int')
      const name=peek().text
      if(!identifier.test(name)||reserved.includes(name))fail(line,'Ожидается имя переменной.','Expected a variable name.')
      pos++
      if(declaration&&(depth||vars.has(name)||arrays.has(name)||functions.has(name)))fail(line,'Объявите переменную один раз вне блока.','Declare each variable once outside blocks.')
      if(accept('[')){
        if(declaration){
          const size=Number(peek().text)
          if(!Number.isInteger(size)||size<1||ramTop+size>64)fail(line,'Массив должен занимать от 1 до '+(64-ramTop)+' слов RAM.','Array must fit in remaining RAM ('+(64-ramTop)+' words).')
          pos++;expect(']')
          if(accept('=')){
            expect('{')
            let i=0
            do{
              if(i>=size)fail(line,'Слишком много значений.','Too many initializers.')
              const value=calculate(expression())
              access(true,value,{reg:0,offset:ramTop+i++},line)
              release(value)
            }while(accept(','))
            expect('}')
          }
          arrays.set(name,{name,size,base:ramTop});ramTop+=size
        }else{
          const addr=address(name,expression(),line,0)
          expect(']');expect('=')
          const value=calculate(expression())
          access(true,value,addr,line);release(value)
        }
        expect(';');return
      }
      const reg=declaration?allocate(line):vars.get(name)??fail(line,'Сначала объявите '+name+' через int.','Declare '+name+' with int first.')
      expect('=');calculate(expression(),reg);expect(';')
      vars.set(name,reg)
    }
    if(!peek().text)fail(1,'Введите программу.','Enter a program.')
    // Definitions may only reference earlier routines. Reverse emission then
    // gives each callee a complete list of return targets and stack depths.
    while(peek().text==='int'&&tokens[pos+2]?.text==='('){
      pos++
      const {text:name,line}=tokens[pos++]
      if(!identifier.test(name)||reserved.includes(name)||functions.has(name))fail(line,'Проверьте имя функции.','Invalid or duplicate function name.')
      expect('(')
      const params:string[]=[]
      if(!accept(')')){
        do{
          expect('int')
          const p=peek().text
          if(!identifier.test(p)||reserved.includes(p)||params.includes(p))fail(line,'Проверьте параметры.','Invalid or duplicate parameter.')
          params.push(p);pos++
        }while(accept(','))
        expect(')')
      }
      expect('{');expect('return')
      const body=expression()
      expect(';');expect('}')
      const pending=[body]
      while(pending.length){
        const e=pending.pop()!
        if(e.args){
          if(!functions.has(e.token.text)||functions.get(e.token.text)!.params.length!==e.args.length)
            fail(e.token.line,'Сначала определите функцию с таким числом аргументов. Рекурсия недоступна.','Define the matching function first. Recursion is unsupported.')
          pending.push(...e.args)
        }else if(e.left)pending.push(e.left,e.right!)
        else if(e.index||identifier.test(e.token.text)&&!params.includes(e.token.text))
          fail(e.token.line,'Передайте значение через параметр.','Pass the value as a parameter.')
      }
      functions.set(name,{name,params,entry:label(),body,calls:[]})
    }
    if(functions.size){synthetic.add(0);literal(64,1,sp)}
    while(peek().text)statement(0)
    synthetic.add(sourceLines.length)
    emit(lines.length,command('halt',lines.length))
    const variables=[...vars]
    const deepest=new Map([['',0]])
    for(const fn of [...functions.values()].reverse()){
      if(!fn.calls.length)continue
      const line=fn.body.token.line
      const depth=Math.max(...fn.calls.map(c=>deepest.get(c.parent)!+c.size))
      if(depth+ramTop>64)fail(line,'Стек пересекает массивы в RAM.','Stack overlaps arrays in RAM.')
      deepest.set(fn.name,depth)
      parent=fn.name;mark(fn.entry)
      vars=new Map();busy=new Set()
      fn.params.forEach((p,i)=>{
        const r=allocate(line);vars.set(p,r)
        emit(line,command('load',line)+' r'+r+', r'+sp+', '+(i+1))
      })
      const value=calculate(fn.body)
      busy.clear();vars.clear();busy.add(value)
      const id=allocate(line)
      emit(line,command('load',line)+' r'+id+', r'+sp+', 0')
      emit(line,command('store',line)+' r'+value+', r'+sp+', 0')
      release(value)
      const branch=command('bne',line)
      for(const site of fn.calls.slice(0,-1)){
        const test=literal(site.id,line),next=label()
        emit(line,branch+' r'+id+', r'+test+', '+next)
        emit(line,branch+' r'+id+', r0, '+site.label)
        mark(next);release(test)
      }
      emit(line,branch+' r'+id+', r0, '+fn.calls.at(-1)!.label)
    }
    const program=words.join('\n')
    const run=buildRisc({...design,program})
    if(!run.frames)throw new CompileProblem(1,run.error)
    const live:MiniFrame[]=[]
    const stacks=run.frames.map(f=>{
      const snapshot=live.slice()
      if(!f.valid||f.halted)return snapshot
      const check=checks.get(f.pc)
      if(check&&f.regs[check.reg]>=check.array.size)
        fail(sourceLines[f.pc],'Такт '+f.cycle+' · индекс вне массива '+check.array.name+'.','Cycle '+f.cycle+' · index outside '+check.array.name+'.')
      const event=events.get(f.pc)
      if(event==='pop')live.pop()
      else if(event&&f.jump){
        const base=f.regs[sp]
        live.push({name:event.name,returnId:event.returnId,base,args:f.ram?.slice(base+1,base+1+event.argc)??[]})
      }
      return snapshot
    })
    // Sample actual transitions, never recompute a predicted value in JS.
    // Keep stack maintenance out of questions about user variables.
    const samples=new Map<string,MiniPrediction>()
    for(const f of run.frames){
      const next=run.frames[f.cycle+1]
      if(!next||!f.valid||f.halted||f.fault||!f.activity.enabled)continue
      const {cycle,activity,rd,address}=f
      const rule=design.rules[activity.rule]
      if(f.store){
        const array=[...arrays.values()].find(a=>address>=a.base&&address<a.base+a.size)
        if(array&&f.ram&&next.ram)samples.set('array',{
          cycle,target:array.name+'['+(address-array.base)+'] · RAM['+address+']',
          before:f.ram[address],after:next.ram[address],evidence:'r'+activity.rb+' = '+f.data
        })
      }else if(activity.paths.includes('output')){
        samples.set('out',{cycle,target:'OUT',before:f.out,after:next.out,evidence:'r'+activity.ra+' = '+activity.a})
      }else if(f.write&&rule?.action==='alu'&&!stacks[cycle].length&&!samples.has('alu')){
        const variable=variables.find(([,r])=>r===rd)
        if(variable)samples.set('alu',{
          cycle,target:variable[0]+' · r'+rd,before:f.regs[rd],after:next.regs[rd],
          evidence:activity.a+' '+rule.operator+' '+activity.operandB+' ('+design.width+' bit)'
        })
      }
    }
    const predictions=[...samples.values()].sort((a,b)=>a.cycle-b.cycle)
    const stops:MiniStop[]=[]
    let previous=-1
    for(const f of run.frames){
      if(!f.valid||f.halted||f.fault||synthetic.has(f.pc))continue
      const line=sourceLines[f.pc]
      if(line!==sourceLines[previous]||f.pc<=previous)stops.push({line,cycle:f.cycle})
      previous=f.pc
    }
    return {program,sourceLines,variables,arrays:[...arrays.values()],stacks,sp:functions.size?sp:undefined,predictions,stops,run}
  } catch(error){
    if(error instanceof CompileProblem)return {error:error.messagePair,line:error.line}
    throw error
  }
}

type Frame=NonNullable<ReturnType<typeof buildRisc>['frames']>[number]
export function watchValues(frames:Frame[],bank:'regs'|'ram',address:number){
  const values=frames.map(f=>f[bank]?.[address])
  const changes=values.flatMap((v,i)=>i&&v!==values[i-1]?[i]:[])
  return {values,changes}
}
