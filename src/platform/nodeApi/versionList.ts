import type { Comfy } from '@/platform/extApi/types'

import type { NodeApiRuntime } from './runtime'
import type { VERSION_NAMES } from './versionNames'

/** The name of a served version, as in `/comfy/api/<name>.js`. */
export type VersionName = (typeof VERSION_NAMES)[number]

interface ServedVersion {
  createApi(runtime: NodeApiRuntime): Comfy
}

/** Each served version's builder, loaded the first time a pack imports its module; the one runtime file that names versions. */
export const VERSION_LIST = {
  v4: () => import('./v4/api')
} satisfies Record<VersionName, () => Promise<ServedVersion>>
