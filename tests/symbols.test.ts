import { expect, it } from 'vitest'
import { compile } from '../src/engine/compile'
import { projects } from '../src/library'

it('resumes the enclosing module after an include from a later file', () => {
  const source = '// @file x.v\nmodule x(input a,output b);\n`include "w.vh"\nassign b=a;endmodule\n// @file w.vh\nwire dummy = a;'
  const index = compile(source, undefined, true).symbols!
  expect(index.occurrences.get(source.indexOf('b=a') + 2)?.owner).toBe('x')
})

it('distinguishes a child port from its local connection and finds both instances', () => {
  const source = projects.find(p => p.id === 'stopwatch')!.source
  const { occurrences } = compile(source, undefined, true).symbols!
  const at = source.indexOf('.value(ones)')
  const value = occurrences.get(at + 1)!
  expect(value).toMatchObject({ name: 'value', owner: 'digit', width: 4 })
  expect(occurrences.get(at + 7)).toMatchObject({ name: 'ones', owner: 'stopwatch', width: 4 })
  expect(occurrences.get(source.indexOf('.value(tens)') + 1)).toBe(value)
  expect(occurrences.get(source.indexOf('digit u_ones'))?.uses).toHaveLength(2)
})

it('keeps partially typed modules separate and excludes comments and disabled files', () => {
  const source = '// @file old.v [off]\nmodule old(input a);endmodule\n// @file main.v\nmodule x(input a,output b);assign b=a;endmodule\nmodule y(input a,output b); /* a */ assign b=a; // a'
  const { modules, occurrences } = compile(source, undefined, true).symbols!
  expect(modules.map(m => m.name)).toEqual(['x', 'y'])
  expect(occurrences.get(source.indexOf('b=a') + 2)?.owner).toBe('x')
  expect(occurrences.get(source.lastIndexOf('b=a') + 2)?.uses).toHaveLength(1)
  expect(occurrences.has(source.lastIndexOf('a'))).toBe(false)
})
