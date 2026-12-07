import type { CustomDeploymentOfferKind } from '@comfyorg/telemetry/types'
import { toRaw, watch } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { trackBuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import type { BuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'

const offersShownPerDrop = new WeakMap<object, Set<CustomDeploymentOfferKind>>()

function currentDrop(): object | null {
  const drop =
    useMissingNodesErrorStore().missingNodesError ??
    useWorkflowStore().activeWorkflow
  return drop ? toRaw(drop) : null
}

function shownBefore(offer: CustomDeploymentOfferKind): boolean {
  const drop = currentDrop()
  if (drop === null) return false
  const shown = offersShownPerDrop.get(drop) ?? new Set()
  if (shown.has(offer)) return true
  offersShownPerDrop.set(drop, shown.add(offer))
  return false
}

/** Tracks each offer once per workflow drop, from whichever surface shows it first: the issues toast and the dialog showing Create for one drop count once, and only a change to Switch counts again. */
export function watchBuildOfferShown(shown: () => BuildOfferShown | null) {
  watch(
    shown,
    (current) => {
      if (current === null || shownBefore(current.offer)) return
      trackBuildOfferShown(current)
    },
    { immediate: true }
  )
}
