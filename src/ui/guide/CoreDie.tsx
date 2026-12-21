import type { CoreBlock, CorePath } from '../../types/netlist'
import type { assembleCourse } from '../../engine/courseProject'
import { useLang } from '../lang'

type Frame = ReturnType<NonNullable<ReturnType<typeof assembleCourse>['run']>>[number]
const routes: Record<CorePath,string> = {
  fetch:'M180 96H228', latch:'M372 96H420',
  branch:'M492 46V30H108V46', decode:'M492 146V170H300V194',
  operands:'M228 232H180', result:'M180 256H228',
  store:'M372 232H420', load:'M420 256H372',
}
const order: CoreBlock[] = ['pc','rom','control','alu','regs','ram']

export function CoreDie({ frame, block, select }: {
  frame: Frame; block: CoreBlock; select(id: CoreBlock): void
}) {
  const { t } = useLang()
  const { activity: a, phase, pc, halted, fault } = frame
  const names = [t('Адрес','Address'),t('Программа','Program'),t('Управление','Control'),
    t('Вычисления','Arithmetic'),t('Регистры','Registers'),t('Память','Memory')]
  const mode = fault ? 'FAULT' : halted ? 'HALT' : ['FETCH','DECODE','EXEC'][phase]
  const values = ['PC '+pc, fault ? '—' : frame.word, mode,
    a.blocks.includes('alu') ? frame.op+' → '+a.y : 'ALU',
    frame.write ? 'r'+a.rd+' ← '+a.result : 'r3 = '+frame.out,
    a.blocks.includes('ram') ? '['+frame.address+'] '+(frame.store ? '← '+a.a : '→ '+a.result) : 'RAM']
  return <div className="core-die">
    <svg viewBox="0 0 600 340" preserveAspectRatio="none" aria-hidden="true">
      {Object.entries(routes).map(([id,d]) => <path key={id} d={d} data-on={a.paths.includes(id as CorePath)}/>)}
    </svg>
    {order.map((id,i) => <button key={id} data-testid={'die-'+id} aria-pressed={block===id}
      data-active={a.blocks.includes(id)} onClick={() => select(id)}
      style={{left:(6+32*(i%3))+'%',top:i<3?'13.5%':'57%'}}>
      <span>{names[i]}</span><b>{values[i]}</b>
    </button>)}
  </div>
}

export function CoreReadout({frame, block}: {frame:Frame; block:CoreBlock}) {
  const { t } = useLang()
  const {activity:a, pc, phase, address, ram, store, taken} = frame
  const active = a.blocks.includes(block)
  const info = {
    pc:[t('Счётчик команд','Program counter'),t('PC указывает, откуда взять команду. При переходе он получает адрес цели.', 'PC selects the instruction. A taken branch replaces the sequential address.'),
      'PC '+pc+(a.paths.includes('branch') ? ' → '+a.nextPc+(taken?' · JNZ':'') : '')],
    rom:[t('Память команд','Instruction memory'),t('По адресу PC читается одно 10-битное слово. На следующем фронте выборки оно попадёт в IR.', 'PC selects a 10-bit word. The fetch clock edge copies it into IR.'),
      'ROM['+pc+'] = '+(frame.fault?'—':frame.word)],
    control:[t('Блок управления','Control unit'),t('В IR хранится команда. Блок управления разбирает её и разрешает запись результата.', 'IR holds an instruction. Control decodes it and enables writeback.'),
      'IR '+a.ir+(phase===2?' · '+frame.op:'')],
    regs:[t('Регистры','Registers'),t('Четыре быстрые ячейки хранят числа. Значение r3 всегда видно на выходе OUT.', 'Four fast storage cells hold numbers. Register r3 drives OUT.'),
      frame.write ? 'r'+a.rd+' = '+frame.regs[a.rd]+' → '+a.result : 'r3 = '+frame.out],
    alu:[t('Арифметика и логика','Arithmetic and logic'),t('АЛУ получает два числа из регистров. Результат записывается на следующем фронте такта.', 'The ALU takes two register values. Its result is committed at the next clock edge.'),
      active ? frame.op+' ('+a.a+', '+a.b+') → '+a.y : 'ALU · '+frame.width+' bit'],
    ram:[t('Память данных','Data memory'),t('ST сохраняет число из регистра в память. LD читает его обратно в регистр.', 'ST stores a register in memory. LD reads memory into a register.'),
      active ? 'RAM['+address+'] = '+ram[address]+(store?' ← '+a.a:' → r'+a.rd) : 'RAM · 8 × '+frame.width+' bit'],
  }[block]
  return <div className="core-readout">
    <h3>{info[0]}</h3><p>{info[1]}</p><strong>{info[2]}</strong>
    {block==='alu' && active && <code>{a.flags.map((v,i) => 'CVNZ'[i]+'='+v).join('  ')}</code>}
    {block==='alu' && active && frame.op==='ADD' && a.flags[0]===1 &&
      <small>{t('Сумма не помещается. Старший бит ушёл в перенос C, в регистре останутся младшие биты.', 'The sum does not fit. The high bit goes to carry C. The register keeps the low bits.')}</small>}
  </div>
}
