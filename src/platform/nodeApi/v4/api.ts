import { STABLE } from '@/platform/extApi/types'
import type { Comfy } from '@/platform/extApi/types'
import { versionMembers } from '@/platform/nodeApi/versionMembers'

import { FEATURES, VERSION } from './features'

/** Builds the frozen `comfy` that `/comfy/api/v4.js` exports. */
export function createApi(): Comfy {
  return Object.freeze({ STABLE, ...versionMembers(VERSION, FEATURES) })
}
