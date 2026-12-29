import type { Pixels } from '@/core/graph/preview/imageFilters'

export interface ImageFilterRequest {
  readonly pixels: Pixels
  readonly filter: string
  readonly params: Readonly<Record<string, unknown>>
}

export type ImageFilterResponse = Pixels | undefined
