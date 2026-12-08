import { describe, expect, it } from 'vitest'

import { hitAreaOf, resizeHandlesFor } from './selectionResizeHandles'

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

describe('hitAreaOf', () => {
  const handle = (id: string) => {
    const found = resizeHandlesFor({ width: 300, height: 200 }).find(
      (candidate) => candidate.id === id
    )
    if (!found) throw new Error(`no ${id} handle`)
    return found
  }

  it.for([
    {
      id: 'SE',
      padding: 20,
      reach: 'the full reach when the padding has room for it',
      expected: { anchor: { x: 8, y: 8 }, width: 16, height: 16 }
    },
    {
      id: 'N',
      padding: 5,
      reach: 'only the padding below the top edge',
      expected: { anchor: { x: 8, y: 8 }, width: 16, height: 13 }
    },
    {
      id: 'E',
      padding: 7.5,
      reach: 'only the padding left of the right edge',
      expected: { anchor: { x: 7.5, y: 8 }, width: 15.5, height: 16 }
    },
    {
      id: 'NW',
      padding: 2,
      reach: 'only the padding inside both edges of a corner',
      expected: { anchor: { x: 8, y: 8 }, width: 10, height: 10 }
    },
    {
      id: 'SW',
      padding: 0,
      reach: 'nothing inside the frame when there is no padding',
      expected: { anchor: { x: 8, y: 0 }, width: 8, height: 8 }
    }
  ])('reaches $reach ($id at $padding)', ({ id, padding, expected }) => {
    expect(hitAreaOf(handle(id), padding)).toEqual(expected)
  })
})
