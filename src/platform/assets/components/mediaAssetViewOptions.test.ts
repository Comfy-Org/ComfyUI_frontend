import { describe, expect, it } from 'vitest'

import {
  getMediaAssetCardColumns,
  getMediaAssetGridColumns,
  MEDIA_ASSET_GRID_MODE,
} from '@/platform/assets/components/mediaAssetViewOptions'
import type { MediaAssetGridMode } from '@/platform/assets/components/mediaAssetViewOptions'

describe('getMediaAssetGridColumns', () => {
  it.for([
    { mode: MEDIA_ASSET_GRID_MODE.gridSmall, minWidth: 128 },
    { mode: MEDIA_ASSET_GRID_MODE.grid, minWidth: 240 },
  ] satisfies Array<{ mode: MediaAssetGridMode; minWidth: number }>)(
    'uses a $minWidth px minimum width for $mode',
    ({ mode, minWidth }) => {
      expect(getMediaAssetGridColumns(mode)).toBe(
        `repeat(auto-fill, minmax(min(${minWidth}px, 30vw), 1fr))`,
      )
    },
  )
})

describe('getMediaAssetCardColumns', () => {
  it.for([
    { cardSize: 'small', minWidth: 88 },
    { cardSize: 'medium', minWidth: 128 },
    { cardSize: 'large', minWidth: 240 },
  ] as const)(
    'uses a $minWidth px minimum width for $cardSize cards',
    ({ cardSize, minWidth }) => {
      expect(getMediaAssetCardColumns(cardSize)).toBe(
        `repeat(auto-fill, minmax(min(${minWidth}px, 100%), 1fr))`,
      )
    },
  )
})
