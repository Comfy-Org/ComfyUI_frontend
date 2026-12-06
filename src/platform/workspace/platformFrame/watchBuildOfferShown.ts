import { isEqual } from 'es-toolkit'
import { watch } from 'vue'

import { trackBuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import type { BuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'

/** Tracks the offer as shown on setup and each time what it shows changes; a null while it has no offer is skipped, so coming back to the same offer is not shown again. */
export function watchBuildOfferShown(shown: () => BuildOfferShown | null) {
  let lastShown: BuildOfferShown | null = null
  watch(
    shown,
    (current) => {
      if (current === null || isEqual(current, lastShown)) return
      lastShown = current
      trackBuildOfferShown(current)
    },
    { immediate: true }
  )
}
