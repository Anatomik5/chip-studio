import {it,expect} from 'vitest'
import {compileMiniC,memoryC,starterC,watchValues} from '../src/engine/miniC'
import {seed,executionModes} from '../src/engine/riscDesign'
import {runHdl} from '../electron/hdl'

it.each(executionModes)('executes nested calls and array writes in %s',async execution=>{
  const result=compileMiniC({...seed,execution},memoryC)
  expect(result.error).toBeUndefined()
  const run=result.run!,last=run.frames!.at(-1)!
  expect(last.out).toBe(25)
  expect(result.stops!.filter(s=>s.line===10)).toHaveLength(4)
  expect(result.stops!.filter(s=>s.line===11)).toHaveLength(3)
  expect(result.stops!.map(s=>s.line)).toContain(2)
  const memory=watchValues(run.frames!,'ram',0)
  expect(memory.changes.map(i=>memory.values[i])).toEqual([2,25])
  expect(watchValues(run.frames!,'regs',0).changes).toEqual([])
  expect(result.predictions?.map(q=>[q.before,q.after])).toEqual([[0,2],[2,25],[0,25]])
  expect(result.predictions?.[1].target).toContain('data[0]')
  expect(last.ram?.slice(0,3)).toEqual([25,4,6])
  expect(last.regs[result.sp!]).toBe(64)
  expect(result.stacks?.find(s=>s.length===2)?.map(f=>[f.name,...f.args])).toEqual([['plusOne',12],['twice',12]])
  expect(result.stacks?.at(-1)).toEqual([])
  const report=await runHdl({source:run.source!,tests:run.tests!,tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)

it('preserves temporaries and selects distinct return sites',()=>{
  const r=compileMiniC(seed,'int f(int x){return x+1;} int a[2]; int i=1; a[i]=f(3)+f(7); out(a[1]+i);')
  expect(r.run?.frames?.at(-1)?.out).toBe(13)
})

it('uses masked RTL results and skips programs without a prediction',()=>{
  const result=compileMiniC({...seed,width:16},'int x=-1; x=x+1; out(x);')
  expect(result.predictions?.[0]).toMatchObject({before:65535,after:0})
  expect(compileMiniC(seed,'int a=1;').predictions).toEqual([])
})
it('rejects invalid array accesses, recursion and overlapping stack frames',()=>{
  for(const s of ['int a[0];','int a[2]={1,2,3};','int a[2];out(a[-1]);','int a[2];int i=2;a[i]=1;',
    'int f(int x){return f(x);}', 'int f(){return 1;} int f(){return 2;}','int f(int x){return x;} int a[63];out(f(1));']){
    expect(compileMiniC(seed,s).error,s).toBeDefined()
  }
})

it.each(executionModes)('executes a mapped loop in %s',async execution=>{
  const result=compileMiniC({...seed,execution,registers:4},starterC)
  expect(result.error).toBeUndefined()
  const run=result.run!
  expect(run.frames!.at(-1)?.out).toBe(36)
  expect(run.rows!.map((_,pc)=>result.sourceLines![pc])).toContain(4)
  const report=await runHdl({source:run.source!,tests:run.tests!,tool:'icarus'})
  expect(report.ok,report.log).toBe(true)
},30000)

it('targets renamed commands, preserves precedence and handles nested conditions',()=>{
  const d={...seed,rules:seed.rules.map(r=>r.name==='ADD'?{...r,name:'PLUS'}:r)}
  const r=compileMiniC(d,'int a=1; int b=3; while(a!=3){a=a+1;} if(a==b){ if(b!=0){out((a+b)-(2+1));} }else{out(0);}')
  expect(r.program).toContain('PLUS')
  expect(r.run?.frames?.at(-1)?.out).toBe(3)
  expect(compileMiniC(d,'int a=-1; if(a==0){out(0);}else{out(a);}').run?.frames?.at(-1)?.out).toBe(4294967295)
})
it('reports malformed or unsupported operations, register and ROM limits',()=>{
  for(const s of ['out(2048);','int a=a;','int a=1; int a=2;','int a=1','out(2*3);','while(1){}','out(0);'.repeat(64)]){
    expect(compileMiniC(seed,s).error,s).toBeDefined()
  }
  expect(compileMiniC(seed,'int a=1;\nout(b);').line).toBe(2)
  expect(compileMiniC({...seed,registers:4},'int a=1;int b=2;int c=3;int d=4;').error).toBeDefined()
  const d={...seed,rules:seed.rules.map(r=>r.name==='ADD'?{...r,combine:'+' as const}:r)}
  expect(compileMiniC(d,'out(1+2);').error).toBeDefined()
})
