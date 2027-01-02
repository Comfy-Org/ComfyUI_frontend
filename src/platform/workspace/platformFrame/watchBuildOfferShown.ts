import type { CustomDeploymentOfferKind } from '@comfyorg/telemetry/types'
import { toRaw, watch } from 'vue'

import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { trackBuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import type { BuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'

interface ShownForDrop {
  drop: number
  offers: Set<CustomDeploymentOfferKind>
}

const shownPerPage = new WeakMap<object, ShownForDrop>()

function shownBefore(
  page: object,
  drop: number,
  offer: CustomDeploymentOfferKind,
): boolean {
  const known = shownPerPage.get(page)
  const shown =
    known?.drop === drop ? known : { drop, offers: new Set<typeof offer>() }
  shownPerPage.set(page, shown)
  if (shown.offers.has(offer)) return true
  shown.offers.add(offer)
  return false
}

/** Tracks each offer once per appearance of missing nodes, from whichever surface shows it first: the issues toast and the dialog showing Create for one drop count once, and only a change to Switch counts again. */
export function watchBuildOfferShown(shown: () => BuildOfferShown | null) {
  const missingNodes = useMissingNodesErrorStore()
  const page = toRaw(missingNodes)
  watch(
    () => [shown(), missingNodes.appearances] as const,
    ([current, drop]) => {
      if (current === null || shownBefore(page, drop, current.offer)) return
      trackBuildOfferShown(current)
    },
    { immediate: true },
  )
}
