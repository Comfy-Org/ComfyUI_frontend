import type { JobDetail } from '@comfyorg/api-client/jobs/jobTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'

import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'
import { getPreviewableOutputsFromJobDetail } from '@/platform/queue/services/jobOutputCache'

function outputAssetId(output: AugmentedResultItem): string | undefined {
  return 'asset_id' in output && typeof output.asset_id === 'string'
    ? output.asset_id
    : output.id
}

/** The asset id of the output a job's row previews, which the jobs list leaves out. */
export function jobPreviewAssetId(
  detail: JobDetail,
  preview: AugmentedResultItem,
): string | undefined {
  const previewKey = getOutputKey(preview)
  if (!previewKey) return undefined
  const previewed = getPreviewableOutputsFromJobDetail(detail).find(
    (output) =>
      output.type === preview.type && getOutputKey(output) === previewKey,
  )
  return previewed && outputAssetId(previewed)
}
