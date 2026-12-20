import { onUnmounted, readonly, shallowRef } from 'vue'

import type {
  SsoRequiredTrigger,
  SsoSurface,
} from '@comfyorg/account-core/telemetry'

import type { SsoRequiredContext } from '@/platform/auth/sso/ssoRequiredContext'
import {
  abandonSsoFlow,
  trackSsoRequiredShown,
} from '@/platform/auth/sso/ssoTelemetry'

const hostSurfaces: SsoSurface[] = []
const notice = shallowRef<SsoRequiredContext>()

export function presentInline(
  context: SsoRequiredContext,
  trigger: SsoRequiredTrigger,
): boolean {
  const surface = hostSurfaces.at(-1)
  if (!surface) return false
  if (!notice.value) trackSsoRequiredShown(surface, trigger, 'notice')
  notice.value = { ...notice.value, ...context }
  return true
}

export function useSsoRequiredInlineHost(surface: SsoSurface) {
  hostSurfaces.push(surface)
  onUnmounted(() => {
    hostSurfaces.splice(hostSurfaces.lastIndexOf(surface), 1)
    if (notice.value) abandonSsoFlow()
    notice.value = undefined
  })
  return { notice: readonly(notice) }
}
