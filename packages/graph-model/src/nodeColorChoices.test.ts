import { describe, expect, it } from 'vitest'

import {
  NO_NODE_COLOR,
  nodeColorChoiceName,
  nodeColorChoices,
} from './nodeColorChoices'

const palette = {
  red: { color: '#322', bgcolor: '#533', groupcolor: '#A88' },
  blue: { color: '#223', bgcolor: '#335', groupcolor: '#88A' },
}

describe('nodeColorChoices', () => {
  it('leads with the no-colour choice and keeps palette order', () => {
    expect(nodeColorChoices(palette)).toEqual([
      { name: 'noColor', option: null },
      { name: 'red', option: palette.red },
      { name: 'blue', option: palette.blue },
    ])
  })
})

describe('nodeColorChoiceName', () => {
  it.for([
    { name: 'a palette entry', option: palette.blue, expected: 'blue' },
    { name: 'no colour', option: null, expected: NO_NODE_COLOR },
    {
      name: 'an equal copy outside the palette',
      option: { ...palette.red },
      expected: NO_NODE_COLOR,
    },
  ])('names $name', ({ option, expected }) => {
    expect(nodeColorChoiceName(palette, option)).toBe(expected)
  })
})
