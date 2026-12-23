import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getAssetUrl } from '@/platform/assets/utils/assetUrlUtil'
import {
  getJobApiPrompt,
  getJobWorkflow,
} from '@/platform/queue/services/jobOutputCache'
import { getWorkflowDataFromFile } from '@/scripts/metadata/parser'
import { parseJsonWithNonFinite } from '@/utils/jsonUtil'

export async function extractWorkflowFromAsset(asset: AssetItem): Promise<{
  workflow: ComfyWorkflowJSON | null
  filename: string
}> {
  const baseFilename = asset.name.replace(/\.[^/.]+$/, '.json')

  const metadata = getOutputAssetMetadata(asset.user_metadata)
  if (metadata?.jobId) {
    const workflow = await getJobWorkflow(metadata.jobId)
    return { workflow: workflow ?? null, filename: baseFilename }
  }

  try {
    const fileUrl = getAssetUrl(asset)
    const response = await fetch(fileUrl)
    if (!response.ok) {
      return { workflow: null, filename: baseFilename }
    }

    const blob = await response.blob()
    const file = new File([blob], asset.name, { type: blob.type })

    const workflowData = await getWorkflowDataFromFile(file)
    if (workflowData?.workflow) {
      const workflow =
        typeof workflowData.workflow === 'string'
          ? parseJsonWithNonFinite<ComfyWorkflowJSON>(workflowData.workflow)
          : (workflowData.workflow as ComfyWorkflowJSON)

      return {
        workflow,
        filename: baseFilename,
      }
    }
  } catch (error) {
    console.error('Failed to extract workflow from asset:', error)
  }

  return {
    workflow: null,
    filename: baseFilename,
  }
}

export async function extractApiPromptFromAsset(
  asset: AssetItem,
): Promise<unknown> {
  const metadata = getOutputAssetMetadata(asset.user_metadata)
  if (!metadata?.jobId) return undefined

  return await getJobApiPrompt(metadata.jobId)
}

export function supportsWorkflowMetadata(filename: string): boolean {
  const lower = filename.toLowerCase()
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.flac') ||
    lower.endsWith('.json')
  )
}
