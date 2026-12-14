import type { HubWorkflowDetail, AssetInfo } from '@comfyorg/ingest-types'
import { zGetHubWorkflowResponse } from '@comfyorg/ingest-types/zod'

import { assetService } from '@/platform/assets/services/assetService'
import type {
  PublishPrefill,
  SharedWorkflowPayload,
  WorkflowPublishResult,
  WorkflowPublishStatus
} from '@/platform/workflow/sharing/types/shareTypes'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import type { ThumbnailType } from '@/platform/workflow/sharing/types/comfyHubTypes'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import {
  zPublishRecordResponse,
  zSharedWorkflowResponse
} from '@/platform/workflow/sharing/schemas/shareSchemas'
import { t } from '@/i18n'
import { errorResponseFromBody } from '@/platform/remote/comfyui/errors'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'

class SharedWorkflowLoadError extends Error {
  readonly status: number | null

  constructor(status: number | null, message?: string) {
    super(message ?? `Failed to load shared workflow: ${status ?? 'unknown'}`)
    this.name = 'SharedWorkflowLoadError'
    this.status = status
  }

  get isRetryable(): boolean {
    if (this.status === null) return true
    return this.status >= 500 || this.status === 408 || this.status === 429
  }
}

function mapApiThumbnailType(
  value: 'image' | 'video' | 'image_comparison' | null | undefined
): ThumbnailType | undefined {
  if (!value) return undefined
  if (value === 'image_comparison') return 'imageComparison'
  return value
}

function extractPrefill(fields: HubWorkflowDetail): PublishPrefill | null {
  const name = fields.name
  const description = fields.description
  const tags = fields.tags?.map((tag) => tag.display_name)
  const models = fields.models?.map((model) => model.name)
  const customNodes = fields.custom_nodes?.map((node) => node.name)
  const thumbnailType = mapApiThumbnailType(fields.thumbnail_type)
  const thumbnailUrl = fields.thumbnail_url
  const thumbnailComparisonUrl = fields.thumbnail_comparison_url
  const sampleImageUrls = fields.sample_image_urls
  const tutorialUrl = fields.tutorial_url
  const metadata =
    fields.metadata && Object.keys(fields.metadata).length > 0
      ? fields.metadata
      : undefined

  if (
    !name &&
    !description &&
    !tags?.length &&
    !models?.length &&
    !customNodes?.length &&
    !thumbnailType &&
    !thumbnailUrl &&
    !thumbnailComparisonUrl &&
    !sampleImageUrls?.length &&
    !tutorialUrl &&
    !metadata
  ) {
    return null
  }

  return {
    name,
    description,
    tags,
    models,
    customNodes,
    thumbnailType,
    thumbnailUrl,
    thumbnailComparisonUrl,
    sampleImageUrls,
    tutorialUrl,
    metadata
  }
}

function decodeHubWorkflowPrefill(payload: unknown): PublishPrefill | null {
  const result = zGetHubWorkflowResponse.safeParse(payload)
  if (!result.success) return null
  return extractPrefill(result.data)
}

function decodePublishRecord(payload: unknown) {
  const result = zPublishRecordResponse.safeParse(payload)
  if (!result.success) return null
  const r = result.data
  return {
    workflowId: r.workflow_id,
    shareId: r.share_id ?? undefined,
    listed: r.listed,
    publishedAt: parsePublishedAt(r.publish_time),
    shareUrl: r.share_id ? normalizeShareUrl(r.share_id) : undefined,
    prefill: null
  }
}

function parsePublishedAt(value: string | null | undefined): Date | null {
  if (!value) return null

  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function normalizeShareUrl(shareId: string): string {
  const queryString = `share=${encodeURIComponent(shareId)}`
  if (typeof window === 'undefined' || !window.location.origin) {
    return `/?${queryString}`
  }

  const normalizedUrl = new URL(window.location.href)
  normalizedUrl.search = queryString
  normalizedUrl.hash = ''
  return normalizedUrl.toString()
}

function decodeSharedWorkflowPayload(
  payload: unknown
): SharedWorkflowPayload | null {
  const result = zSharedWorkflowResponse.safeParse(payload)
  if (!result.success) return null
  const r = result.data
  return {
    shareId: r.share_id,
    workflowId: r.workflow_id,
    name: r.name,
    listed: r.listed,
    publishedAt: r.publish_time ? parsePublishedAt(r.publish_time) : null,
    workflowJson: r.workflow_json as ComfyWorkflowJSON,
    assets: r.assets
  }
}

const UNPUBLISHED = {
  isPublished: false,
  shareId: null,
  shareUrl: null,
  publishedAt: null,
  prefill: null
} as const satisfies WorkflowPublishStatus

export type WorkflowPublishOutcome =
  | ({ ok: true } & WorkflowPublishResult)
  | { ok: false; reason: 'project_content_not_publishable'; message: string }

export function useWorkflowShareService() {
  async function fetchHubWorkflowPrefill(
    shareId: string
  ): Promise<PublishPrefill | null> {
    const response = await api.fetchApi(
      `/hub/workflows/${encodeURIComponent(shareId)}`
    )
    if (!response.ok) {
      throw new Error(
        `Failed to fetch hub workflow details: ${response.status}`
      )
    }

    const prefill = decodeHubWorkflowPrefill(await response.json())
    return prefill
  }

  async function publishWorkflow(
    workflowPath: string,
    shareableAssets: AssetInfo[]
  ): Promise<WorkflowPublishOutcome> {
    const assetIds = shareableAssets.map((a) => a.id)
    const response = await api.fetchApi(
      `/userdata/${encodeURIComponent(workflowPath)}/publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_ids: assetIds })
      }
    )

    if (!response.ok) {
      const body = await response.json().catch(() => null)
      const error = errorResponseFromBody(
        body,
        `Failed to publish workflow: ${response.status}`
      )
      if (error.code === 'project_content_not_publishable') {
        return {
          ok: false,
          reason: 'project_content_not_publishable',
          message: t('projects.errors.contentNotPublishable')
        }
      }
      throw new Error(`Failed to publish workflow: ${response.status}`)
    }

    const record = decodePublishRecord(await response.json())
    if (!record?.shareId || !record.publishedAt) {
      throw new Error('Failed to publish workflow: invalid response')
    }

    return {
      ok: true,
      shareId: record.shareId,
      shareUrl: normalizeShareUrl(record.shareId),
      publishedAt: record.publishedAt
    }
  }

  async function getPublishStatus(
    workflowPath: string
  ): Promise<WorkflowPublishStatus> {
    const response = await api.fetchApi(
      `/userdata/${encodeURIComponent(workflowPath)}/publish`
    )
    if (!response.ok) {
      if (response.status === 404) return UNPUBLISHED
      throw new Error(
        `Failed to fetch publish status: ${response.status} ${response.statusText}`
      )
    }

    const json = await response.json()
    const record = decodePublishRecord(json)
    if (!record || !record.shareId || !record.publishedAt) return UNPUBLISHED

    let prefill: PublishPrefill | null = record.prefill
    if (shouldFetchPrefill(record.listed, prefill)) {
      try {
        prefill = await fetchHubWorkflowPrefill(record.shareId)
      } catch {
        prefill = null
      }
    }

    return {
      isPublished: true,
      shareId: record.shareId,
      shareUrl: normalizeShareUrl(record.shareId),
      publishedAt: record.publishedAt,
      prefill
    }
  }

  async function getShareableAssets(
    includingPublic = false
  ): Promise<AssetInfo[]> {
    if (!useApp().isGraphReady) return []

    const graph = useApp().rootGraph
    const { output } = await useApp().graphToPrompt(graph)
    const { assets } = await api.getShareableAssets(output)

    return includingPublic ? assets : assets.filter((asset) => !asset.public)
  }

  async function getSharedWorkflow(
    shareId: string
  ): Promise<SharedWorkflowPayload> {
    let response: Response
    try {
      response = await api.fetchApi(
        `/workflows/published/${encodeURIComponent(shareId)}`
      )
    } catch {
      throw new SharedWorkflowLoadError(
        null,
        'Failed to load shared workflow: network error'
      )
    }

    if (!response.ok) {
      throw new SharedWorkflowLoadError(response.status)
    }

    const workflow = decodeSharedWorkflowPayload(await response.json())
    if (!workflow) {
      throw new Error('Failed to load shared workflow: invalid response')
    }

    return workflow
  }

  async function importPublishedAssets(
    assetIds: string[],
    shareId?: string
  ): Promise<void> {
    const result = await assetService.importPublishedAssets({
      published_asset_ids: assetIds,
      ...(shareId ? { share_id: shareId } : {})
    })

    if (!result.ok) {
      throw new Error(
        `Failed to import assets: ${result.status ?? 'network error'}`
      )
    }

    await useAssetsStore().inputAssets.invalidate()
  }

  return {
    publishWorkflow,
    getPublishStatus,
    getShareableAssets,
    getSharedWorkflow,
    importPublishedAssets
  }
}

function shouldFetchPrefill(listed: boolean, prefill: PublishPrefill | null) {
  return listed && !prefill
}
