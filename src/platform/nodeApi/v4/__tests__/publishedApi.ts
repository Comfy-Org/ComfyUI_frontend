import { onTestFinished } from 'vitest'

import type { Comfy as ServedComfy } from '@/platform/extApi/types'
import { getSharedExtensionRuntime } from '@/platform/extApi/loader'
import { useNodeApiHost } from '@/platform/nodeApi/nodeApiHost'
import { useComfyApiStore } from '@/platform/nodeApi/v4/comfyApiStore'
import type { ComfyHandles } from '@/platform/nodeApi/v4/types'

const NODE_API_LOADER = Symbol.for('comfyui.nodeApi')

/** V4's internal handles from the store, published; not the `comfy` a pack imports. */
export function v4Handles(): ComfyHandles {
  const store = useComfyApiStore()
  store.host.publish()
  return store.comfy
}

/** The `comfy` a pack imports from `/comfy/api/v4.js`, through the loader the host installs. */
export function servedApi(): Promise<ServedComfy> {
  const host = useNodeApiHost()
  onTestFinished(() => {
    Reflect.deleteProperty(globalThis, NODE_API_LOADER)
    const runtime = getSharedExtensionRuntime()
    for (const packId of runtime.activePacks()) runtime.deactivatePack(packId)
  })
  host.publish()
  return host.load('v4')
}

/** V4's internal handles once a pack has imported `/comfy/api/v4.js`, so what the host drives reaches them. */
export async function joinedV4Handles(): Promise<ComfyHandles> {
  await servedApi()
  return useComfyApiStore().comfy
}
