/**
 * Utilities for extracting workflows from different sources
 * Supports both job-based and asset-based workflow extraction
 */

import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getAssetUrl } from '@/platform/assets/utils/assetUrlUtil'
import { isCloud } from '@/platform/distribution/types'
import {
  getJobApiPrompt,
  getJobWorkflow,
} from '@/platform/queue/services/jobOutputCache'
import { api } from '@/scripts/api'
import { IncompleteMetadataScan } from '@/scripts/metadata/exif'
import { JxlReadError } from '@/scripts/metadata/jxl'
import { getWorkflowDataFromFile } from '@/scripts/metadata/parser'
import { parseJsonWithNonFinite } from '@/utils/jsonUtil'

function fetchAssetFile(asset: AssetItem): Promise<Response> {
  return isCloud && asset.hash
    ? api.fetchApi(`/assets/${asset.id}/content`)
    : fetch(getAssetUrl(asset))
}

/**
 * Extract workflow from AssetItem using jobs API
 * For output assets: uses jobs API (getJobWorkflow)
 * For input assets: extracts from file metadata
 *
 * @param asset The asset item to extract workflow from
 * @returns WorkflowSource with workflow and generated filename
 *
 * @example
 * const asset = { name: 'output.png', user_metadata: { jobId: '123' } }
 * const { workflow, filename } = await extractWorkflowFromAsset(asset)
 */
export async function extractWorkflowFromAsset(asset: AssetItem): Promise<{
  workflow: ComfyWorkflowJSON | null
  filename: string
}> {
  const baseFilename = asset.name.replace(/\.[^/.]+$/, '.json')

  const metadata = getOutputAssetMetadata(asset.user_metadata)
  if (metadata?.jobId) {
    const workflow = await getJobWorkflow(metadata.jobId)
    if (workflow || !useFeatureFlags().flags.lineagePanelEnabled)
      return { workflow: workflow ?? null, filename: baseFilename }
  }

  try {
    const response = await fetchAssetFile(asset)
    if (!response.ok) {
      return { workflow: null, filename: baseFilename }
    }

    const blob = await response.blob()
    const file = new File([blob], asset.name, { type: blob.type })

    const workflowData = await getWorkflowDataFromFile(file)
    if (workflowData instanceof IncompleteMetadataScan)
      return { workflow: null, filename: baseFilename }
    if (workflowData instanceof JxlReadError) {
      reportError(workflowData, {
        errorType: 'error_reading_jxl_metadata',
        surface: 'assets',
      })
      return { workflow: null, filename: baseFilename }
    }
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

/**
 * Extract the API-format graph stored for an output asset's job
 *
 * Only jobs submitted through the API expose one, so this is the fallback for
 * assets whose job embeds no editor workflow. The graph is returned
 * unvalidated — callers gate it with `app.isApiJson` before loading it.
 *
 * @param asset The asset item to extract the API graph from
 * @returns The stored API-format graph, or undefined when there is none
 */
export async function extractApiPromptFromAsset(
  asset: AssetItem,
): Promise<unknown> {
  const metadata = getOutputAssetMetadata(asset.user_metadata)
  if (!metadata?.jobId) return undefined

  return await getJobApiPrompt(metadata.jobId)
}

/**
 * Check if a file format supports embedded workflow metadata
 * Useful for UI to show/hide workflow-related options
 *
 * @param filename The filename to check
 * @returns true if the format can contain workflow metadata
 *
 * @example
 * supportsWorkflowMetadata('image.png') // true
 * supportsWorkflowMetadata('image.jpg') // false
 */
export function supportsWorkflowMetadata(filename: string): boolean {
  const lower = filename.toLowerCase()
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.jxl') ||
    lower.endsWith('.flac') ||
    lower.endsWith('.json')
  )
}
