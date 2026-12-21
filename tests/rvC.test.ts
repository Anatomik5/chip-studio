import {it,expect} from 'vitest'
import {compileRvC,starterRvC} from '../src/engine/rvC'
import {projects} from '../src/library'
import {compile} from '../src/engine/compile'
import {CpuRun,designCpu} from '../src/engine/cpuLab'

function run(source:string,input=5){
  const built=compileRvC(source)
  if('error' in built)throw Error(built.line+' '+built.error.en)
  const base=projects.find(p=>p.id==='riscv')!.source
  const cpu=new CpuRun(compile(designCpu(base,{input,rom:256,ram:64,leds:8,program:built.program})).netlist!,built.program)
  while(!cpu.stop&&cpu.cycle<2000)cpu.step()
  expect(cpu.stop).toBe('halt')
  return cpu.reading().output
}
it('compiles loops, comparisons, shifts, branches and returns to RTL',()=>{
  expect(run(starterRvC,10)).toBe(55)
  expect(run('unsigned f(unsigned n){ unsigned s=0; for(unsigned i=1;i<=n;i++){s+=i;}return s;}')).toBe(15)
  expect(run('int f(int n){if(n<0){return -n;}else{n+=1;}return n;}',0xfffffffe)).toBe(2)
  expect(run('unsigned f(unsigned n){return (n >> 1) ^ 1;}',0xffffffff)).toBe(0x7ffffffe)
  expect(run('int main(void){return (-8 >> 1) + 10;}')).toBe(6)
  expect(run('unsigned f(unsigned n){return n+1;}',0xffffffff)).toBe(0)
})
it('reports unsupported or invalid code without executing it',()=>{
  for(const s of ['','int main(){','unsigned f(unsigned n){return n * 2;}','int f(){int x=x;return x;}','int f(){return z;}','int f(){return 1;} int g(){return 2;}','int f(){return 1'+ '+1'.repeat(150)+';}'])
    expect(compileRvC(s)).toHaveProperty('error')
  expect(compileRvC('int f(){\nreturn missing;\n}')).toMatchObject({line:2})
})
it('tracks stalls, actual writes, branches and wrapper I/O on the RTL path',()=>{
  const b=compileRvC(starterRvC)
  if('error' in b)throw Error(b.error.en)
  const base=projects.find(p=>p.id==='riscv')!.source
  const core=new CpuRun(compile(designCpu(base,{program:b.program,input:2,rom:64,ram:64,leds:8,mhz:50,ramNs:60})).netlist!,b.program)
  const trace=[core.reading()]
  while(!core.stop&&core.cycle<100){core.step();trace.push(core.reading())}
  expect(trace[0].path.memory?.name).toBe('RAM')
  expect(trace[0].path.write).toBeUndefined()
  expect(trace[2].path.write).toEqual({name:'a0',value:2})
  expect(trace.filter(r=>r.path.branch!==undefined).map(r=>r.path.branch)).toEqual([false,false,true])
  expect(trace.find(r=>r.path.op==='add')?.path).toMatchObject({alu:2,write:{value:2}})
  expect(trace.at(-2)?.path.memory).toMatchObject({name:'OUT',value:3})
  expect(trace.at(-1)?.path).toEqual({op:'ecall',reads:[]})
  expect(b.sourceLines[trace.at(-1)!.line-1]).toBe(0)
})
