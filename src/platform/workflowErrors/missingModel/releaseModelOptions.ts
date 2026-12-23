import { isComboInputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import { isCloud } from '@/platform/distribution/types'
import type { ReleaseModelOptions } from '@/platform/workflowErrors/missingModel/missingModelScan'
import { DEPLOYMENT_LISTING_BACKSTOP_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import { couldBootOnDeployment } from '@/platform/workspace/composables/waitForDeploymentPick'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'

export const releaseModelOptions: ReleaseModelOptions = async (
  nodeType,
  widgetName,
  signal,
) => {
  const deploymentPick = useDeploymentPickStore()
  if (deploymentPick.bootDeployment === undefined) {
    await settledWithin(
      deploymentPick.loadOnce(),
      DEPLOYMENT_LISTING_BACKSTOP_MS,
      signal,
    )
  }
  if (signal?.aborted || !deploymentPick.bootDeployment) return undefined
  const input = useNodeDefStore().getNodeDefByName(nodeType)?.inputs[widgetName]
  return input && isComboInputSpec(input) ? input.options : undefined
}

export function cloudReleaseModelOptions(): ReleaseModelOptions | undefined {
  return isCloud && couldBootOnDeployment() ? releaseModelOptions : undefined
}

function settledWithin(
  work: Promise<void>,
  ceilingMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const ceiling = setTimeout(done, ceilingMs)
    signal?.addEventListener('abort', done, { once: true })
    work.then(done, done)

    function done() {
      clearTimeout(ceiling)
      signal?.removeEventListener('abort', done)
      resolve()
    }
  })
}
