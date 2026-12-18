import type { ComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import { useComfyApiStore } from '@/platform/nodeApi/v4/comfyApiStore'
import type { ServedPack } from '@/platform/nodeApi/shared/versionHost'
import type { ComfyHandles, PackHandle } from '@/platform/nodeApi/v4/types'

export const TEST_PACK: ServedPack = {
  segment: 'test-pack',
  id: 'test-pack',
  version: '1.0.0'
}

export function moduleUrl(segment: string, file = 'main.js'): string {
  return new URL(`/extensions/${segment}/${file}`, window.location.href).href
}

export function registerTestPack(
  { comfy, host }: Pick<ComfyApi, 'comfy' | 'host'>,
  served: ServedPack = TEST_PACK
): PackHandle {
  host.providePacks([served])
  return comfy.registerPack({ url: moduleUrl(served.segment) })
}

export function registerPublishedTestPack(
  comfy: ComfyHandles,
  served: ServedPack = TEST_PACK
): PackHandle {
  useComfyApiStore().host.providePacks([served])
  return comfy.registerPack({ url: moduleUrl(served.segment) })
}
