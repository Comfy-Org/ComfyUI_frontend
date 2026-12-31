import { describe, expect, it } from 'vitest'

import { applyFilter } from '@/core/graph/preview/imageFilters'
import type { Pixels } from '@/core/graph/preview/imageFilters'

import backend from './__fixtures__/backendFilterOutputs.json'

function pixels(width: number, height: number, rgb: readonly number[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data.set(rgb.slice(i * 3, i * 3 + 3), i * 4)
    data[i * 4 + 3] = 255
  }
  return { width, height, data }
}

function rgbOf(result: Pixels | undefined): number[] {
  const data = result?.data ?? []
  return Array.from(data).filter((_, i) => i % 4 !== 3)
}

function largestDifference(actual: number[], expected: number[]): number {
  expect(actual).toHaveLength(expected.length)
  return Math.max(...actual.map((v, i) => Math.abs(v - expected[i])))
}

describe('applyFilter matches the backend node', () => {
  const { width, height, source } = backend.filters
  const edge = pixels(width, height, source)

  it.for([
    ['blur', { blur_radius: 1, sigma: 1 }, backend.filters.blur_r1_s1],
    ['blur', { blur_radius: 2, sigma: 0.5 }, backend.filters.blur_r2_s05],
    [
      'sharpen',
      { sharpen_radius: 1, sigma: 1, alpha: 1 },
      backend.filters.sharpen_r1_s1_a1,
    ],
    [
      'sharpen',
      { sharpen_radius: 2, sigma: 1.5, alpha: 0.2 },
      backend.filters.sharpen_r2_s15_a02,
    ],
    ['brightness', { factor: 0.7 }, backend.filters.brightness_07],
    ['brightness', { factor: 1.6 }, backend.filters.brightness_16],
    ['contrast', { factor: 0.5 }, backend.filters.contrast_05],
    ['contrast', { factor: 1.8 }, backend.filters.contrast_18],
  ] as const)('%s with %o', ([filter, params, expected]) => {
    const actual = rgbOf(applyFilter(edge, filter, params))

    expect(largestDifference(actual, [...expected])).toBeLessThanOrEqual(1)
  })

  it.for([
    [
      'flip',
      { flip_method: 'x-axis: vertically' },
      [6, 5],
      backend.filters.flip_x,
    ],
    [
      'flip',
      { flip_method: 'y-axis: horizontally' },
      [6, 5],
      backend.filters.flip_y,
    ],
    ['rotate', { rotation: '90 degrees' }, [5, 6], backend.filters.rotate_90],
    ['rotate', { rotation: '180 degrees' }, [6, 5], backend.filters.rotate_180],
    ['rotate', { rotation: '270 degrees' }, [5, 6], backend.filters.rotate_270],
    ['rotate', { rotation: 'none' }, [6, 5], backend.filters.source],
  ] as const)(
    '%s with %o moves every pixel as the backend does',
    ([filter, params, size, expected]) => {
      const result = applyFilter(edge, filter, params)

      expect([result?.width, result?.height]).toEqual(size)
      expect(rgbOf(result)).toEqual(expected)
    },
  )

  it.for(['none', 'floyd-steinberg', 'bayer-2', 'bayer-4'] as const)(
    'quantizes two color clusters to two colors with %s dithering',
    (dither) => {
      const clusters = pixels(4, 4, backend.quantize.clusters)

      const actual = rgbOf(
        applyFilter(clusters, 'quantize', { colors: 2, dither }),
      )

      expect(actual).toEqual(backend.quantize[`clusters_2_${dither}`])
    },
  )

  it.for([
    ['inside the image', { x: 1, y: 2, width: 3, height: 2 }, 3, 2],
    [
      'past its right and bottom edges',
      { x: 4, y: 3, width: 9, height: 9 },
      2,
      2,
    ],
    ['starting beyond the image', { x: 99, y: 99, width: 9, height: 9 }, 1, 1],
  ] as const)(
    'crops a region %s as the backend slices it',
    ([, region, w, h]) => {
      const left = Math.min(region.x, width - 1)
      const top = Math.min(region.y, height - 1)
      const expected = Array.from({ length: h }, (_, row) =>
        source.slice(
          ((top + row) * width + left) * 3,
          ((top + row) * width + left + w) * 3,
        ),
      ).flat()

      const result = applyFilter(edge, 'crop', region)

      expect([result?.width, result?.height]).toEqual([w, h])
      expect(rgbOf(result)).toEqual(expected)
    },
  )

  it('quantizes an image where every pixel has its own color', () => {
    const side = 512
    const data = new Uint8ClampedArray(side * side * 4).map((_, i) =>
      i % 4 === 3 ? 255 : ((i >> 2) >> ((i % 4) * 8)) & 255,
    )

    const result = applyFilter(
      { width: side, height: side, data },
      'quantize',
      {
        colors: 4,
        dither: 'none',
      },
    )

    const colors = new Set(
      Array.from({ length: side * side }, (_, i) =>
        result?.data.slice(i * 4, i * 4 + 3).join(),
      ),
    )
    expect(colors.size).toBe(4)
  })

  it('keeps the alpha channel', () => {
    const translucent = pixels(width, height, source)
    translucent.data[3] = 7

    const result = applyFilter(translucent, 'sharpen', {
      sharpen_radius: 1,
      sigma: 1,
      alpha: 1,
    })

    expect(result?.data[3]).toBe(7)
  })

  it('cannot render a filter it does not know or missing params', () => {
    expect(applyFilter(edge, 'noise', { seed: 1, strength: 0.5 })).toBe(
      undefined,
    )
    expect(applyFilter(edge, 'blur', { blur_radius: 1 })).toBe(undefined)
  })
})
