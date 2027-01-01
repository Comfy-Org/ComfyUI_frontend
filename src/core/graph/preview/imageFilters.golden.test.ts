import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { applyFilter } from '@/core/graph/preview/imageFilters'
import type { Pixels } from '@/core/graph/preview/imageFilters'

const SIZES = [
  [1, 1],
  [1, 7],
  [7, 1],
  [2, 2],
  [5, 3],
  [3, 5],
  [40, 23],
  [23, 40],
] as const

function noise(width: number, height: number): Pixels {
  let state = width * 31 + height
  const data = new Uint8ClampedArray(width * height * 4).map(() => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state >>> 24
  })
  return { width, height, data }
}

function faintNoise(width: number, height: number): Pixels {
  const { data } = noise(width, height)
  return { width, height, data: data.map((value) => 100 + (value >> 7)) }
}

function digest(
  sources: readonly Pixels[],
  filter: string,
  params: Readonly<Record<string, unknown>>,
): string {
  const hash = createHash('sha256')
  for (const source of sources) {
    const result = applyFilter(source, filter, params)
    expect(result).toBeDefined()
    hash.update(`${result?.width}x${result?.height}:`)
    hash.update(result?.data ?? '')
  }
  return hash.digest('hex').slice(0, 16)
}

describe('applyFilter keeps its exact output bytes', () => {
  it.for([
    ['invert', {}, 'a8d07fa7dd141c57'],
    ['brightness', { factor: 0 }, 'ea65459b3cb5490d'],
    ['brightness', { factor: 0.7 }, 'ec5c0324d7191821'],
    ['brightness', { factor: 1.6 }, 'bd477f1e3d5aeaac'],
    ['contrast', { factor: 0 }, '3e2cabdf3a6230a4'],
    ['contrast', { factor: 0.5 }, '4e5eaf8d792c2d97'],
    ['contrast', { factor: 1.8 }, 'eb9d00bb4bdb2d06'],
    ['flip', { flip_method: 'x-axis: vertically' }, '67590e5672cbfcfd'],
    ['flip', { flip_method: 'y-axis: horizontally' }, 'f1dcdede3d8888ff'],
    ['rotate', { rotation: 'none' }, '3fe84044c822173e'],
    ['rotate', { rotation: '90 degrees' }, 'df36195f16c4febf'],
    ['rotate', { rotation: '180 degrees' }, '86bbd5966552ddea'],
    ['rotate', { rotation: '270 degrees' }, '07189d29e702177e'],
    ['crop', { x: 1, y: 2, width: 3, height: 2 }, '2330c7df32e1b7f8'],
    ['crop', { x: 4, y: 3, width: 99, height: 99 }, '3293b3723fd367f0'],
    ['crop', { x: 99, y: 99, width: 9, height: 9 }, '990043902bd62cbe'],
    ['blur', { blur_radius: 1, sigma: 1 }, 'ada637f7f16eb8c6'],
    ['blur', { blur_radius: 1, sigma: 0.1 }, '3fe84044c822173e'],
    ['blur', { blur_radius: 5, sigma: 1 }, '146b4df1ec298bd8'],
    ['blur', { blur_radius: 5, sigma: 10 }, 'f981cb4ac96421ad'],
    ['blur', { blur_radius: 15, sigma: 2.5 }, '914183d4bd9dff7d'],
    ['blur', { blur_radius: 31, sigma: 0.1 }, '4b041e6a3f5c07d0'],
    ['blur', { blur_radius: 31, sigma: 10 }, 'de4775ea3268dd65'],
    ['blur', { blur_radius: 100, sigma: 1 }, 'fda7d739d719cdfa'],
    ['blur', { blur_radius: 2, sigma: 0.001 }, '3fe84044c822173e'],
    ['blur', { blur_radius: 3, sigma: 1e6 }, 'fcec0340a370fc1e'],
    ['blur', { blur_radius: 2.5, sigma: 1 }, '3282c97f13717099'],
    ['sharpen', { sharpen_radius: 1, sigma: 1, alpha: 1 }, '3a0348468e66d14d'],
    ['sharpen', { sharpen_radius: 3, sigma: 1, alpha: 1 }, 'c8d14756cbea5cfa'],
    [
      'sharpen',
      { sharpen_radius: 3, sigma: 0.1, alpha: 5 },
      'a97a417b8b0d0f00',
    ],
    [
      'sharpen',
      { sharpen_radius: 31, sigma: 10, alpha: 0.2 },
      '70b5ccb9de7c71b7',
    ],
    [
      'sharpen',
      { sharpen_radius: 100, sigma: 1, alpha: 0 },
      '3fe84044c822173e',
    ],
    [
      'sharpen',
      { sharpen_radius: 2, sigma: 0.001, alpha: 1 },
      '3fe84044c822173e',
    ],
    [
      'sharpen',
      { sharpen_radius: 3, sigma: 1e6, alpha: -1 },
      '4f16f5a52e1f3a82',
    ],
    ['quantize', { colors: 1, dither: 'none' }, 'a886fb99f404f2d5'],
    ['quantize', { colors: 16, dither: 'none' }, 'f1853bd06f379e1e'],
    ['quantize', { colors: 256, dither: 'none' }, '4cbcb33195adc57c'],
    ['quantize', { colors: 1, dither: 'floyd-steinberg' }, 'a886fb99f404f2d5'],
    ['quantize', { colors: 16, dither: 'floyd-steinberg' }, 'f42c0266fd5652c7'],
    [
      'quantize',
      { colors: 256, dither: 'floyd-steinberg' },
      'c3f783828c370521',
    ],
    ['quantize', { colors: 1, dither: 'bayer-2' }, 'a886fb99f404f2d5'],
    ['quantize', { colors: 16, dither: 'bayer-2' }, '41dda7c3931504f1'],
    ['quantize', { colors: 256, dither: 'bayer-2' }, 'b621c716a4b88fb2'],
    ['quantize', { colors: 1, dither: 'bayer-4' }, 'a886fb99f404f2d5'],
    ['quantize', { colors: 16, dither: 'bayer-4' }, '55988da62f1b1570'],
    ['quantize', { colors: 256, dither: 'bayer-4' }, 'b621c716a4b88fb2'],
    ['quantize', { colors: 1, dither: 'bayer-8' }, 'a886fb99f404f2d5'],
    ['quantize', { colors: 16, dither: 'bayer-8' }, 'b589935139cc3b2f'],
    ['quantize', { colors: 256, dither: 'bayer-8' }, 'b621c716a4b88fb2'],
    ['quantize', { colors: 1, dither: 'bayer-16' }, 'a886fb99f404f2d5'],
    ['quantize', { colors: 16, dither: 'bayer-16' }, 'b589935139cc3b2f'],
    ['quantize', { colors: 256, dither: 'bayer-16' }, 'b621c716a4b88fb2'],
    ['quantize', { colors: 2, dither: 'bayer-2' }, '17ae2d0d95507e18'],
    ['quantize', { colors: 2, dither: 'bayer-4' }, 'daf09c04adf96a66'],
    ['quantize', { colors: 2, dither: 'bayer-8' }, 'b3211b3026b949c9'],
    ['quantize', { colors: 2, dither: 'bayer-16' }, '026a029a6daf04f9'],
  ] as const)('%s with %o', ([filter, params, expected]) => {
    const sources = SIZES.map(([width, height]) => noise(width, height))

    expect(digest(sources, filter, params)).toBe(expected)
  })

  it('sharpens faint detail without single-precision rounding', () => {
    const params = { sharpen_radius: 3, sigma: 1, alpha: 10 }

    expect(digest([faintNoise(160, 120)], 'sharpen', params)).toBe(
      '72a222dd44e270a2',
    )
  })
})
