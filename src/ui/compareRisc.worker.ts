import { compareRisc } from '../engine/riscDesign'
import {checkInstruction} from '../engine/instructionLab'
import {fiveStage} from '../engine/fiveStage'
import {policies} from '../engine/cache'
import {benchmark} from '../engine/performance'
import type { CacheConfig,RiscDesign,InstructionDraft } from '../types/netlist'

self.onmessage = ({ data }: MessageEvent<RiscDesign | {benchmark:RiscDesign;memory:CacheConfig} | {draft:InstructionDraft} | {pipeline:RiscDesign;hex:string;cache?:CacheConfig;branches?:boolean}>) => {
  if('benchmark' in data){
    try { for(const row of benchmark(data.benchmark,data.memory)) self.postMessage(row) }
    catch(e){ self.postMessage(String(e)) }
    return
  }
  if('pipeline' in data) {
    try {
      if(data.branches){
        self.postMessage([false,true].map(dynamic=>[true,false].map(forward=>fiveStage(data.pipeline,data,forward,data.cache,dynamic))))
        return
      }
      const options=data.cache?.ways===2?policies.map(policy=>({...data.cache!,policy})):[data.cache]
      self.postMessage(options.map(cache=>[true,false].map(forward=>fiveStage(data.pipeline,data,forward,cache))))
    }
    catch(e){ self.postMessage(String(e)) }
  } else self.postMessage('rules' in data ? compareRisc(data) : checkInstruction(data.draft))
}
