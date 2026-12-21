import type { CacheConfig, Replacement } from '../types/netlist'
import {seed} from './riscDesign'

export const cacheExample={...seed,name:'Cache',program:`LI r1, 7
ST r1, r0, 0
LD r2, r0, 4
LD r3, r0, 0
LD r4, r0, 0
ADD r5, r3, r4
OUT r5
HALT`}

export const policies:Replacement[]=['LRU','FIFO','Random']
export const replacementExample={...seed,name:'LRU vs FIFO',program:`LI r1, 7
ST r1, r0, 0
LD r2, r0, 2
LD r3, r0, 0
LD r4, r0, 4
LD r5, r0, 0
ADD r6, r3, r5
OUT r6
HALT`}

// Two contiguous banks, one bit of replacement state per set. Prefer
// invalid entries. A hit changes recency but never advances the FIFO.
function associative(id:string,size:number,bus:string,policy:Replacement){
  const sets=size/2,bits=Math.log2(sets),hi=Math.max(0,bits-1)
  const random=policy==='Random'
  const state=random?`reg [7:0] ${id}_rng;`:`reg [${sets-1}:0] ${id}_next;`
  const victim=random?`${id}_rng[0]`:`((${id}_next & ${id}_mask) != 0)`
  const replace=random?
    `if (${id}_evict) ${id}_rng <= {${id}_rng[6:0], ${id}_rng[7] ^ ${id}_rng[5] ^ ${id}_rng[4] ^ ${id}_rng[3]};`:
    `${policy==='FIFO'?'if (!'+id+'_hit) ':''}${id}_next <= ${id}_way ? (${id}_next & ~${id}_mask) : (${id}_next | ${id}_mask);`
  return {
    wires:`  // ${id}: ${sets} sets, two ways, ${policy}
  reg [${size-1}:0] ${id}_valid;
  reg [5:0] ${id}_tags [0:${size-1}];
  reg ${bus} ${id}_words [0:${size-1}];
  ${state}
  wire [${hi}:0] ${id}_set = ${bits?'mem_address['+hi+':0]':"1'b0"};
  wire [${sets-1}:0] ${id}_mask = ${sets}'d1 << ${id}_set;
  wire [${bits}:0] ${id}_other = ${bits+1}'d${sets} + ${id}_set;
  wire ${id}_v0 = ((${id}_valid & (${size}'d1 << ${id}_set)) != 0);
  wire ${id}_v1 = ((${id}_valid & (${size}'d1 << ${id}_other)) != 0);
  wire [5:0] ${id}_tag0 = ${id}_tags[${id}_set];
  wire [5:0] ${id}_tag1 = ${id}_tags[${id}_other];
  wire ${id}_h0 = ${id}_v0 && (${id}_tag0 == mem_address);
  wire ${id}_h1 = ${id}_v1 && (${id}_tag1 == mem_address);
  wire ${id}_hit = ${id}_h0 || ${id}_h1;
  wire ${id}_evict = !${id}_hit && ${id}_v0 && ${id}_v1;
  wire ${id}_way = ${id}_hit ? ${id}_h1 : !${id}_v0 ? 1'b0 : !${id}_v1 ? 1'b1 : ${victim};
  wire [${bits}:0] ${id}_index = ${id}_way ? ${id}_other : ${id}_set;
  wire [${size-1}:0] ${id}_bit = ${size}'d1 << ${id}_index;`,
    reset:id+'_valid <= 0; '+id+(random?"_rng <= 8'd165;":"_next <= 0;"),
    fill:`        ${id}_valid <= ${id}_valid | ${id}_bit;
        ${id}_tags[${id}_index] <= mem_address;
        ${id}_words[${id}_index] <= mem_value;
        ${replace}`
  }
}

// One word per line. A complete address tag makes conflicts explicit in the IDE.
export function cacheRTL(c:CacheConfig|undefined,bus:string) {
  if(!c) return {wires:`  wire mem_wait = 1'b0;
  wire ${bus} mem_value = mem_load ? ram[mem_address] : mem_data;`,reset:'',tick:''}
  const {lines,l1,l2,ram,ways=1,policy='LRU'}=c
  if(![1,2].includes(ways)||!policies.includes(policy)) throw Error('Invalid replacement policy')
  if(![2,4,8].includes(lines)||![l1,l2,ram].every(n=>Number.isInteger(n)&&n>=1&&n<=64)||l1>l2||l2>ram)
    throw Error('Invalid memory configuration')
  const banks=['l1','l2'].map((id,i)=>{
    const size=lines*(i?4:1), hi=Math.log2(size)-1
    if(ways===2) return associative(id,size,bus,policy)
    return {
      wires:`  reg [${size-1}:0] ${id}_valid;
  reg [5:0] ${id}_tags [0:${size-1}];
  reg ${bus} ${id}_words [0:${size-1}];
  wire [${hi}:0] ${id}_index = mem_address[${hi}:0];
  wire [${size-1}:0] ${id}_bit = ${size}'d1 << ${id}_index;
  wire ${id}_hit = ((${id}_valid & ${id}_bit) != 0) && (${id}_tags[${id}_index] == mem_address);`,
      reset:id+'_valid <= 0;',
      fill:`        ${id}_valid <= ${id}_valid | ${id}_bit;
        ${id}_tags[${id}_index] <= mem_address;
        ${id}_words[${id}_index] <= mem_value;`
    }
  })
  return {
    wires:`  // Blocking data cache. Total access times: L1=${l1}, L2=${l2}, RAM=${ram}.
${banks.map(b=>b.wires).join('\n')}
  reg [6:0] elapsed;
  wire request = mem_valid && (mem_load || mem_store);
  wire [6:0] latency = mem_store ? 7'd${ram} : l1_hit ? 7'd${l1} : l2_hit ? 7'd${l2} : 7'd${ram};
  wire mem_wait = request && ((elapsed + 7'd1) < latency);
  wire ${bus} read_word = l1_hit ? l1_words[l1_index] :
      l2_hit ? l2_words[l2_index] : ram[mem_address];
  wire ${bus} mem_value = mem_load ? read_word : mem_data;`,
    reset:'elapsed <= 0; '+banks.map(b=>b.reset).join(' '),
    tick:`      if (request) begin
${banks[0].fill}
        if (mem_store || !l1_hit) begin
${banks[1].fill}
        end
      end
      elapsed <= 0;`
  }
}
