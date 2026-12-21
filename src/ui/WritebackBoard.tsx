import type { RiscActivity, RiscRule, Writeback } from '../types/netlist'
import { defaultWriteback } from '../engine/riscDesign'
import { useLang } from './lang'
import './writeback.css'

export function WritebackSummary({rule}:{rule:RiscRule}) {
  const {t}=useLang()
  const w=rule.writeback??defaultWriteback
  const label={alu:t('АЛУ','ALU'),a:'ra',b:rule.operandB==='imm'?'imm':'rb',ram:'RAM[ra]'}
  return <code>{w.destination==='rd'?'rd':'RAM[ra]'} ← {label[w.source]}
    {w.when!=='always' && ' · '+label.alu+(w.when==='zero'?' = 0':' ≠ 0')}</code>
}

export default function WritebackBoard({rule,activity,address,rd,change}:{
  rule:RiscRule; activity?:RiscActivity; address:number; rd:number; change(value?:Writeback):void
}) {
  const {t}=useLang()
  const config=rule.writeback??defaultWriteback
  const {source,destination,when}=config
  const memory=activity?'RAM['+address+']':'RAM[ra]'
  const inputs=[
    ['alu',t('АЛУ','ALU'),activity?.alu],
    ['a',activity?'r'+activity.ra:'ra',activity?.a],
    ['b',rule.operandB==='imm'?'imm':activity?'r'+activity.rb:'rb',activity?.operandB],
    ['ram',memory,activity?.memory],
  ] as const
  const outputs=[
    ['rd',activity?'r'+rd:'rd',activity?.old],
    ['ram',memory,activity?.memory],
  ] as const
  return <div className="wb">
    <strong>{rule.name} · {t('Запись результата','Writeback')}</strong>
    <p>{t('Слева выберите данные, справа — куда их записать. Мультиплексор (MUX) пропускает один из четырёх входов.','Choose data on the left and its destination on the right. The multiplexer (MUX) passes one of four inputs.')}</p>
    <div className="wb-board">
      <svg viewBox="0 0 600 400" preserveAspectRatio="none" aria-hidden="true">
        {inputs.map(([id],i)=><path key={id} d={'M150 '+(50+i*100)+'H'+(i===0||i===3?224:188)+'V'+(155+i*30)+'H255'} data-live={id===source}/>)}
        <path d="M345 200H410" data-live={activity?.enabled}/>
        {outputs.map(([id],i)=><path key={id} d={'M410 200V'+(100+i*200)+'H450'} data-live={id===destination&&activity?.enabled}/>)}
        <path d="M300 70V120" data-live={activity?.enabled}/>
      </svg>
      {inputs.map(([id,label,value],i)=><button key={id} style={{gridColumn:1,gridRow:i+1}} data-testid={'wb-src-'+id}
        aria-pressed={source===id} onClick={()=>change({...config,source:id})}>
        <span>{id==='a'?'A · ':id==='b'?'B · ':''}{label}</span><b>{value??'—'}</b>
      </button>)}
      <div className="wb-gate">{!activity?'—':activity.enabled?t('Запись','Write'):t('Пропуск','Hold')}</div>
      <div className="wb-mux">MUX<b>{activity?.selected??'—'}</b></div>
      {outputs.map(([id,label,value],i)=><button key={id} style={{gridColumn:3,gridRow:(1+2*i)+' / span 2'}} data-testid={'wb-dst-'+id}
        aria-pressed={destination===id} onClick={()=>change({...config,destination:id})}>
        <span>{label}</span><b>{value??'—'}</b>
        {activity?.enabled && destination===id && <b>→ {activity.selected}</b>}
      </button>)}
    </div>
    <small>{t('Справа показаны значения до фронта и ожидаемая запись. Адрес RAM — младшие 6 бит ra (0–63).','Destinations show the value before the edge and the pending write. RAM uses the low 6 bits of ra (0–63).')}</small>
    {source==='ram'&&destination==='ram'&&<p>{t('Чтение и запись по одному адресу сохранят значение памяти.','Reading and writing the same address preserves the memory value.')}</p>}
    <label>{t('Когда разрешить запись','Write condition')}
      <select data-testid="wb-when" value={when} onChange={e=>change({...config,when:e.target.value as Writeback['when']})}>
        <option value="always">{t('Всегда','Always')}</option>
        <option value="zero">{t('Если результат АЛУ равен нулю','When ALU result is zero')}</option>
        <option value="nonzero">{t('Если результат АЛУ не равен нулю','When ALU result is nonzero')}</option>
      </select>
    </label>
    <div className="dp-line"><WritebackSummary rule={rule}/><button onClick={()=>change()}>{t('Сбросить связи','Reset routing')}</button></div>
  </div>
}
