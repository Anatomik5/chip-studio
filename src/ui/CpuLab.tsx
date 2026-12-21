import { useEffect, useMemo, useRef, useState } from 'react'
import { designCpu, ramCycles } from '../engine/cpuLab'
import { assemble, registerName } from '../engine/rv32'
import { importRvElf, maxElfBytes } from '../engine/rvElf'
import { compileRvC,starterRvC } from '../engine/rvC'
import sumUrl from '../../examples/riscv/sum.elf?url&inline'
import sumCode from '../../examples/riscv/sum.c?raw'
import { cpuPrograms } from '../library/cpuPrograms'
import { projects } from '../library'
import type { CpuDesign } from '../types/netlist'
import type { Studio } from './useStudio'
import { useLang } from './lang'
import CodeEditor, { type LineMarks } from './CodeEditor'
import LabWorker from './cpuLab.worker?worker&inline'
import type { Request, Response } from './cpuLab.worker'
import './cpuLab.css'
import CpuWalkthrough, { canGuide } from './CpuWalkthrough'
import RvPath from './RvPath'

const base = projects.find(p => p.id === 'riscv')!.source
const key = 'chip-cpu-lab-v1'
const customKey = key + '-custom'
const cKey = key + '-c'
const initial = { rom: 64, ram: 64, leds: 8, input: 5, program: cpuPrograms[0].code, mhz: 10, ramNs: 60 }
function draft(): CpuDesign {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (typeof saved?.program === 'string') { designCpu(base, saved); return { ...initial, ...saved } as CpuDesign }
  } catch { /* use initial configuration */ }
  return initial
}

export default function CpuLab({ studio, close, enterIde,preview=false }: { studio: Studio; close(): void; enterIde(): void;preview?:boolean }) {
  const { t, pick } = useLang()
  const modal = useRef<HTMLDialogElement>(null)
  const worker = useRef<Worker>()
  const [design, change] = useState<CpuDesign>(()=>preview?initial:draft())
  const [cMode,showC]=useState(false)
  const [showAsm,viewAssembly]=useState(false)
  const [code,editC]=useState(()=>{
    if(preview)return starterRvC
    try{return localStorage.getItem(cKey)??starterRvC}catch{return starterRvC}
  })
  const built=useMemo(()=>cMode?compileRvC(code):undefined,[cMode,code])
  const [saved,remember]=useState<CpuDesign>()
  const autoRun=useRef(false)
  const file=useRef<HTMLInputElement>(null)
  const [notice,message]=useState('')
  const [loading,busy]=useState(false)
  const [backup,saveBeforeImport]=useState<CpuDesign>()
  const [custom, saveCustom] = useState(() => {
    if(preview)return null
    try { return localStorage.getItem(customKey) } catch { return null }
  })
  const [speed, pace] = useState(5), [stopLine, stopAt] = useState(0)
  const { mhz = 10, ramNs = 0 } = design
  const [bank, select] = useState<'registers' | 'ram' | 'output'|'path'>('registers')
  const [state, update] = useState<Response>({ playing: false })
  const [generation, reset] = useState(0)
  const { reading: r, playing, error } = state
  const { program, input, rom, ram, leds } = design
  const example = cpuPrograms.find(p => p.code === program)
  const exampleIndex = example ? cpuPrograms.indexOf(example) : -1
  const compatible = canGuide(exampleIndex, input, leds)
  const [simple, setSimple] = useState(compatible)
  const guided = simple && compatible && !cMode
  const readyC=built&&'program' in built&&built.program===program
  const sourceLine=readyC&&r?.line?built.sourceLines[r.line-1]:undefined
  const cError=built&&'error' in built?built:undefined
  const expected = example?.measuresRam ? ramCycles(design) : example?.input === input ? example?.expected : undefined
  const assembly = useMemo(() => assemble(program), [program])
  const problem = assembly.problems[0]
  const invalid = !!problem || !assembly.words.length || assembly.words.length > rom || !Number.isInteger(input) || input < 0 || input > 0xffffffff
  const configure = (patch: Partial<CpuDesign>) => {
    autoRun.current=false
    worker.current?.terminate()
    worker.current = undefined
    update({ playing: false })
    if (patch.program !== undefined) {stopAt(0);message('')}
    change(old => ({ ...old, ...patch }))
  }
  function runC(play:boolean){
    if(!built||'error' in built||!Number.isInteger(input)||input<0||input>0xffffffff)return
    const depth=[32,64,128,256].find(n=>n>=built.words&&n>=rom)!
    configure({program:built.program,rom:depth})
    autoRun.current=play
  }
  async function loadElf(source?:File){
    if(playing||loading)return
    busy(true)
    try{
      if(source&&source.size>maxElfBytes){message(t('Файл больше 1 МиБ.','File exceeds 1 MiB.'));return}
      const bytes=source?await source.arrayBuffer():Uint8Array.from(atob(sumUrl.split(',')[1]),c=>c.charCodeAt(0)).buffer
      const image=importRvElf(bytes)
      if('error' in image){message(pick(image.error));return}
      saveBeforeImport(design)
      const depth=[32,64,128,256].find(n=>n>=image.words&&n>=rom)!
      configure({program:image.program,rom:depth,ram:Math.max(64,ram)})
      message((source?.name??'sum.c → sum.elf')+' · '+image.words+t(' команд. Вход N в RAM[0].',' instructions. Input N at RAM[0].'))
    }catch{message(t('Не удалось прочитать ELF.','Could not read ELF.'))}
    finally{busy(false)}
  }
  useEffect(() => { if (!modal.current?.open) modal.current?.showModal() }, [])
  useEffect(() => {
    if (!preview&&!cMode&&Number.isInteger(input)) {
      try { localStorage.setItem(key, JSON.stringify(design)) } catch { /* storage disabled */ }
    }
    if (invalid||(cMode&&!readyC)) return
    const timer = setTimeout(() => {
      const instance = new LabWorker()
      worker.current = instance
      instance.onmessage = ({ data }: MessageEvent<Response>) => {
        if(worker.current!==instance)return
        if(autoRun.current){
          autoRun.current=false
          if(data.reading&&!data.reading.stop&&!document.hidden){
            update({...data,playing:true})
            instance.postMessage({action:'play',speed,line:0} satisfies Request)
            return
          }
        }
        update(data)
      }
      instance.onerror = () => update({ playing: false, error: { ru: 'Ошибка запуска симулятора', en: 'Simulator failed to start' } })
      instance.postMessage({ action: 'init', design, base } satisfies Request)
    }, 230)
    return () => {
      clearTimeout(timer)
      worker.current?.terminate()
      worker.current = undefined
    }
  }, [design, generation, invalid,cMode,readyC])
  const send = (action: 'play' | 'pause' | 'step' | 'demo' | 'nextOutput', rate = speed) =>
    worker.current?.postMessage({ action, speed: rate, line: guided ? 0 : stopLine } satisfies Request)
  const restart = () => { update({ playing: false }); reset(v => v + 1) }
  useEffect(() => {
    const pause = () => { if (document.hidden) worker.current?.postMessage({ action: 'pause', speed: 1, line: 0 }) }
    document.addEventListener('visibilitychange', pause)
    return () => document.removeEventListener('visibilitychange', pause)
  }, [])
  const marks = useMemo(() => {
    const lines: LineMarks = new Map()
    if (r?.line) lines.set(r.line, 'line-ran')
    if (stopLine && stopLine !== r?.line) lines.set(stopLine, 'line-error')
    for (const p of assembly.problems) lines.set(p.line, 'line-error')
    return lines
  }, [assembly, r?.line, stopLine])
  const reveal = useMemo(() => r?.line ? { line: r.line, nonce: r.cycle } : undefined, [r?.line, r?.cycle])
  const ended = !!r?.stop && r.stop !== 'breakpoint'
  const status = !r ? t('Сборка', 'Building') : r.stop === 'halt' ? t('Готово', 'Halted')
    : r.stop === 'unknown' ? t('Нет команды · проверьте ecall', 'Missing instruction · check ecall')
    : r.stop === 'address' ? t('Проверьте адрес и выравнивание', 'Check address and alignment')
    : r.stop === 'limit' ? t('Лимит 100 000 тактов', '100,000 cycle limit')
    : r.stop === 'breakpoint' ? t('Точка останова', 'Breakpoint')
    : playing ? t('Выполнение', 'Running') : t('Пауза', 'Paused')
  const title = t('Мой процессор', 'My processor')
  function open() {
    const tests = r?.stop === 'halt' && r.cycle <= 5000 && r.cycle > 0
      ? 'test ' + t('Повторить запуск', 'Replay run') + '\nclock ' + r.cycle + '\nexpect halted=1 out=' + r.output + '\n' : ''
    enterIde()
    studio.open({ source: designCpu(base, design), title, tests, target: String(mhz) })
  }
  return <dialog className={'lab' + (guided ? ' guided' : '')} ref={modal} onCancel={close} aria-label={title}>
    <header><div><small>{guided ? t('Первый запуск', 'Quick start') : 'RV32I / 32 BIT'}</small><h2>{guided ? title : t('Конструктор процессора', 'Processor builder')}</h2></div>
      <span className="spring" />
      {preview&&<small>{t('Демо без автосохранения','Demo · no autosave')}</small>}
      {compatible&&!cMode && <button data-testid="lab-mode" disabled={playing} onClick={() => setSimple(!guided)}>
        {guided ? t('Код и настройки', 'Code and settings') : t('Простой вид', 'Simple view')}</button>}
      {!guided && <button disabled={!r || playing} onClick={open} data-testid="lab-open">{t('Открыть проект', 'Open project')} →</button>}
      <button onClick={close} aria-label={t('Закрыть', 'Close')}>×</button>
    </header>
    {guided ? <CpuWalkthrough index={exampleIndex} input={input} leds={leds} reading={r} status={status}
      playing={playing} send={send} restart={restart} error={error && pick(error)}
      choose={(i, n) => configure({ program: cpuPrograms[i].code, input: n })} /> : <div className="lab-grid">
      <section>
        <h3>01 · {t('Ядро и память', 'Core and memory')}</h3>
        <p>{t('ROM хранит программу. Если RAM медленнее ядра, процессор ждёт данные.', 'ROM holds code. When RAM is slower than the core, the processor waits for data.')}</p>
        {(['rom', 'ram', 'leds'] as const).map(field => <label key={field}>{field.toUpperCase()}
          <select aria-label={field} disabled={playing} value={design[field]} onChange={e => configure({ [field]: Number(e.target.value) })}>
            {(field === 'leds' ? [4, 8, 16] : [32, 64, 128, 256]).map(n => <option value={n} key={n}>{field === 'leds' ? n : n * 4 + ' B'}</option>)}
          </select></label>)}
        <label>{t('Вход N', 'Input N')}<input data-testid="lab-input" type="number" disabled={playing} min={0} max={4294967295}
          value={Number.isNaN(input) ? '' : input} onChange={e => configure({ input: e.target.valueAsNumber })} /></label>
        <label>{t('Таймер', 'Timer')}<select disabled={playing} value={Number(!!design.timer)} onChange={e => configure({ timer: !!+e.target.value })}>
          <option value="0">{t('Нет', 'Off')}</option><option value="1">0x404 · 32 bit</option>
        </select></label>
        <h3>{t('Виртуальный такт', 'Virtual clock')}</h3>
        <label>{t('Частота', 'Clock')}<select disabled={playing} value={mhz} data-testid="lab-mhz" onChange={e => configure({ mhz: +e.target.value })}>
          {[1, 5, 10, 25, 50, 100].map(n => <option key={n} value={n}>{n} MHz</option>)}</select></label>
        <label>{t('Доступ к RAM', 'RAM latency')}<select disabled={playing} data-testid="lab-latency" value={ramNs} onChange={e => configure({ ramNs: +e.target.value })}>
          <option value="0">{t('1 такт', '1 cycle')}</option>
          {[20, 60, 100].map(n => <option key={n} value={n}>{n} ns</option>)}
        </select></label>
        <p className="lab-latency">{t('Такт', 'Period')} {1000 / mhz} ns · RAM {ramCycles(design)} {t('такт.', 'cyc.')}<br/>
          {t('Смена частоты или памяти сбросит запуск.', 'Changing clock or memory restarts the run.')}</p>
        <label>{t('Показ', 'Playback')}<select data-testid="lab-speed" value={speed} onChange={e => { const n = +e.target.value; pace(n); if (playing) send('play', n) }}>
          {[1, 5, 20, 100, 500, 2000].map(n => <option value={n} key={n}>≤ {n} {t('т/с', 'cyc/s')}</option>)}</select></label>
        <p>{t('Показ ограничивает нагрузку на компьютер.', 'Playback limits host work.')}</p>
        <p className="lab-note">{t('Чтение N', 'Read N')}<code>lw t0, 0(zero)</code>{design.timer && <>{t('Счётчик тактов', 'Cycle count')}<code>lw t1, 1028(zero)</code></>}{t('Вывод числа', 'Write output')}<code>sw a0, 1024(zero)</code>{t('Остановить', 'Stop')}<code>ecall</code></p>
      </section>
      <section className="lab-program">
        {cMode?<>
          <div className="lab-actions">
            <h3>02 · {showAsm?'program.s':'main.c'}</h3>
            <button disabled={!!cError&&!showAsm} data-testid="lab-c-toggle" onClick={()=>viewAssembly(!showAsm)}>{showAsm?'C':'RV32I'}</button>
            <button disabled={playing} data-testid="lab-c-close" onClick={()=>{select('registers');showC(false);configure(saved!)}}>← {t('Назад','Back')}</button>
          </div>
          <p>{t('N передаётся в аргумент функции. Возвращаемое число попадёт в OUT.','N is the function argument. The return value goes to OUT.')}</p>
          {showAsm&&built&&'program' in built?
            <CodeEditor plain label="RV32I" value={built.program} marks={marks} reveal={reveal}/>:
            <CodeEditor plain label="main.c" value={code}
              marks={new Map(cError?[[cError.line,'line-error']]:sourceLine?[[sourceLine,'line-ran']]:[])}
              reveal={sourceLine?{line:sourceLine,nonce:r!.cycle}:undefined}
              onChange={s=>{
                editC(s);configure({program:''})
                if(!preview)try{localStorage.setItem(cKey,s)}catch{/* session only */}
              }}/>}
          {cError?<p role="alert" data-testid="lab-c-error">#{cError.line} · {pick(cError.error)}</p>:
            <div className="lab-line">
              <span>{built&&'words' in built?built.words:0} / 256 · RV32I</span>
              <button data-testid="lab-c-build" disabled={playing||!Number.isInteger(input)||input<0||input>0xffffffff} onClick={()=>runC(false)}>{t('Собрать для шагов','Build for stepping')}</button>
            </div>}
          <details><summary>{t('Что поддерживается','Supported C subset')}</summary>
            <p>{t('Одна функция с 0 или 1 параметром. Один тип на программу, int или unsigned. Объявляйте переменные с начальным значением. Используйте фигурные скобки и завершите функцию через return.','One function with zero or one parameter. Use either int or unsigned throughout. Initialize variables, use braces and end with return.')}</p>
            <code>if / else · for · while · + − &amp; | ^ ~ &lt;&lt; &gt;&gt; ++ --</code>
            <p>{t('Без библиотек, умножения, деления, массивов и указателей.','No libraries, multiplication, division, arrays or pointers.')}</p>
          </details>
        </>:<>
        <div className="lab-actions" style={{flexWrap:'wrap'}}>
          <h3>02 · program.s</h3>
          <button data-testid="lab-c" disabled={playing||loading} onClick={()=>{
            remember(design);select('path');showC(true);viewAssembly(false);configure({program:''})
          }}>{t('Писать C','Write C')}</button>
          <input hidden ref={file} type="file" accept=".elf,.axf" data-testid="lab-elf-file" onChange={e=>{
            const selected=e.target.files?.[0];e.target.value=''
            if(selected)void loadElf(selected)
          }}/>
          <button data-testid="lab-elf-demo" disabled={playing||loading} onClick={()=>void loadElf()}>sum.elf</button>
          <button disabled={playing||loading} onClick={()=>file.current?.click()}>{t('Импорт ELF','Import ELF')}</button>
        </div>
        {notice&&<p role="status" style={{overflowWrap:'anywhere'}}>{notice}</p>}
        {backup&&<div className="lab-line">
          <details><summary>{t('Исходник примера','Example source')} · sum.c</summary>
            <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{sumCode}</pre>
          </details>
          <button disabled={playing||loading} onClick={()=>{configure(backup);saveBeforeImport(undefined)}}>{t('До импорта','Undo import')}</button>
        </div>}
        <select data-testid="lab-example" aria-label={t('Программа', 'Program')} value={example ? cpuPrograms.indexOf(example) : ''} disabled={playing} onChange={e => {
          if (e.target.value === '') return configure({ program: custom ?? '' })
          if (!example) {
            saveCustom(program)
            if(!preview)try { localStorage.setItem(customKey, program) } catch { /* session only */ }
          }
          const p = cpuPrograms[+e.target.value]
          configure({ input: p.input, program: p.code, timer: p.timer || design.timer })
        }}>
          <option value="">{t('Своя программа', 'Custom program')}</option>
          {cpuPrograms.map((p, i) => <option key={i} value={i}>{pick(p)}</option>)}
        </select>
        <CodeEditor plain label="program.s" value={program} marks={marks} reveal={reveal}
          onChange={code => configure({ program: code })} />
        <div className="lab-line">
          <span>{assembly.words.length} / {rom} {t('слов', 'words')}</span>
          <select disabled={playing} aria-label={t('Точка останова', 'Breakpoint')} value={stopLine} onChange={e => stopAt(+e.target.value)}>
            <option value={0}>{t('Без остановок', 'No breakpoint')}</option>
            {[...new Set(assembly.lines.filter(Boolean))].map(n => <option key={n} value={n}>{t('Стоп · строка ', 'Break · line ')}{n}</option>)}
          </select>
        </div>
        </>}
        <div className="lab-command" data-error={!!error || (invalid&&!cMode) || r?.stop === 'unknown' || r?.stop === 'address'}>
          {cMode&&!readyC?(Number.isInteger(input)&&input>=0&&input<=0xffffffff?t('Нажмите «Запустить C» или соберите программу для пошагового разбора.','Run C or build to step through the program.'):t('Введите N от 0 до 4294967295.','Enter N from 0 to 4294967295.')):
          problem ? '#' + problem.line + ' · ' + pick(problem.message) : invalid ? t('Проверьте размер программы и целое N от 0 до 4294967295.', 'Check program size and N (0–4294967295).')
            : error ? pick(error) : r && <><b>PC {r.pc} · {r.command}</b>{r.stop === 'address' && !design.timer && example?.timer ? t('Включите таймер по адресу 0x404.', 'Enable the timer at 0x404.') : r.stop === 'unknown' || r.stop === 'address' ? status : pick(r.explanation)}</>}
        </div>
        <div className="lab-actions">
          {cMode&&!playing&&(!r||ended)?<button className="primary" data-testid="lab-c-run" disabled={!!cError||!Number.isInteger(input)||input<0||input>0xffffffff} onClick={()=>runC(true)}>{t('▶ Запустить C','▶ Run C')}</button>:
          <button className="primary" data-testid="lab-play" disabled={!r || ended} onClick={() => send(playing ? 'pause' : 'play')}>{playing ? t('Пауза', 'Pause') : t('▶ Пуск', '▶ Run')}</button>}
          <button data-testid="lab-step" disabled={!r || playing || ended} onClick={() => send('step')}>{t('Такт', 'Cycle')} →</button>
          {cMode&&built&&'program' in built&&<button data-testid="lab-c-line" disabled={!r||playing||ended}
            onClick={()=>worker.current?.postMessage({action:'sourceStep',lines:built.sourceLines,speed,line:0} satisfies Request)}>
            {t('Строка','Line')} →</button>}
          <button disabled={cMode&&!readyC} onClick={restart}>{t('Сначала', 'Restart')}</button>
        </div>
      </section>
      <section className="lab-readings">
        <h3>03 · {t('Показания', 'Readings')}</h3>
        <div className="lab-board">
          <small>{cMode&&!readyC?t('Редактор C','C editor'):invalid || error ? t('Ошибка', 'Error') : status}</small>
          <div className="lab-out">OUT <output data-testid="lab-out">{r?.output ?? '—'}</output></div>
          <div className="lab-lights">{Array.from({ length: leds }, (_, i) => <i key={i} title={'LED ' + (leds - i - 1)} data-on={!!((r?.leds ?? 0) & 1 << (leds - i - 1))} />)}</div>
          <div>{t('Такты', 'Cycles')} <b data-testid="lab-cycles">{r?.cycle ?? 0}</b> · <b data-testid="lab-time">{((r?.cycle ?? 0) / mhz).toFixed(2)} µs</b></div>
          <div className="lab-meter"><i style={{width: (r?.cycle ? r.instructions / r.cycle * 100 : 0) + '%'}}/><i style={{width: (r?.cycle ? r.waitCycles / r.cycle * 100 : 0) + '%'}}/></div>
          <div>{t('Команды', 'Retired')} <b>{r?.instructions ?? 0}</b> · <span className="lab-waits">{t('Ожидание', 'Stalls')} <b data-testid="lab-waits">{r?.waitCycles ?? 0}</b></span></div>
          <div>{t('Тактов на команду', 'Cycles per instruction')} · {r?.instructions ? (r.cycle / r.instructions).toFixed(2) : '—'}</div>
        </div>
        {expected !== undefined && <p>{t('Ожидается', 'Expected')} {expected} {r?.stop === 'halt' && (r.output === expected ? '✓' : '✕')}</p>}
        {example?.measuresRam && <p>{t('OUT — такты чтения RAM. Из разницы показаний таймера вычитаем один такт на сам замер.', 'OUT counts RAM read cycles. We subtract one cycle for reading the timer itself.')}</p>}
        <p>{t('Чтения', 'Loads')} {r?.loads ?? 0} · {t('Записи', 'Stores')} {r?.stores ?? 0} · {t('Переходы', 'Taken branches')} {r?.taken ?? 0}</p>
        <div className="lab-actions">
          {cMode&&<button data-testid="lab-path" aria-pressed={bank==='path'} onClick={()=>select('path')}>{t('Схема','Path')}</button>}
          {(['registers', 'ram', 'output'] as const).map(id => <button key={id} aria-pressed={id === bank} onClick={() => select(id)}>
          {id === 'ram' ? 'RAM' : id === 'registers' ? t('Регистры', 'Registers') : 'OUT'}</button>)}</div>
        {bank==='path'?(r?<RvPath reading={r} line={sourceLine}/>:<p>{t('Соберите программу, чтобы увидеть путь данных на схеме.','Build the program to see its datapath.')}</p>):<div className="lab-bank">
          {bank === 'output' ? r?.writes.length ? [...r.writes].reverse().map(w => <div key={w.cycle}>#{w.cycle}<b>{w.value}</b></div>) : <p>{t('Пока нет записей на выход', 'No output writes yet')}</p>
            : r?.[bank].map((v, i) => <div key={i} data-changed={bank === 'registers' && r.changed.includes(i)} title={'0x' + v.toString(16).padStart(8, '0')}>
              {bank === 'registers' ? 'x' + i + ' · ' + registerName(i) : '0x' + (i * 4).toString(16).padStart(3, '0')}<b>{v}</b>
            </div>)}
        </div>}
      </section>
    </div>}
  </dialog>
}
