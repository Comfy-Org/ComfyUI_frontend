import { describe, expect, it } from 'vitest'

import type { SelectionResizeEdges } from '@comfyorg/graph-model/arrange/selectionResize'

import { hitAreaOf, resizeHandlesFor } from './selectionResizeHandleLayout'

const ALL = ['NW', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W']
const CORNERS = ['NW', 'NE', 'SE', 'SW']
const TOP_AND_BOTTOM = ['NW', 'N', 'NE', 'SE', 'S', 'SW']

describe('resizeHandlesFor', () => {
  it.for<{
    frame: string
    width: number
    height: number
    draggedEdges?: SelectionResizeEdges
    expected: string[]
  }>([
    { frame: 'roomy', width: 300, height: 200, expected: ALL },
    {
      frame: 'too short for left and right handles',
      width: 300,
      height: 63,
      expected: TOP_AND_BOTTOM,
    },
    {
      frame: 'too narrow for top and bottom handles',
      width: 63,
      height: 200,
      expected: ['NW', 'NE', 'E', 'SE', 'SW', 'W'],
    },
    {
      frame: 'exactly long and tall enough',
      width: 64,
      height: 24,
      expected: TOP_AND_BOTTOM,
    },
    {
      frame: 'small on both sides',
      width: 40,
      height: 40,
      expected: CORNERS,
    },
    { frame: 'too thin to grab', width: 300, height: 23, expected: [] },
    { frame: 'too narrow to grab', width: 23, height: 300, expected: [] },
    {
      frame: 'too narrow to grab, dragged by E',
      width: 23,
      height: 300,
      draggedEdges: { x: 'end' },
      expected: ['E'],
    },
    {
      frame: 'small on both sides, dragged by S',
      width: 40,
      height: 40,
      draggedEdges: { y: 'end' },
      expected: ['NW', 'NE', 'SE', 'S', 'SW'],
    },
  ])(
    'offers $expected for a $frame frame',
    ({ width, height, draggedEdges, expected }) => {
      expect(
        resizeHandlesFor({ width, height }, draggedEdges).map(({ id }) => id),
      ).toEqual(expected)
    },
  )

  it.for([
    { id: 'NW', cursorClass: 'cursor-nwse-resize', markClass: 'size-2' },
    { id: 'NE', cursorClass: 'cursor-nesw-resize', markClass: 'size-2' },
    { id: 'E', cursorClass: 'cursor-ew-resize', markClass: 'h-5 w-1' },
    { id: 'S', cursorClass: 'cursor-ns-resize', markClass: 'h-1 w-5' },
  ])('gives $id a $cursorClass cursor', (expected) => {
    expect(resizeHandlesFor({ width: 300, height: 200 })).toContainEqual(
      expect.objectContaining(expected),
    )
  })
})

describe('hitAreaOf', () => {
  const frame = { x: 1000, y: 500, width: 300, height: 200 }

  it.for<{
    area: string
    edges: SelectionResizeEdges
    padding: number
    expected: ReturnType<typeof hitAreaOf>
  }>([
    {
      area: 'a full corner square when padding allows',
      edges: { x: 'end', y: 'end' },
      padding: 20,
      expected: {
        x: 1292,
        y: 692,
        width: 16,
        height: 16,
        markOffset: { x: 8, y: 8 },
      },
    },
    {
      area: 'the top-left corner, cut to its padding',
      edges: { x: 'start', y: 'start' },
      padding: 2,
      expected: {
        x: 992,
        y: 492,
        width: 10,
        height: 10,
        markOffset: { x: 8, y: 8 },
      },
    },
    {
      area: 'the top-right corner, cut to its padding',
      edges: { x: 'end', y: 'start' },
      padding: 2,
      expected: {
        x: 1298,
        y: 492,
        width: 10,
        height: 10,
        markOffset: { x: 2, y: 8 },
      },
    },
    {
      area: 'nothing inside the frame without padding',
      edges: { x: 'start', y: 'end' },
      padding: 0,
      expected: {
        x: 992,
        y: 700,
        width: 8,
        height: 8,
        markOffset: { x: 8, y: 0 },
      },
    },
    {
      area: 'the top edge between the corners',
      edges: { y: 'start' },
      padding: 5,
      expected: {
        x: 1005,
        y: 496,
        width: 290,
        height: 8,
        markOffset: { x: 145, y: 4 },
      },
    },
    {
      area: 'the left edge between full corners',
      edges: { x: 'start' },
      padding: 20,
      expected: {
        x: 996,
        y: 508,
        width: 8,
        height: 184,
        markOffset: { x: 4, y: 92 },
      },
    },
    {
      area: 'only the padding above the bottom edge',
      edges: { y: 'end' },
      padding: 2,
      expected: {
        x: 1002,
        y: 698,
        width: 296,
        height: 6,
        markOffset: { x: 148, y: 2 },
      },
    },
    {
      area: 'only the padding left of the right edge',
      edges: { x: 'end' },
      padding: 2.5,
      expected: {
        x: 1297.5,
        y: 502.5,
        width: 6.5,
        height: 195,
        markOffset: { x: 2.5, y: 97.5 },
      },
    },
  ])('covers $area', ({ edges, padding, expected }) => {
    expect(hitAreaOf(edges, { ...frame, padding })).toEqual(expected)
  })
})
