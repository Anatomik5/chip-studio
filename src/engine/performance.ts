import type {BenchmarkCore,BenchmarkRow,CacheConfig,RiscDesign} from '../types/netlist'
import {buildRisc,executionModes} from './riscDesign'
import {fiveStage} from './fiveStage'
import {policies} from './cache'

export const profiles:BenchmarkCore[]=[...executionModes,'plain','forward','predict','direct',...policies]
export const defaultMemory:CacheConfig={lines:4,l1:1,l2:3,ram:8}

// Use the same binary for every pipeline. Emit a summary immediately after
// each run so the UI can report progress and cancel without retaining traces.
export function* benchmark(design:RiscDesign,cache=defaultMemory):Generator<BenchmarkRow> {
  const reference=buildRisc({...design,execution:'single'})
  if(!reference.frames) throw Error(reference.error.en)
  const last=reference.frames.at(-1)!
  const signature=(regs:number[],ram:number[]|undefined,out:number,retired:number)=>
    JSON.stringify([regs,ram,out,retired])
  const expected=last.halted&&!last.fault?signature(last.regs,reference.ram,last.out,last.retired):undefined
  function report(core:BenchmarkCore,cycles:number,retired:number,out:number,regs:number[],ram:number[]|undefined,
    done:boolean,fault:boolean,registers:number,memory:number,branches:number,micro:number):BenchmarkRow {
    const status=fault?'fault':!done?'limit':expected===undefined?'unverified':
      signature(regs,ram,out,retired)!==expected?'mismatch':
      design.expectedOut!==undefined&&out!==design.expectedOut?'unexpected':'ok'
    return {core,status,cycles,retired,out,cpi:done&&retired?cycles/retired:undefined,
      ipc:done&&cycles?retired/cycles:undefined,
      costs:{instructions:retired,registers,memory,branches,micro,other:cycles-retired-registers-memory-branches-micro}}
  }
  for(const execution of executionModes){
    const run=execution==='single'?reference:buildRisc({...design,execution})
    if(!run.frames)throw Error(run.error.en)
    const end=run.frames.at(-1)!
    const elapsed=run.frames.slice(0,-1)
    // Each redirect introduces one empty execution slot in the two-stage core.
    const bubbles=execution==='pipeline'?elapsed.filter((f,i)=>i>0&&!f.valid).length:0
    yield report(execution,end.cycle,end.retired,end.out,end.regs,run.ram,end.halted&&!end.fault,end.fault,
      0,0,bubbles,elapsed.filter(f=>f.activity.micro.save).length)
  }
  for(const core of ['plain','forward','predict','direct',...policies] as const){
    const memory=core==='direct'?{...cache,ways:1 as const}:
      core==='plain'||core==='forward'||core==='predict'?undefined:{...cache,ways:2 as const,policy:core}
    const run=fiveStage(design,reference,core!=='plain',memory,core!=='plain'&&core!=='forward')
    const trace=run.cycles
    const retired=trace.filter(f=>f.pcs[4]!==null).length
    // Count actual empty EX slots after redirection. A memory wait can
    // stretch a bubble, but that clock is already charged to memory.
    let recovery=0,branches=0
    for(const f of trace){
      if(recovery && !(f.access&&!f.memory)){branches++;recovery--}
      if(f.flush)recovery=2
    }
    const stalls=trace.filter(f=>f.stall.length).length
    const micro=trace.filter(f=>f.hold).length
    yield report(core,trace.length,retired,run.out,run.regs,run.ram,run.done,run.fault,
      stalls,run.stats.wait,branches,micro)
  }
}
