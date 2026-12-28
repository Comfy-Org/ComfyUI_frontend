import { z } from 'zod'

export const MEDIA_ASSET_VIEW_MODE = {
  list: 'list',
  gridSmall: 'grid-small',
  grid: 'grid',
} as const

// TODO: Introduce a shared ValueOf<T> for object-value unions across the codebase.
export type MediaAssetViewMode =
  (typeof MEDIA_ASSET_VIEW_MODE)[keyof typeof MEDIA_ASSET_VIEW_MODE]

export const MEDIA_ASSET_CARD_SIZES = ['small', 'medium', 'large'] as const

export type MediaAssetCardSize = (typeof MEDIA_ASSET_CARD_SIZES)[number]

const zMediaAssetViewSettings = z.object({
  layout: z.enum(['grid', 'list']),
  cardSize: z.enum(MEDIA_ASSET_CARD_SIZES),
})

export type MediaAssetViewSettings = z.infer<typeof zMediaAssetViewSettings>

export function isMediaAssetViewSettings(
  value: unknown,
): value is MediaAssetViewSettings {
  return zMediaAssetViewSettings.safeParse(value).success
}

export function toMediaAssetViewSettings(
  viewMode: MediaAssetViewMode,
): MediaAssetViewSettings {
  return {
    layout: viewMode === MEDIA_ASSET_VIEW_MODE.list ? 'list' : 'grid',
    cardSize: viewMode === MEDIA_ASSET_VIEW_MODE.gridSmall ? 'medium' : 'large',
  }
}

const CARD_MIN_WIDTH: Record<MediaAssetCardSize, number> = {
  small: 88,
  medium: 128,
  large: 240,
}

export function getMediaAssetGridColumns(cardSize: MediaAssetCardSize): string {
  return `repeat(auto-fill, minmax(min(${CARD_MIN_WIDTH[cardSize]}px, 30vw), 1fr))`
}
