import type {RvCBuild,LocalizedText} from '../types/netlist'
import {assemble} from './rv32'

export const starterRvC = `unsigned sum(unsigned n) {
  unsigned total = 0;
  while (n) {
    total += n;
    --n;
  }
  return total;
}`

class Problem extends Error {
  constructor(readonly line:number,readonly text:LocalizedText){super(text.en)}
}
const ops=new Map(['|','^','&','==','!=','<','>','<=','>=','<<','>>','+','-'].map((s,i)=>[s,[1,2,3,4,4,5,5,5,5,6,6,7,7][i]]))
const keywords=new Set('int unsigned signed void return if else while for do break continue switch case default goto static const volatile long short char double float struct union enum sizeof auto extern register typedef inline restrict'.split(' '))

// Single, uniform word type. Variables use s registers, expression operands
// use temporaries. The entry wrapper is the only caller and needs no saves.
export function compileRvC(source:string):RvCBuild{
  try{
    if(source.length>8192)throw new Problem(1,{ru:'Лимит — 8192 символа.',en:'Limit: 8192 characters.'})
    const tokens:{text:string;line:number}[]=[]
    let line=1
    for(const [text] of source.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|\s+|[a-zA-Z_]\w*|0[xX][\da-fA-F]+[uU]?|\d+[uU]?|<<=|>>=|\+\+|--|<<|>>|[=!<>+\-&|^]=|&&|\|\||./g)){
      if(!/^(?:\s|\/\/|\/\*)/.test(text))tokens.push({text,line})
      line+=text.split('\n').length-1
    }
    tokens.push({text:'',line})
    let pos=0,serial=0
    const peek=()=>tokens[pos].text
    function take(s:string){
      if(peek()!==s)return false
      pos++
      return true
    }
    function fail(ru:string,en:string,at=tokens[pos].line):never{throw new Problem(at,{ru,en})}
    function expect(s:string){if(!take(s))fail('Ожидается «'+s+'».','Expected '+s+'.')}
    function name(){
      const s=peek()
      if(!/^[a-zA-Z_]\w*$/.test(s)||keywords.has(s))fail('Нужно имя.','Expected an identifier.')
      pos++;return s
    }
    function type(){
      if(take('unsigned')){take('int');return 'unsigned'}
      expect('int');return 'int'
    }
    const kind=type()
    function sameType(){if(type()!==kind)fail('Используйте один тип во всей функции.','Use one integer type throughout.')}
    const unsigned=kind==='unsigned'
    const lt=unsigned?'sltu':'slt'
    const scopes=[new Map<string,string>()]
    function lookup(s:string){
      for(let i=scopes.length-1;i>=0;i--){
        const r=scopes[i].get(s)
        if(r==='')fail('Нельзя читать переменную до инициализации.','Cannot read a variable before initialization.',tokens[pos-1].line)
        if(r)return r
      }
      return fail('Неизвестная переменная '+s+'.','Unknown variable '+s+'.',tokens[pos-1].line)
    }
    function declare(s:string){
      const scope=scopes[scopes.length-1]
      if(scope.has(s))fail('Имя уже занято.','Duplicate name.')
      const i=scopes.reduce((n,m)=>n+m.size,0)
      if(i>=12)fail('Доступно 12 переменных.','Up to 12 live variables.')
      scope.set(s,'s'+i)
      return 's'+i
    }
    const rows:{line:number;text:string}[]=[]
    const emit=(line:number,text:string)=>rows.push({line,text})
    const label=()=> 'L'+(++serial)
    function expression(depth=0,min=1):string{
      const {line,text}=tokens[pos]
      if(depth>6)fail('Упростите выражение.','Simplify the expression.')
      const a='t'+depth
      if(take('(')){emit(line,'mv '+a+', '+expression(depth+1));expect(')')}
      else if(take('-')||take('~')||take('!')){
        const b=expression(depth+1,8)
        emit(line,text==='!'?'sltiu '+a+', '+b+', 1':(text==='~'?'not ':'neg ')+a+', '+b)
      }else if(/^\d/.test(text)){
        const n=Number(text.replace(/[uU]$/,''))
        if(/^0\d/.test(text)||n>(unsigned?0xffffffff:0x7fffffff)||(!unsigned&&/[uU]$/.test(text)))
          fail('Проверьте тип и диапазон числа.','Check literal type and range.')
        pos++;emit(line,'li '+a+', '+n)
      }else emit(line,'mv '+a+', '+lookup(name()))
      while((ops.get(peek())??0)>=min){
        const {text:op,line:at}=tokens[pos++]
        const b=expression(depth+1,ops.get(op)!+1)
        if(op==='=='||op==='!='){
          emit(at,'xor '+a+', '+a+', '+b)
          emit(at,op==='=='?'sltiu '+a+', '+a+', 1':'sltu '+a+', zero, '+a)
        }else if(/^[<>]=?$/.test(op)){
          emit(at,lt+' '+a+', '+(op==='>'||op==='<='?b+', '+a:a+', '+b))
          if(op.endsWith('='))emit(at,'xori '+a+', '+a+', 1')
        }else emit(at,binary(op)+' '+a+', '+a+', '+b)
      }
      return a
    }
    function binary(op:string){
      const names:Record<string,string>={'+':'add','-':'sub','|':'or','&':'and','^':'xor','<<':'sll','>>':unsigned?'srl':'sra'}
      return names[op]
    }
    function assignment(){
      const {line,text}=tokens[pos]
      const prefix=take('++')||take('--')
      const r=lookup(name())
      const op=prefix?text:peek()
      if(prefix||take('++')||take('--'))emit(line,'addi '+r+', '+r+', '+(op==='++'?1:-1))
      else if(take('='))emit(line,'mv '+r+', '+expression())
      else if(/^(?:<<|>>|[+\-&|^])=$/.test(op)){
        pos++;emit(line,binary(op.slice(0,-1))+' '+r+', '+r+', '+expression())
      }else fail('Нужно присваивание.','Expected an assignment.')
    }
    function declaration(){
      const at=tokens[pos].line
      sameType()
      const id=name(),r=declare(id)
      const scope=scopes[scopes.length-1]
      scope.set(id,'')
      expect('=')
      const value=expression()
      scope.set(id,r)
      emit(at,'mv '+r+', '+value)
    }
    function block(){
      if(scopes.length>24)fail('Слишком много блоков.','Too many nested blocks.')
      expect('{');scopes.push(new Map())
      while(peek()!=='}')statement()
      pos++;scopes.pop()
    }
    function statement(){
      const {line,text}=tokens[pos]
      if(take('if')||take('while')||take('for')){
        const start=label(),end=label()
        expect('(')
        if(text==='for'){
          scopes.push(new Map())
          if(peek()==='int'||peek()==='unsigned')declaration()
          else assignment()
          expect(';')
        }
        emit(line,start+':')
        emit(line,'beqz '+expression()+', '+end)
        const update=rows.length
        if(text==='for'){expect(';');assignment()}
        const increment=rows.splice(update)
        expect(')');block()
        if(text!=='if'){
          rows.push(...increment)
          emit(line,'j '+start)
        }else if(take('else')){
          const done=label()
          emit(line,'j '+done);emit(line,end+':');block();emit(line,done+':');return
        }
        emit(line,end+':')
        if(text==='for')scopes.pop()
        return
      }
      if(text==='int'||text==='unsigned')declaration()
      else if(take('return')){
        emit(line,'mv a0, '+expression())
        emit(line,'ret')
      }else assignment()
      expect(';')
    }
    name();expect('(')
    // Zero denotes the generated wrapper, not line one of the user's C.
    emit(0,'lw a0, 0(zero)')
    emit(0,'call entry')
    emit(0,'sw a0, 1024(zero)')
    emit(0,'ecall')
    emit(1,'entry:')
    if(peek()!==')'&&!take('void')){
      sameType();emit(1,'mv '+declare(name())+', a0')
    }
    expect(')');expect('{')
    let returned=false
    while(peek()!=='}'){returned=peek()==='return';statement()}
    if(!returned)fail('Завершите функцию командой return.','End the function with return.')
    pos++
    if(peek())fail('Поддерживается одна функция.','Only one function is supported.')
    const program=rows.map(r=>r.text).join('\n')
    const asm=assemble(program)
    if(asm.problems.length)throw new Problem(rows[asm.problems[0].line-1].line,asm.problems[0].message)
    if(asm.words.length>256)fail('Не помещается в ROM из 256 команд.','Exceeds the 256 instruction ROM.',rows[asm.lines[256]-1].line)
    return {program,words:asm.words.length,sourceLines:rows.map(r=>r.line)}
  }catch(e){
    if(e instanceof Problem)return {error:e.text,line:e.line}
    throw e
  }
}
