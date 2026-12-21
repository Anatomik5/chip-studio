import { useComplete, useCourse } from './courseProgress'
import { useEffect, useMemo, useRef, useState } from 'react'
import { aluOps, aluTests, buildAlu, truthTable } from '../../engine/aluLab'
import type { AdderDesign, AdderGate } from '../../types/netlist'
import { useLang } from '../lang'
import './aluChapter.css'

export default function AluChapter({ close, open, next }: { close(): void; open(source: string, tests: string): void; next(gates: AdderDesign): void }) {
  const { t } = useLang()
  const { course, patch } = useCourse()
  const modal = useRef<HTMLDialogElement>(null)
  const [{ gates, stage }, update] = useState(course.alu)
  const [a, setA] = useState(7), [b, setB] = useState(1), [op, setOp] = useState(0)
  const [answer, choose] = useState('')
  useComplete('alu', answer === 'signed')
  const titles = [t('Полусумматор', 'Half adder'), t('Полный сумматор', 'Full adder'),
    t('Четыре разряда', 'Four bits'), t('Флаги ALU', 'ALU flags')]
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  useEffect(() => patch({alu:{gates,stage}}), [patch,gates,stage])
  const rows = useMemo(() => truthTable(gates, stage > 0), [gates, stage])
  const alu = useMemo(() => stage >= 2 ? buildAlu(gates) : undefined, [gates, stage])
  const current = alu?.inspect(a, b, op)
  const passed = rows.filter(r => r.pass).length
  const ready = passed === rows.length
  const inputs = [['P','A','B'], ['G','A','B'], ['S','P','Cin'], ['H','P','Cin'], ['Cout','G','H']]
  function move(n: number) {
    update({ gates, stage: n })
    choose('')
    setA(7); setB(1); setOp(0)
  }
  function example(x: number, y: number, operation: number) { setA(x); setB(y); setOp(operation) }
  const descriptions = {
    C: t('Перенос. При SUB единица означает, что заём не нужен.', 'Carry. For SUB, one means no borrow.'),
    V: t('Знаковый результат вне диапазона от −8 до 7.', 'Signed result outside −8 through 7.'),
    N: t('Старший бит равен единице.', 'Top bit is one.'),
    Z: t('Все биты результата равны нулю.', 'All result bits are zero.'),
  }
  return <dialog className="alu-course" ref={modal} onCancel={close} aria-labelledby="alu-heading">
    <header><h2 id="alu-heading">{t('Глава 2 · Своя ALU', 'Chapter 2 · Build an ALU')}</h2>
      <button onClick={close} aria-label={t('Закрыть', 'Close')}>×</button></header>
    <nav>{titles.map((title,i) => <button key={i} aria-current={stage === i ? 'step' : undefined}
      disabled={i > stage} onClick={() => move(i)}>{i+1} · {title}</button>)}</nav>
    <div className="alu-columns" key={stage}>
      {stage < 2 ? <>
        <section>
          <h3>{stage ? t('Добавьте входной перенос', 'Include the incoming carry') : t('Сложите два бита', 'Add two bits')}</h3>
          <p>{stage ? t('К сумме P прибавьте перенос Cin из соседнего разряда. Перенос на выходе возникает при сложении A и B (G) или при сложении P и Cin (H).', 'Add carry Cin from the adjacent bit to P. A carry may come from adding A and B (G) or from adding P and Cin (H).')
            : t('Для 1 + 1 нужны два бита. Младший бит P хранит сумму, старший G переносит единицу в соседний разряд. Подберите элементы, чтобы совпали все строки.', '1 + 1 takes two bits. P holds the low sum bit. G carries one into the next position. Choose gates to match every row.')}</p>
          <div className="alu-gates">{inputs.slice(0, stage ? 5 : 2).map(([out,x,y],i) =>
            <label key={i}><b>{out}</b> = {x}
              <select aria-label={out} data-testid={'gate-' + i} disabled={stage === 1 && i < 2} value={gates[i]} onChange={e => {
                const copy: AdderDesign = [...gates]
                copy[i] = e.target.value as AdderGate
                update({ gates: copy, stage })
              }}>{['AND','OR','XOR'].map(g => <option key={g}>{g}</option>)}</select>{y}</label>)}</div>
          <details><summary>{t('Как работают элементы?', 'How do gates work?')}</summary>
            {t('AND даёт 1, когда оба входа равны 1. OR — когда хотя бы один равен 1. XOR — когда входы различаются.', 'AND needs two ones. OR needs at least one. XOR needs different inputs.')}</details>
        </section>
        <section><h3>{t('Таблица истинности', 'Truth table')} · {passed}/{rows.length}</h3>
          <p>{t('Слева в каждой паре перенос, справа сумма.', 'Each pair shows carry first, then sum.')}</p>
          <table><thead><tr><th>A</th><th>B</th>{stage === 1 && <th>Cin</th>}<th>{stage ? 'Cout S' : 'G P'}</th><th>{t('Цель', 'Target')}</th></tr></thead>
          <tbody>{rows.map((r,i) => <tr key={i} data-pass={r.pass}><td>{r.a}</td><td>{r.b}</td>{stage === 1 && <td>{r.cin}</td>}
            <td>{r.carry}{r.sum}</td><td>{r.target} {r.pass ? '✓' : '×'}</td></tr>)}</tbody></table>
          <div role="status">{ready ? t('Все комбинации совпали.', 'All combinations match.') : t('Исправьте строки с ×, изменив элементы слева.', 'Adjust gates to fix rows marked ×.')}</div>
          <button className="primary" data-testid="alu-next" disabled={!ready} onClick={() => move(stage+1)}>{titles[stage+1]} →</button>
        </section>
      </> : current && <>
        <section>
          <h3>{t('Входы и операция', 'Inputs and operation')}</h3>
          <p>{stage === 2 ? t('Четыре копии вашего сумматора образуют цепочку. Начните справа с бита 0. Выход Cout становится входом Cin слева.', 'Four copies of your adder form a chain. Start with bit 0 on the right. Cout feeds Cin to its left.')
            : t('В дополнительном коде старший бит имеет вес −8. Одни и те же четыре бита можно прочесть как 15 или −1.', 'In two’s complement the top bit has weight −8. The same four ones can mean 15 or −1.')}</p>
          <div className="row">
            <label>A <select data-testid="alu-a" value={a} onChange={e => setA(+e.target.value)}>{Array.from({ length: 16 },(_,i) => <option key={i}>{i}</option>)}</select></label>
            <select aria-label={t('Операция', 'Operation')} data-testid="alu-op" value={op} onChange={e => setOp(+e.target.value)}>
              {aluOps.map((name,i) => <option key={i} value={i}>{name}</option>)}</select>
            <label>B <select data-testid="alu-b" value={b} onChange={e => setB(+e.target.value)}>{Array.from({ length: 16 },(_,i) => <option key={i}>{i}</option>)}</select></label>
          </div>
          <div className="row"><button onClick={() => example(15,1,0)}>15 + 1</button><button onClick={() => example(7,1,0)}>7 + 1</button><button onClick={() => example(0,1,1)}>0 − 1</button></div>
          <div className="alu-trace">
            {current.cells.length > 0 && <div className="alu-cells">{current.cells.map(cell =>
              <div key={cell.i}><small>bit {cell.i}</small><div>{cell.a} + {cell.rhs}</div><span>Cin {cell.cin}</span>
                <b data-on={cell.carry}>← {cell.carry}</b><strong>{cell.sum}</strong></div>)}</div>}
            <output data-testid="alu-result">{current.bits} · {current.y}</output>
            <div>{t('Со знаком', 'Signed')} · {current.signed[0]} {aluOps[op]} {current.signed[1]} → {current.signed[2]}</div>
          </div>
          <p>{op === 1 ? t('Для A − B инвертируем четыре бита B и подаём 1 на первый Cin.', 'For A − B invert the four bits of B and start with Cin = 1.')
            : op > 1 ? t('Логика действует на каждой паре битов отдельно. C и V сброшены.', 'Logic acts on each bit pair independently. C and V are cleared.')
            : t('Стрелки показывают выходной перенос каждого разряда.', 'Arrows show the outgoing carry of each bit.')}</p>
        </section>
        <section><h3>{t('Флаги результата', 'Result flags')}</h3>
          {(Object.keys(descriptions) as (keyof typeof descriptions)[]).map(flag =>
            <div className="alu-flag" key={flag}><code data-on={current.flags[flag]}>{flag} {current.flags[flag]}</code>{descriptions[flag]}</div>)}
          <div className="alu-task">
            <b>{stage === 2 ? t('Сложите два числа так, чтобы появились перенос и нулевой результат.', 'Find an addition with carry and a zero result.')
              : t('При 7 + 1 получается 1000. Почему V = 1, а C = 0?', '7 + 1 gives 1000. Why is V = 1 while C = 0?')}</b>
            {stage === 2 ? <button className="primary" data-testid="alu-next" disabled={op !== 0 || !current.flags.C || !current.flags.Z} onClick={() => move(3)}>{titles[3]} →</button>
              : <>
                <button onClick={() => choose('carry')}>{t('Нужен пятый бит для числа 8 без знака.', 'Unsigned 8 needs a fifth bit.')}</button>
                <button data-testid="alu-answer" onClick={() => choose('signed')}>{t('8 помещается без знака, но превышает +7.', '8 fits unsigned but exceeds +7.')}</button>
                {answer && <p role="status">{answer === 'signed' ? t('Верно. В четырёх битах 1000 со знаком означает −8.', 'Correct. Signed 1000 means −8 in four bits.') : t('Без знака доступны числа от 0 до 15. Попробуйте ещё раз.', 'Unsigned values range from 0 to 15. Try again.')}</p>}
                {answer === 'signed' && alu && <button className="primary" data-testid="alu-open" onClick={() => open(alu.source, aluTests())}>{t('Открыть Verilog и тесты в IDE', 'Open Verilog and tests in IDE')} →</button>}
                {answer === 'signed' && <button data-testid="alu-memory" onClick={() => next(gates)}>{t('Глава 3 · Память и регистры','Chapter 3 · Memory and registers')} →</button>}
              </>}
          </div>
        </section>
      </>}
    </div>
  </dialog>
}
