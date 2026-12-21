import type { CourseProject, CourseCheck, CoreExperiment, AdderDesign } from '../types/netlist'
import { firstCore, validCheckpoint, target } from './firstCore'
import { validGates, truthTable } from './aluLab'
import { sample, validProgram, memoryGates } from './memoryLab'
import { assemble, controlCore, loopStarter } from './controlLab'

export const firstExperiment: CoreExperiment = {
  width:4, program:'LI r3, 15\nLI r0, 1\nADD r3, r0\nHALT',
}

export function runExperiment({program,width}: CoreExperiment, gates: AdderDesign, input:number) {
  const cpu = controlCore(program,gates,width)
  if (cpu.error) return { error:cpu.error }
  const frames = cpu.run(input)
  const end = frames.at(-1)!
  // Replay the observed result as a regression check when editing generated RTL.
  const tests = end.halted ? [
    'test ROM replay','reset=1 n='+input,'clock','reset=0','clock '+end.cycle,
    'expect halted=1 fault=0 out='+end.out,
  ].join('\n') : ''
  return {frames, tests, source:cpu.source, custom:cpu.custom}
}

export const chapters = ['kit','alu','memory','control'] as const

// Historical progress is portable, but only replaying the submitted design
// can establish what still works. Never import a saved grade.
export function checkCourse(project:CourseProject):CourseCheck[]{
  const core=assembleCourse(project)
  if(core.error)return chapters.map(id=>({id,pass:false,detail:core.error!}))
  const values=core.values.join(' → ')
  const results=core.checks.map(({n,pass})=>n+(pass?' ✓':' ×')).join('  ')
  return [
    {id:'kit',pass:core.kitPass,detail:{ru:'Выходы · '+values,en:'Outputs · '+values}},
    {id:'alu',pass:core.custom,detail:core.custom?
      {ru:'Таблица истинности проверена',en:'Truth table verified'}:
      {ru:'Используется стандартный сумматор',en:'Using the reference adder'}},
    {id:'memory',pass:core.memPass,detail:{ru:'Цель · записать 12 в RAM[5] и прочитать',en:'Goal · store 12 at RAM[5] and load it'}},
    {id:'control',pass:core.loopPass,detail:{ru:'N · '+results,en:'N · '+results}},
  ]
}
export function normalizeCourse(data: Partial<CourseProject>): CourseProject {
  const { kit, alu, memory, control } = data
  const stage = (value: number) => [0,1,2,3].includes(value)
  const gates = alu && validGates(alu.gates) ? alu.gates : undefined
  let level = alu && stage(alu.stage) ? alu.stage : 0
  if (gates && level && !truthTable(gates,false).every(r => r.pass)) level = 0
  if (gates && level >= 2 && !memoryGates(gates)) level = 1
  return {
    experiment: data.experiment && typeof data.experiment.program === 'string' &&
      [4,8].includes(data.experiment.width) && !('error' in assemble(data.experiment.program))
      ? data.experiment : undefined,
    name: typeof data.name === 'string' && data.name.trim() ? data.name.slice(0,40) : 'Core-8',
    last: data.last && chapters.includes(data.last) ? data.last : undefined,
    done: chapters.filter(id => Array.isArray(data.done) && data.done.includes(id)),
    kit: kit && validCheckpoint(kit.design,kit.stage) && Number.isInteger(kit.cursor) &&
      kit.cursor >= 0 && kit.cursor <= kit.design.program.length && (kit.stage || !kit.cursor)
      ? kit : { design:firstCore, cursor:0, stage:0 },
    alu: gates ? { gates, stage:level } : { gates:['OR','OR','OR','OR','AND'], stage:0 },
    memory: memory && stage(memory.stage) && validProgram(memory.program) ? memory : { stage:0, program:sample },
    control: control && stage(control.stage) && typeof control.draft === 'string' && control.draft.length <= 4096
      ? { ...control, input:[1,2,3,4,5].includes(control.input) ? control.input : 4 }
      : { stage:0, draft:loopStarter, input:4 },
  }
}

// All three ROM banks share the same registers, RAM, arithmetic and control unit.
export function assembleCourse(project: CourseProject) {
  const gates = memoryGates(project.alu.gates)
  const kit = ['LI r3, 0']
  const commits = project.kit.design.program.map(({op,value}) => {
    if (op === 'load') kit.push('LI r3, ' + value)
    else kit.push('LI r2, ' + value, op.toUpperCase() + ' r3, r2')
    return kit.length * 3
  })
  const memory = project.memory.program.map(({op,reg,arg}) =>
    op + ' r' + reg + ', ' + (['LI','LD','ST'].includes(op) ? '' : 'r') + arg)
  const programs = [project.control.draft, [...kit,'HALT'].join('\n'), [...memory,'HALT'].join('\n')]
  const core = controlCore(programs[0], gates, 8, programs.slice(1))
  if (core.error) return { error:core.error }
  const { checks, tests } = core.grade()
  const kitRun = core.run(0,1), memRun = core.run(0,2)
  const values = commits.map(i => kitRun[i].out)
  const kitPass = project.kit.stage === 3 && target.every((v,i) => v === values[i])
  const memPass = memRun[3].regs[0] === 5 && memRun[6].regs[1] === 7 &&
    memRun[9].regs[0] === 12 && memRun[12].ram[5] === 12 && memRun[15].out === 12 &&
    memRun[11].store && memRun[11].address === 5 && memRun[14].op === 'LD' && memRun[14].address === 5
  const kitTest = commits.map((cycle,i) => 'clock ' + (cycle - (commits[i-1] ?? 0)) + '\nexpect out=' + target[i]).join('\n')
  const replay = tests + '\ntest Accumulator\nreset=1 bank=1\nclock\nreset=0\n' + kitTest +
    '\nclock 3\nexpect halted=1 fault=0\ntest RAM\nreset=1 bank=2\nclock\nreset=0\n' +
    ['regs[0]=5','regs[1]=7','regs[0]=12','ram[5]=12','out=12','halted=1 fault=0'].map(s => 'clock 3\nexpect '+s).join('\n')
  return { source:core.source, tests:replay, programs, values, custom:!!gates,
    checks, kitPass, memPass, loopPass:checks.every(c => c.pass), run:core.run }
}
