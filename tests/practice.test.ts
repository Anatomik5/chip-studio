import { expect, it } from 'vitest'
import { experiment, topics } from '../src/engine/practice'

it.each(topics)('checks three variants of %s against independent expectations', id => {
  const expected = {
    bits: [3,5,2], encoding: [4,6,3], register: [12,18,9], memory: [0,0,0],
    branch: [3,5,2], throughput: [7,9,6], cache: [5,4,4], timing: [-1,-3,0], verification: [4,2,1],
  }
  expect([0,1,2].map(v => experiment(id, v).answer)).toEqual(expected[id])
})
