import { describe, expect, it } from 'vitest'

import {
  MIN_SCALE_MAGNITUDE,
  UNIFORM_SCALE_PIXELS_PER_E,
  advanceVirtualPointer,
  clampScaleToStart,
  uniformScaleFactor,
} from './gizmoScale'

describe('uniformScaleFactor', () => {
  it.for([
    { name: 'no drag', drag: { x: 0, y: 0 }, expected: 1 },
    {
      name: 'right grows',
      drag: { x: UNIFORM_SCALE_PIXELS_PER_E, y: 0 },
      expected: Math.E,
    },
    {
      name: 'up grows',
      drag: { x: 0, y: -UNIFORM_SCALE_PIXELS_PER_E },
      expected: Math.E,
    },
    {
      name: 'left shrinks',
      drag: { x: -UNIFORM_SCALE_PIXELS_PER_E, y: 0 },
      expected: 1 / Math.E,
    },
    {
      name: 'down shrinks',
      drag: { x: 0, y: UNIFORM_SCALE_PIXELS_PER_E },
      expected: 1 / Math.E,
    },
  ])('$name', ({ drag, expected }) => {
    expect(uniformScaleFactor(drag)).toBeCloseTo(expected)
  })

  it('stays positive for long drags toward shrinking', () => {
    expect(uniformScaleFactor({ x: -5000, y: 5000 })).toBeGreaterThan(0)
  })
})

describe('clampScaleToStart', () => {
  const unit = { x: 1, y: 1, z: 1 }

  it.for([
    {
      name: 'leaves a same-sign axis value',
      scale: { x: 2, y: 1, z: 1 },
      start: unit,
      axis: 'X',
      expected: { x: 2, y: 1, z: 1 },
    },
    {
      name: 'stops a crossing axis at the minimum with its start sign',
      scale: { x: -0.5, y: 1, z: 1 },
      start: unit,
      axis: 'X',
      expected: { x: MIN_SCALE_MAGNITUDE, y: 1, z: 1 },
    },
    {
      name: 'keeps a negative start negative',
      scale: { x: 1, y: 0.5, z: 1 },
      start: { x: 1, y: -2, z: 1 },
      axis: 'Y',
      expected: { x: 1, y: -MIN_SCALE_MAGNITUDE, z: 1 },
    },
    {
      name: 'raises a tiny value to the minimum',
      scale: { x: 1, y: 1, z: 0.00001 },
      start: unit,
      axis: 'Z',
      expected: { x: 1, y: 1, z: MIN_SCALE_MAGNITUDE },
    },
    {
      name: 'clamps every component of a plane axis',
      scale: { x: -1, y: 1, z: -3 },
      start: unit,
      axis: 'XZ',
      expected: { x: MIN_SCALE_MAGNITUDE, y: 1, z: MIN_SCALE_MAGNITUDE },
    },
    {
      name: 'leaves components outside the axis untouched',
      scale: { x: -1, y: -1, z: 2 },
      start: unit,
      axis: 'Z',
      expected: { x: -1, y: -1, z: 2 },
    },
  ])('$name', ({ scale, start, axis, expected }) => {
    expect(clampScaleToStart(scale, start, axis)).toEqual(expected)
  })
})

describe('advanceVirtualPointer', () => {
  it.for([
    {
      name: 'follows the raw delta',
      precise: false,
      expected: { x: 110, y: 80 },
    },
    {
      name: 'moves a tenth of the raw delta when precise',
      precise: true,
      expected: { x: 101, y: 98 },
    },
  ])('$name', ({ precise, expected }) => {
    const next = advanceVirtualPointer(
      { x: 100, y: 100 },
      { x: 10, y: -20 },
      precise,
    )
    expect(next.x).toBeCloseTo(expected.x)
    expect(next.y).toBeCloseTo(expected.y)
  })
})
