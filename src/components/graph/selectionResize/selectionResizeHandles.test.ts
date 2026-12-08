import { describe, expect, it } from 'vitest'

import { resizeHandlesFor } from './selectionResizeHandles'

const ALL = ['NW', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W']
const CORNERS = ['NW', 'NE', 'SE', 'SW']

describe('resizeHandlesFor', () => {
  it.for([
    { frame: 'roomy', width: 300, height: 200, expected: ALL },
    {
      frame: 'too short for left and right handles',
      width: 300,
      height: 63,
      expected: ['NW', 'N', 'NE', 'SE', 'S', 'SW']
    },
    {
      frame: 'too narrow for top and bottom handles',
      width: 63,
      height: 200,
      expected: ['NW', 'NE', 'E', 'SE', 'SW', 'W']
    },
    {
      frame: 'small on both sides',
      width: 40,
      height: 40,
      expected: CORNERS
    },
    { frame: 'too thin to grab', width: 300, height: 23, expected: [] }
  ])('offers $expected for a $frame frame', ({ width, height, expected }) => {
    expect(resizeHandlesFor({ width, height }).map(({ id }) => id)).toEqual(
      expected
    )
  })
})
