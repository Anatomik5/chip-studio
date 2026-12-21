import { useComplete, useCourse } from './courseProgress'
import { useEffect, useMemo, useRef, useState } from 'react'
import { controlCore } from '../../engine/controlLab'
import type { AdderDesign } from '../../types/netlist'
import { useLang } from '../lang'
import './controlChapter.css'

const demo = 'IN r0\nLI r1, 1\nagain: SUB r0, r1\nJNZ r0, again\nHALT'

export default function ControlChapter({ gates, close, open, simulate, workspace }: {
  workspace(): void
  simulate(source: string, tests: string, n: number): void
  gates: AdderDesign; close(): void; open(source: string, tests: string): void
}) {
  const { t, pick } = useLang()
  const { course, patch } = useCourse()
  const modal = useRef<HTMLDialogElement>(null)
  const [{stage,draft}, save] = useState({stage:course.control.stage,draft:course.control.draft})
  const [cursor, seek] = useState(0)
  const [input, setInput] = useState(course.control.input)
  const [answer, choose] = useState<number>()
  const [assembly, assemble] = useState(draft)
  const [graded, grade] = useState(false)
  const task = stage === 3, dirty = task && draft !== assembly
  const n = task ? input : 2
  const text = task ? assembly : demo
  const core = useMemo(() => controlCore(text,gates), [text,gates])
  const frames = useMemo(() => core.run?.(n) ?? [], [core,n])
  const score = useMemo(() => graded && !dirty ? core.grade?.() : undefined, [core,graded,dirty])
  const firstBranch = frames.findIndex(f => f.phase === 2 && f.op === 'JNZ')
  const index = Math.min(stage === 1 ? 1 : stage === 2 ? Math.max(0,firstBranch) + cursor : cursor, frames.length-1)
  const frame = frames[index], prev = frames[index-1]
  const end = frames.length-1
  const titles = [t('Выборка','Fetch'),t('Декодирование','Decode'),t('Переход','Branch'),t('Свой цикл','Write a loop')]
  const phases = [titles[0],titles[1],t('Исполнение','Execute')]
  const solved = score?.checks.every(c => c.pass)
  useComplete('control', !!solved)
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  useEffect(() => patch({control:{stage,draft,input}}), [patch,stage,draft,input])
  function move(i: number) {
    save({stage:i,draft}); seek(0); choose(undefined); grade(false); assemble(draft)
  }
  function check() { assemble(draft); grade(true); seek(0) }
  function selectN(value: number) { setInput(value); seek(0) }
  const next = <button className="primary" data-testid="ctrl-next" onClick={() => move(stage+1)}>{titles[stage+1]} →</button>
  return <dialog ref={modal} className="alu-course control-course" onCancel={close} aria-labelledby="ctrl-heading">
    <header><h2 id="ctrl-heading">{t('Глава 4 · Управление процессором', 'Chapter 4 · CPU control')}</h2>
      <button onClick={close} aria-label={t('Закрыть','Close')}>×</button></header>
    <nav>{titles.map((title,i) => <button key={i} aria-current={stage === i ? 'step' : undefined} disabled={i>stage} onClick={() => move(i)}>{i+1} · {title}</button>)}</nav>
    <div className="alu-columns">
      <section>
        {stage === 0 && <>
          <h3>{t('Как команда попадает в ядро?', 'How does the core fetch an instruction?')}</h3>
          <p>{t('PC — адрес команды в памяти ROM. На первом фронте ядро копирует её в регистр команд IR. На втором — выделяет операцию и операнды. На третьем — выполняет команду и обновляет PC.', 'PC addresses an instruction in ROM. The first edge copies it to the instruction register IR. The second extracts the operation and operands. The third executes it and updates PC.')}</p>
          <div className="alu-task">{t('Пройдите три такта. Проследите, когда вход N = 2 попадёт в r0.', 'Step three clocks. Watch when input N = 2 reaches r0.')}
            {cursor < 3 ? <button className="primary" data-testid="ctrl-edge" onClick={() => seek(cursor+1)}>↑ {t('Такт', 'Step')} · {cursor}/3</button> : next}</div>
        </>}
        {stage === 1 && <>
          <h3>{t('Разберите десять бит', 'Decode ten bits')}</h3>
          <p>{t('Вернёмся к первой команде. Слева четыре бита операции, затем два бита номера регистра и четыре бита аргумента. Команда IN копирует N в выбранный регистр и игнорирует аргумент.', 'Revisit the first instruction. Four opcode bits are followed by two register bits and four argument bits. IN copies N to the selected register and ignores the argument.')}</p>
          <div className="alu-task">{t('Какие биты выбирают регистр?', 'Which bits select the register?')}
            <div className="row">{['9…6','5…4','3…0'].map((bits,i) => <button key={bits} data-testid={'ctrl-field-'+i} aria-pressed={answer === i} onClick={() => choose(i)}>{bits}</button>)}</div>
            {answer !== undefined && (answer === 1 ? <>{t('Верно. 00 выбирает r0, а 11 выбрало бы r3.', 'Correct. 00 selects r0 and 11 would select r3.')}{next}</> : t('Для выбора одного из четырёх регистров хватит двух битов. Нумерация начинается с нуля справа.', 'Two bits select one of four registers. Bit zero is on the right.'))}</div>
        </>}
        {stage === 2 && <>
          <h3>{t('Куда укажет PC?', 'Where will PC point?')}</h3>
          <p>{t('SUB уменьшил r0 на единицу. JNZ читает r0. Если он не равен нулю, ядро переходит к метке again по адресу 2. Иначе выполняется следующая команда по адресу 4.', 'SUB decremented r0. JNZ reads r0. If nonzero, the core jumps to again at address 2. Otherwise it continues at address 4.')}</p>
          <div className="alu-task">{cursor === 0 ? t('Сейчас r0 = 1. Какой адрес выберет JNZ?', 'r0 is 1. Which address will JNZ select?') : t('Теперь r0 = 0. Куда пойдём?', 'Now r0 is zero. Where next?')}
            <div className="row">{[2,4].map(pc => <button key={pc} data-testid={'ctrl-pc-'+pc} onClick={() => choose(pc)}>PC {pc}</button>)}</div>
            {answer !== undefined && (answer === frames[index+1]?.pc ? cursor === 0 ?
              <button data-testid="ctrl-branch" onClick={() => { seek(frames.findIndex((f,i) => i>index && f.phase === 2 && f.op === 'JNZ')-firstBranch); choose(undefined) }}>{t('Верно · к следующей проверке', 'Correct · next branch')} →</button> :
              <>{t('Верно. Следующая команда HALT.', 'Correct. HALT is next.')}{next}</> : t('Проверьте значение r0 и условие «не ноль».', 'Check r0 and the nonzero condition.'))}</div>
        </>}
        {task ? <>
          <h3>{t('Сумма от 1 до N', 'Sum from 1 to N')}</h3>
          <p>{t('Вместо двух комментариев напишите команды. После ADD уменьшите r0 на r1 и вернитесь к loop, пока r0 не станет нулём. В r3 должна остаться сумма.', 'Replace the two comments. After ADD subtract r1 from r0, then jump to loop while r0 is nonzero. Leave the sum in r3.')}</p>
          <textarea aria-label={t('Программа','Program')} data-testid="ctrl-code" spellCheck={false} rows={7} maxLength={4096} value={draft} onChange={e => { save({stage,draft:e.target.value}); seek(0); grade(false) }}/>
          <div className="row"><label>N <select value={input} onChange={e => selectN(+e.target.value)}>{[1,2,3,4,5].map(x => <option key={x}>{x}</option>)}</select></label>
            <button className="primary" data-testid="ctrl-check" onClick={check}>{t('Собрать и проверить','Build and check')}</button></div>
          <details><summary>{t('Справочник команд','Instruction guide')}</summary>
            <p>{t('До 16 команд. IN r0 читает N. LI r1, 1 задаёт константу. ADD, SUB, AND, OR, XOR меняют первый из двух регистров. ST r2, 5 пишет в RAM[5], LD r2, 5 читает. JNZ r0, имя переходит к метке имя: при r0 ≠ 0. HALT останавливает ядро. Все данные четырёхбитные.', 'Up to 16 instructions. IN r0 reads N. LI r1, 1 loads a constant. ADD, SUB, AND, OR, XOR update the first of two registers. ST r2, 5 stores to RAM[5], LD r2, 5 loads. JNZ r0, name jumps to name: if r0 ≠ 0. HALT stops the core. All data is four bits.')}</p></details>
          {score && <><div className="ctrl-checks">{score.checks.map(c => <button key={c.n} data-pass={c.pass} aria-pressed={input === c.n} onClick={() => { selectN(c.n); seek(c.end.cycle) }}>N={c.n} {c.pass ? '✓' : '×'}</button>)}</div>
            <p role="status" data-testid="ctrl-score">{solved ? t('Все пять проверок прошли.', 'All five checks passed.') : t('Выберите × и проверьте итог. Нужно N − 1 переходов назад, r0 = 0 и остановка.', 'Select a × to inspect the result. Expect N − 1 taken branches, r0 = 0 and a halt.')}
              {' '}N={input} · OUT {score.checks[input-1].end.out} / {score.checks[input-1].expected}</p>
            {solved && <button data-testid="ctrl-workspace" onClick={workspace}>{t('Мой процессор · все главы','My processor · all chapters')} →</button>}
            {solved && core.source && <div className="row">
              <button className="primary" data-testid="ctrl-sim" onClick={() => simulate(core.source!, score.tests, input)}>{t('На схему','Simulate circuit')} · N={input} →</button>
              <button data-testid="ctrl-open" onClick={() => open(core.source!, score.tests)}>{t('Код и тесты','Code and tests')} · IDE</button>
            </div>}</>}
        </> : <div className="ctrl-list">{demo.split('\n').map((line,i) => <code key={i} aria-current={frame?.pc === i ? 'step' : undefined}>{i}　{line}</code>)}</div>}
      </section>
      <section>
        {dirty ? <p>{t('Код изменён. Соберите его для обновления трассы.', 'Code changed. Build to refresh the trace.')}</p> : core.error ?
          <div role="alert">#{core.error.line} · {pick(core.error)}</div> : frame && <>
          <div className="ctrl-phases">{phases.map((name,i) => <b key={i} data-active={!frame.halted && !frame.fault && frame.phase === i}>{name}</b>)}</div>
          <div className="alu-trace">
            <small>↑ {frame.cycle} · PC {frame.pc} · N {n}</small>
            <output data-testid="ctrl-instr">{frame.fault ? 'ROM ×' : frame.instruction}</output>
            <div className="ctrl-word"><span>{frame.phase === 0 ? 'ROM' : 'IR'}</span><b>{frame.word.slice(0,4)}</b><b>{frame.word.slice(4,6)}</b><b>{frame.word.slice(6)}</b></div>
            <div className="mem-bank">{frame.regs.map((v,i) => <div key={i} data-changed={prev && prev.regs[i] !== v}><small>r{i}</small><b>{v}</b></div>)}</div>
            <code>{frame.fault ? t('Выход за ROM', 'Outside ROM') : frame.halted ? 'HALT' :
              frame.phase === 0 ? 'ROM['+frame.pc+'] → IR' : frame.phase === 1 ? 'IR → op · reg · arg' :
              stage === 2 ? 'PC ← ?' : frame.action}</code>
          </div>
          <p>{t('Выполнено переходов', 'Taken branches')} · {frame.jumps}　OUT · {frame.out}</p>
          {task && <>
            <label>{t('Такт','Cycle')} {index} / {end}<input type="range" min={0} max={end} value={index} onChange={e => seek(+e.target.value)}/></label>
            <div className="row">
              <button disabled={!index} onClick={() => seek(index-1)}>←</button>
              <button disabled={index === end} onClick={() => seek(index+1)}>{t('Такт', 'Clock')} →</button>
              <button disabled={index === end} onClick={() => seek(Math.min(end,index+3-frame.phase))}>{t('Команда','Instruction')} →</button>
              <button data-testid="ctrl-end" onClick={() => seek(index === end ? 0 : end)}>{index === end ? t('Сначала','Restart') : t('До конца','End')}</button>
            </div>
            {!frames[end].halted && <p role="alert">{frames[end].fault ? t('PC вышел за пределы программы.', 'PC left the program.') : t('Лимит 192 такта. Проверьте условие выхода из цикла.', '192-cycle limit. Check the loop exit condition.')}</p>}
          </>}
          <small>{core.custom ? t('Ваша ALU из главы 2', 'Your chapter 2 ALU') : t('Стандартная ALU', 'Reference ALU')} · 4 bit</small>
        </>}
      </section>
    </div>
  </dialog>
}
