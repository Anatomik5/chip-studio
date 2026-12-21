import { expect, it } from 'vitest'
import { assembleCourse, normalizeCourse, firstExperiment, runExperiment,checkCourse } from '../src/engine/courseProject'
import {decodeStudy,encodeStudy} from '../src/ui/guide/courseFile'
import { loopStarter } from '../src/engine/controlLab'
import { sample } from '../src/engine/memoryLab'
import { compile } from '../src/engine/compile'
import { parseTests, runTest } from '../src/engine/testbench'
import { validateWire } from '../src/types/netlist'

const project = normalizeCourse({
  kit:{stage:3,cursor:3,design:{blocks:['pc','rom','alu','acc'],width:8,program:[
    {op:'load',value:12},{op:'add',value:7},{op:'xor',value:3}]}},
  alu:{stage:3,gates:['XOR','AND','XOR','AND','XOR']},
  memory:{stage:3,program:[...sample.slice(0,4),{op:'LD',reg:3,arg:5}]},
  control:{stage:3,input:4,draft:loopStarter.replace('; SUB ...','SUB r0, r1').replace('; JNZ ...','JNZ r0, loop')},
})
it('rebuilds the datapath and replays the same program in both widths', () => {
  for (const width of [4,8] as const) {
    const experiment = {...firstExperiment,width}
    expect(normalizeCourse({experiment}).experiment).toEqual(experiment)
    const result = runExperiment(experiment,project.alu.gates,4)
    expect(result.frames?.[8].activity.flags[0]).toBe(width===4 ? 1 : 0)
    expect(result.frames?.at(-1)).toMatchObject({width,halted:true,out:width===4 ? 0 : 16})
    const net = compile(result.source!).netlist!
    for (const w of net.wires) expect(validateWire(net,w).ok).toBe(true)
    const parsed = parseTests(result.tests!,net)
    expect(parsed.problems).toEqual([])
    expect(runTest(net,parsed.tests[0]).pass).toBe(true)
  }
  const bad = {...firstExperiment,program:'LI r3, 16\nHALT'}
  expect(normalizeCourse({experiment:bad}).experiment).toBeUndefined()
  expect(runExperiment(bad,project.alu.gates,4).error?.line).toBe(1)
})
it('runs all three chapter programs on a single 8-bit circuit', () => {
  const file=encodeStudy({course:{...project,done:['control','kit']},practice:['branch'],bookmark:{topic:'branch',variant:1}})
  const imported=decodeStudy(file)!
  expect(imported.bookmark?.variant).toBe(1)
  expect(checkCourse(imported.course).every(c=>c.pass)).toBe(true)
  expect(checkCourse({...normalizeCourse({}),done:['kit','control','memory','alu']}).every(c=>c.pass)).toBe(false)
  for(const raw of ['null','{',file.replace('chip-studio-course-v1','older'),file.replace('"branch"','"other"'),file.replace('"width": 8','"width": 0')]){
    expect(decodeStudy(raw)).toBeUndefined()
  }
  const result = assembleCourse(project)
  expect(result).toMatchObject({values:[12,19,16],custom:true,kitPass:true,memPass:true,loopPass:true})
  const net = compile(result.source!).netlist!
  for (const w of net.wires) expect(validateWire(net,w).ok).toBe(true)
  const parsed = parseTests(result.tests!, net)
  expect(parsed.problems).toEqual([])
  expect(parsed.tests).toHaveLength(7)
  for (const test of parsed.tests) expect(runTest(net,test).pass).toBe(true)
})
it('tracks live data paths before each register and memory commit', () => {
  const run = assembleCourse(project).run!
  const frames = run(4,2)
  expect(frames[0].activity.paths).toEqual(['fetch','latch'])
  expect(frames[1].activity.blocks).toEqual(['control'])
  expect(frames[8].activity).toMatchObject({a:5,b:7,y:12,flags:[0,0,0,0]})
  expect(frames[8].activity.paths).toContain('result')
  expect(frames[11]).toMatchObject({store:true,address:5,activity:{a:12}})
  expect(frames[11].activity.paths).toContain('store')
  expect(frames[14].activity.paths).toContain('load')
  expect(frames[14].activity.result).toBe(12)
  expect(frames[15].regs[3]).toBe(12)
  expect(frames.at(-1)).toMatchObject({halted:true,activity:{blocks:[],paths:[]}})
  expect(run(4,0)[17]).toMatchObject({taken:true,activity:{nextPc:3}})
})
it('handles old drafts and current errors independently of earlier completion', () => {
  const old = normalizeCourse({ ...project, control:{...project.control,input:0},done:['control'] })
  expect(old.control.input).toBe(4)
  expect(assembleCourse({...old,memory:{stage:3,program:sample}}).memPass).toBe(false)
  expect(assembleCourse({...old,control:{...old.control,draft:'BAD'}}).error?.line).toBe(1)
})
