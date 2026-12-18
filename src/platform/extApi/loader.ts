import { createComfyExtApiHost } from './hostAdapter'
import { setActiveExtensionRuntime } from './registryAccess'
import { createExtensionRuntime } from './runtime'
import type { ExtensionRuntime } from './runtime'

let sharedRuntime: ExtensionRuntime | undefined

export function getSharedExtensionRuntime(): ExtensionRuntime {
  if (!sharedRuntime) {
    sharedRuntime = createExtensionRuntime(createComfyExtApiHost())
    setActiveExtensionRuntime(sharedRuntime)
  }
  return sharedRuntime
}
