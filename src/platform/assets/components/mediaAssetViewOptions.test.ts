import { describe, expect, it } from 'vitest'

import { getMediaAssetGridColumns } from '@/platform/assets/components/mediaAssetViewOptions'

describe('getMediaAssetGridColumns', () => {
  it.for([
    { cardSize: 'small', minWidth: 88 },
    { cardSize: 'medium', minWidth: 128 },
    { cardSize: 'large', minWidth: 240 },
  ] as const)(
    'uses a $minWidth px minimum width for $cardSize cards',
    ({ cardSize, minWidth }) => {
      expect(getMediaAssetGridColumns(cardSize)).toBe(
        `repeat(auto-fill, minmax(min(${minWidth}px, 30vw), 1fr))`,
      )
    },
  )
})
