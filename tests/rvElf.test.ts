import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {importRvElf} from '../src/engine/rvElf'
import {assemble} from '../src/engine/rv32'
import {compile} from '../src/engine/compile'
import {CpuRun,designCpu} from '../src/engine/cpuLab'
import {projects} from '../src/library'

const bytes=()=>Uint8Array.from(readFileSync('examples/riscv/sum.elf')).buffer
it('runs Clang output through the Verilog lab with RAM stalls',()=>{
  const data=bytes(),image=importRvElf(data)
  if('error' in image)throw Error(image.error.en)
  const v=new DataView(data)
  expect(assemble(image.program).words).toEqual(Array.from({length:17},(_,i)=>v.getUint32(4096+4*i,true)))
  for(const input of [0,5,10]){
    const source=designCpu(projects.find(p=>p.id==='riscv')!.source,{rom:64,ram:64,leds:8,input,program:image.program,mhz:50,ramNs:60})
    const core=new CpuRun(compile(source).netlist!,image.program)
    while(!core.stop&&core.cycle<1000)core.step()
    expect(core.stop).toBe('halt')
    expect(core.reading().output).toBe(input*(input+1)/2)
    expect(core.reading().registers[2]).toBe(256)
  }
})
it('rejects invalid headers, incompatible images and unsupported instructions',()=>{
  for(const length of [0,51,60,4100])expect(importRvElf(bytes().slice(0,length))).toHaveProperty('error')
  for(const [offset,value] of [[0,0],[18,62],[24,4],[36,1],[52,2],[56,0xffffffff],[68,1028],[76,7],[4096,0x02000033]]){
    const data=bytes()
    new DataView(data).setUint32(offset,value,true)
    expect(importRvElf(data),String(offset)).toHaveProperty('error')
  }
})
