import type { CacheConfig, PipelineCycle, RiscDesign, RiscRule } from '../types/netlist'
import {cacheRTL} from './cache'
import {compile} from './compile'
import {CircuitSimulator,readSignal} from './simulator'
import {joinFiles} from './files'
import {decode,validShape} from './riscDesign'
import {stageWires,usedSignals} from './aluRouting'

// Derive read masks for the three possible register sources, including
// destination feedback. An immediate occupies no register read port.
function reads(r:RiscRule) {
  if(r.action!=='alu') return ['out','load'].includes(r.action)?1:['beq','bne','store'].includes(r.action)?3:0
  const used=r.stages?usedSignals(r.stages):r.microcode?new Set(r.microcode.flatMap(s=>[s.left,s.right])):new Set(['A','B',r.combine?'D':''])
  const wb=r.writeback
  return (used.has('A')||wb?.source==='a'||wb?.source==='ram'||wb?.destination==='ram'?1:0)
    + ((used.has('B')||wb?.source==='b')&&r.operandB!=='imm'?2:0)+(used.has('D')?4:0)
}

function generate(d:RiscDesign,forward:boolean,cache?:CacheConfig,dynamic=false) {
  const isBranch=(word:string)=>d.rules.filter(r=>r.action==='beq'||r.action==='bne')
    .map(r=>"("+word+" == 8'd"+r.opcode+")").join(' || ')||"1'b0"
  const w=d.width,bus='['+(w-1)+':0]',hi=Math.log2(d.registers)-1,idx='['+hi+':0]'
  const ports=['ra','rb','rd']
  const hierarchy=cacheRTL(cache,bus)
  const inputs=ports.map((p,i)=>{
    const lo=[16,12,20][i],slice='['+(lo+hi)+':'+lo+']'
    return `  ${i===2?'':'wire '+idx+' '+p+' = instr'+slice+';'}
  wire ${idx} id_${p} = id_word${slice};
  wire wait_${p} = id_valid && mask[${i}] && (id_${p} != 0) &&
    ((ex_we && (rd == id_${p})${forward?' && (mux_sel == 3)':''})${forward?'':' || (mem_we && (mem_rd == id_'+p+'))'});
  wire mem_${p}_hit = ${forward?1:0} && mem_we && (mem_rd == ${p}) && (${p} != 0);
  wire wb_${p}_hit = ${forward?1:0} && wb_we && (wb_rd == ${p}) && (${p} != 0) && !mem_${p}_hit;
  wire ${bus} ${['a','b','old_dest'][i]} = (${p} == 0) ? ${w}'d0 :
      mem_${p}_hit ? mem_data : wb_${p}_hit ? wb_data : regs[${p}];`
  }).join('\n')
  // Register indices must be declared before the interlock expressions.
  return `module pipeline_core(input clk, input reset, output reg ${bus} out,
  output halted, output reg fault, output reg [3:0] micro_signals);
  reg [31:0] rom [0:63];
  reg ${bus} regs [0:${d.registers-1}];
  reg ${bus} ram [0:63];
  initial $readmemh("program.hex", rom);
  initial $readmemh("data.hex", ram);
  initial $readmemh("regs.hex", regs);
  reg [6:0] fetch_pc, id_pc, pc, mem_pc, wb_pc;
  reg [31:0] id_word, instr;
  reg id_valid, valid, mem_valid, wb_valid, stopped;
  reg mem_we, mem_store, mem_load, mem_out, wb_we, wb_out;
  reg ${idx} mem_rd, wb_rd;
  reg ${bus} mem_data, wb_data;
  reg [5:0] mem_address;
  reg [2:0] mask;
  reg write_reg, write_ram, write_out, jump, stop_ex, bad_ex;
  reg [1:0] mux_sel, condition, micro_pc;
  reg use_imm, alu_mode, hold_pc;
  reg ${bus} result, temp;
  wire ${bus} micro_zero = ${w}'d0;
  wire ${bus} alu_zero = ${w}'d0;
  wire [7:0] opcode = instr[31:24];
  wire ${idx} rd = instr[${20+hi}:20];
  wire enabled = valid && !stop_ex && !hold_pc &&
     ((condition == 1) ? (result == 0) : (condition == 2) ? (result != 0) : 1'b1);
  wire ex_we = enabled && write_reg && (rd != 0);
  ${inputs}
  wire [5:0] address = alu_mode ? a[5:0] : a[5:0] + instr[5:0];
  wire ${bus} imm = {{${w-12}{instr[11]}}, instr[11:0]};
  wire ${bus} input_b = use_imm ? imm : b;
  wire ${bus} ex_data = (write_out || mux_sel == 1) ? a : (mux_sel == 2) ? input_b : result;
  ${hierarchy.wires}
  // Carry the actual IF decision to EX, even if an older branch trains the same slot.
  wire [31:0] fetched = rom[fetch_pc[5:0]];
  reg [1:0] id_prediction, ex_prediction;
  wire resolving = valid && !stop_ex && !mem_wait && (${isBranch('opcode')});
  ${dynamic?`reg [1:0] history [0:15];
  reg [15:0] trained;
  wire [15:0] slot_bit = 16'd1 << pc[3:0];
  wire [1:0] counter = ((trained & slot_bit) != 0) ? history[pc[3:0]] : 2'd1;
  wire [1:0] updated = jump ? ((counter == 3) ? counter : counter + 2'd1) :
                              ((counter == 0) ? counter : counter - 2'd1);
  wire [1:0] prediction = ((trained & (16'd1 << fetch_pc[3:0])) != 0) ? history[fetch_pc[3:0]] : 2'd1;
  wire predict_jump = !fetch_pc[6] && prediction[1] && (${isBranch('fetched[31:24]')});`:
  `wire [1:0] counter = 0;
  wire [1:0] updated = 0;
  wire [1:0] prediction = 0;
  wire predict_jump = 0;`}
  wire [6:0] correct_pc = jump ? instr[6:0] : pc + 7'd1;
  wire redirect = resolving && (jump != ex_prediction[1]);
  wire stall = !redirect && !stop_ex && !hold_pc && (wait_ra || wait_rb || wait_rd);
  assign halted = stopped && !mem_valid && !wb_valid;
${d.rules.map(r=>stageWires(r,w)).join('\n')}
  always @(*) begin
    case (id_word[31:24])
${d.rules.map(r=>"      8'd"+r.opcode+": mask = 3'd"+reads(r)+";").join('\n')}
      default: mask = 0;
    endcase
  end
  always @(*) begin
    hold_pc = 0; micro_signals = 0; use_imm = 0; alu_mode = 0;
    mux_sel = 0; condition = 0; jump = 0;
    write_reg = 0; write_ram = 0; write_out = 0;
    stop_ex = 0; bad_ex = 0; result = 0;
    if (valid) begin
      case (opcode)
${d.rules.map(r=>decode(r,w,true)).join('\n')}
        default: begin stop_ex = 1; bad_ex = 1; end
      endcase
      if (pc[6]) begin stop_ex = 1; bad_ex = 1; end
    end
  end
  always @(posedge clk) begin
    if (reset) begin
      fetch_pc <= 0; id_valid <= 0; valid <= 0; mem_valid <= 0; wb_valid <= 0;
      mem_we <= 0; mem_store <= 0; wb_we <= 0; wb_out <= 0; mem_out <= 0;
      stopped <= 0; fault <= 0; out <= 0; micro_pc <= 0; temp <= 0;
      id_prediction <= 0; ex_prediction <= 0;
      ${dynamic?'trained <= 0;':''}
      ${hierarchy.reset}
    end else begin
      if (wb_we) regs[wb_rd] <= wb_data;
      if (wb_out) out <= wb_data;
      if (mem_wait) begin
        wb_valid <= 0; wb_we <= 0; wb_out <= 0;
        ${cache?"elapsed <= elapsed + 7'd1;":""}
      end else begin
${hierarchy.tick}
      if (mem_store) ram[mem_address] <= mem_value;
      wb_valid <= mem_valid; wb_pc <= mem_pc; wb_rd <= mem_rd;
      wb_we <= mem_we; wb_out <= mem_out; wb_data <= mem_value;
      mem_valid <= valid && !stop_ex && !hold_pc;
      mem_pc <= pc; mem_rd <= rd; mem_we <= ex_we;
      mem_load <= (mux_sel == 3); mem_store <= enabled && write_ram;
      mem_address <= address; mem_data <= ex_data; mem_out <= enabled && write_out;
      if (stop_ex) begin
        stopped <= 1; fault <= bad_ex; valid <= 0; id_valid <= 0;
      end else if (hold_pc) begin
        micro_pc <= micro_pc + 2'd1; temp <= result;
      end else if (!stopped) begin
        micro_pc <= 0;
        ${dynamic?`if (resolving) begin
          history[pc[3:0]] <= updated;
          trained <= trained | slot_bit;
        end`:''}
        if (redirect) begin
          fetch_pc <= correct_pc; valid <= 0; id_valid <= 0;
        end else if (stall) valid <= 0;
        else begin
          valid <= id_valid; instr <= id_word; pc <= id_pc;
          id_valid <= 1; id_pc <= fetch_pc; id_word <= fetched;
          id_prediction <= prediction; ex_prediction <= id_prediction;
          fetch_pc <= predict_jump ? fetched[6:0] : fetch_pc + 7'd1;
        end
      end
      end
    end
  end
endmodule`
}

export function fiveStage(d:RiscDesign,program:{hex:string},forward:boolean,cache?:CacheConfig,dynamic=false) {
  if(!validShape(d)||!/^([\da-f]{8}\n){63}[\da-f]{8}$/i.test(program.hex)) throw Error('Invalid pipeline input')
  const source=joinFiles([{name:'pipeline.v',text:generate(d,forward,cache,dynamic),off:false},
    {name:'program.hex',text:program.hex,off:false},
    ...[64,d.registers].map((n,i)=>({name:i?'regs.hex':'data.hex',text:Array(n).fill('0').join('\n'),off:false}))],'pipeline_core')
  const built=compile(source)
  if(!built.ok||!built.netlist) throw Error(built.diagnostics.map(p=>p.message.en).join('\n'))
  const net=built.netlist,sim=new CircuitSimulator(net)
  // Match the exported testbench, including nonzero replacement seeds.
  sim.setInput('reset',1n)
  sim.step()
  sim.setInput('reset',0n)
  const cycles:PipelineCycle[]=[]
  let state=sim.state()
  const read=(key:string)=>Number(readSignal(net,state,key))
  for(let n=0;n<1500&&!read('halted');n++){
    const stall:number[]=[],bypass:PipelineCycle['bypass']=[]
    const waiting=!!read('mem_wait')
    const mask=read('valid')?reads(d.rules.find(r=>r.opcode===read('opcode'))??{action:'halt',opcode:0,name:''}):0
    for(const [i,p] of ['ra','rb','rd'].entries()){
      if(!waiting&&read('stall')&&read('wait_'+p)) stall.push(read('id_'+p))
      const from=read('mem_'+p+'_hit')?'MEM':read('wb_'+p+'_hit')?'WB':null
      if(!waiting && from && (mask&(1<<i)) && !bypass.some(b=>b.register===read(p)))
        bypass.push({from,register:read(p),value:read(from==='MEM'?'mem_data':'wb_data')})
    }
    cycles.push({cycle:n+1,pcs:[read('stopped')?null:read('fetch_pc'),read('id_valid')?read('id_pc'):null,
      read('valid')?read('pc'):null,read('mem_valid')?read('mem_pc'):null,read('wb_valid')?read('wb_pc'):null],
      stall:[...new Set(stall)],bypass,flush:!!read('redirect'),stop:!waiting&&!!read('stop_ex'),
      branch:read('resolving')?{slot:read('pc')%16,predicted:read('ex_prediction')>=2,taken:!!read('jump'),
        fetched:read('ex_prediction'),before:read('counter'),after:read('updated'),next:read('correct_pc')}:undefined,
      hold:!waiting&&!!read('hold_pc'),micro:read('micro_pc'),out:read('out'),
      access:cache&&read('request')?{address:read('mem_address'),store:!!read('mem_store'),
        sets:cache.ways===2?['l1','l2'].slice(0,read('mem_store')||!read('l1_hit')?2:1).map(id=>{
          const way=read(id+'_way')
          const tags=[0,1].map(n=>read(id+'_v'+n)?read(id+'_tag'+n):null)
          return {level:id.toUpperCase(),index:read(id+'_set'),way,tags,evicted:read(id+'_evict')?tags[way]??undefined:undefined}
        }):undefined,
        level:read('mem_store')?'RAM':read('l1_hit')?'L1':read('l2_hit')?'L2':'RAM',
        elapsed:read('elapsed')+1,latency:read('latency')}:undefined,
      write:read('wb_we')?{register:read('wb_rd'),value:read('wb_data')}:undefined,
      memory:!waiting&&read('mem_valid')&&(read('mem_store')||read('mem_load'))?
        {address:read('mem_address'),value:read('mem_value'),store:!!read('mem_store')}:undefined})
    state=sim.step()
  }
  const done=!!read('halted')&&!read('fault'),out=read('out')
  const tests=done?'test Pipeline\nreset=1\nclock\nreset=0\nclock '+cycles.length+'\nexpect halted=1 fault=0 out='+(d.expectedOut??out)+'\n':''
  const accesses=cycles.flatMap(c=>c.access?.elapsed===1?[c.access]:[])
  const stats={wait:cycles.filter(c=>c.access&&!c.memory).length,writes:accesses.filter(a=>a.store).length,
    hits:['L1','L2','RAM'].map(level=>accesses.filter(a=>!a.store&&a.level===level).length)}
  const branches=cycles.filter(c=>c.branch)
  const misses=branches.filter(c=>c.flush).length
  const prediction={total:branches.length,misses,accuracy:branches.length?Math.round(100*(1-misses/branches.length)):undefined}
  return {source,cycles,out,done,tests,stats,prediction,fault:!!read('fault'),regs:Array.from({length:d.registers},(_,i)=>read('regs['+i+']')),
    ram:state.memories[net.signals.ram?.node]?.map(Number)}
}
