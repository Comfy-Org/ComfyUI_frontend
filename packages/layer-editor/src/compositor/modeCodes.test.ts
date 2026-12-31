import { describe, expect, it } from 'vitest'

import type { BlendFn, CompositeMode } from '#/mode'
import { LAYER_MODES, defaultMode, resolveMode } from '#/mode'
import {
  BLEND_CODE,
  COMPOSITE_CODE,
  SPACE_CODE,
  modeUniforms,
} from './modeCodes'

describe('mode codes', () => {
  it('assigns a code to every blend mode in the table', () => {
    for (const blend of Object.keys(LAYER_MODES)) {
      expect(BLEND_CODE[blend as keyof typeof BLEND_CODE]).toBeTypeOf('number')
    }
  })

  it('blend codes are unique', () => {
    const codes = Object.values(BLEND_CODE)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('composite and space codes are unique', () => {
    expect(new Set(Object.values(COMPOSITE_CODE)).size).toBe(
      Object.keys(COMPOSITE_CODE).length,
    )
    expect(new Set(Object.values(SPACE_CODE)).size).toBe(
      Object.keys(SPACE_CODE).length,
    )
  })

  it('encodes a default multiply layer as the shader integers', () => {
    expect(modeUniforms(resolveMode(defaultMode('multiply')))).toEqual({
      blend: 1,
      composite: 1,
      blendSpace: 0,
      compositeSpace: 0,
      legacy: false,
    })
  })

  it('encodes a legacy screen layer in perceptual space', () => {
    expect(
      modeUniforms(resolveMode({ ...defaultMode('screen'), legacy: true })),
    ).toMatchObject({
      blend: 2,
      blendSpace: 1,
      compositeSpace: 1,
      legacy: true,
    })
  })

  it.for<[BlendFn, number]>([
    ['normal', 0],
    ['multiply', 1],
    ['screen', 2],
    ['overlay', 3],
    ['darken', 4],
    ['lighten', 5],
    ['color-dodge', 6],
    ['color-burn', 7],
    ['hard-light', 8],
    ['soft-light', 9],
    ['difference', 10],
    ['exclusion', 11],
    ['linear-dodge', 12],
    ['linear-burn', 13],
    ['vivid-light', 14],
    ['pin-light', 15],
    ['hue', 16],
    ['saturation', 17],
    ['color', 18],
    ['luminosity', 19],
    ['linear-light', 20],
    ['hard-mix', 21],
    ['subtract', 22],
    ['divide', 23],
    ['grain-extract', 24],
    ['grain-merge', 25],
  ])('sends %s to the shader branch %i', ([blend, code]) => {
    expect(
      modeUniforms({
        blend,
        composite: 'union',
        blendSpace: 'linear',
        compositeSpace: 'linear',
        legacy: false,
      }).blend,
    ).toBe(code)
  })

  it.for<[CompositeMode, number]>([
    ['union', 0],
    ['clip-to-backdrop', 1],
    ['clip-to-layer', 2],
    ['intersection', 3],
  ])('sends the %s composite to the shader branch %i', ([composite, code]) => {
    expect(
      modeUniforms({
        blend: 'normal',
        composite,
        blendSpace: 'linear',
        compositeSpace: 'linear',
        legacy: false,
      }).composite,
    ).toBe(code)
  })
})
