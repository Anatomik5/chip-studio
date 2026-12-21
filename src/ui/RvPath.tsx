import type {CpuReading} from '../types/netlist'
import {useLang} from './lang'
import './rvPath.css'

export default function RvPath({reading:r,line}:{reading:CpuReading;line?:number}){
  const {t}=useLang()
  const {reads,alu,memory,write,target,branch,op}=r.path
  const waiting=r.remaining>0
  const output=memory?.name==='OUT'
  const load=memory&&!memory.store
  const ram=memory&&!output
  const jumping=target!==undefined
  const cells=[
    ['pc','PC',String(r.pc)],
    ['rom','ROM','0x'+r.pc.toString(16).padStart(3,'0')],
    ['decode',t('Декодер','Decoder'),op.toUpperCase()],
    ['ram',ram?memory.name:'RAM',ram?(waiting?'… '+r.remaining:(memory.store?'→ ':'← ')+memory.address):''],
    ['alu',t('АЛУ','ALU'),alu===undefined?'':String(alu)],
    ['registers',t('Чтение','Read'),reads.join(' · ')],
    ['out','OUT',output?String(memory.value):''],
    ['write',t('Запись','Write'),write?.name??''],
    ['branch',t('Переход','Control'),jumping?'PC → '+target:''],
  ]
  const paths:[string,unknown][]=[
    ['M106 34H130 M230 34H254',true],
    ['M304 56V84',reads.length],
    ['M254 106H230',reads.length&&alu!==undefined],
    ['M278 56V70H180V84',!reads.length&&alu!==undefined],
    ['M130 106H106',ram],
    ['M150 128V142H56V156',output],
    ['M180 128V156',write&&!load&&!jumping],
    ['M82 128V149H146V156',load&&write],
    ['M304 128V156',branch!==undefined],
    ['M208 128V141H272V156',jumping&&alu!==undefined],
    ['M348 56H360V178H354',jumping&&alu===undefined&&branch===undefined],
    ['M254 178H230',jumping&&write],
  ]
  return <section className="rv-path" data-testid="rv-path">
    <div><b data-testid="rv-source">{line?'main.c · '+line:t('Обвязка','Wrapper')}</b>
      <span>{t('Такт','Cycle')} {r.cycle}</span></div>
    <svg viewBox="0 0 366 207" role="img" aria-label={t('Путь данных RV32I','RV32I datapath')}>
      {paths.map(([d,on])=><path key={d} d={d} data-on={!!on}/>)}
      {cells.map(([id,title,value],i)=><g key={id} transform={'translate('+(6+i%3*124)+' '+(12+72*Math.floor(i/3))+')'}
        data-testid={'rv-'+id} data-on={!!value} data-wait={id==='ram'&&waiting}>
        <rect width="100" height="44" rx="7"/>
        <text x="50" y={value?17:27}>{title}</text>
        <text x="50" y="35" className="rv-value">{value}</text>
      </g>)}
    </svg>
    <code>{r.command}</code>
    <div className="rv-detail">{write?write.name+' ← '+write.value:
      branch!==undefined?(branch?t('Условие выполнено','Branch taken'):t('Условие ложно','Branch not taken')):
      output?'OUT ← '+memory.value:waiting?t('Ожидание памяти','Waiting for RAM'):
      r.stop==='halt'?t('Остановка','Halted'):t('До фронта такта','Before clock edge')}</div>
  </section>
}
