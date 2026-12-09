import type { ApiVersion } from '@/platform/extApi/types'

/** The version `/comfy/api/v4.js` serves. */
export const VERSION: ApiVersion = Object.freeze([4, 0, 0])

/** Each additive feature shipped beneath 4.0, with the patch that added it; none in 4.0.0. */
export const FEATURES: ReadonlyMap<string, ApiVersion> = new Map()
