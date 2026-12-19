import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { getHistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import type { HistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'

export type OutputStackListItem = {
  id: string
  asset: AssetItem
  isChild?: boolean
}

type UseOutputStacksOptions = {
  assets: Ref<AssetItem[]>
}

function withParentCanModify(
  child: AssetItem,
  canModify: boolean | undefined
): AssetItem {
  if (typeof child.can_modify === 'boolean') return child
  if (typeof canModify !== 'boolean') return child
  return { ...child, can_modify: canModify }
}

export function useOutputStacks({ assets }: UseOutputStacksOptions) {
  const expandedStackJobIds = ref<Set<string>>(new Set())
  const stackChildrenByJobId = ref<Record<string, AssetItem[]>>({})
  const loadingStackJobIds = ref<Set<string>>(new Set())

  const historyRevisions = new Map<string, HistoryOutputSource>()
  const stackParents = new Map<string, AssetItem>()

  /** Applies a parent's refreshed timing and workflow to its loaded children. */
  function refreshChildMetadata(jobId: string, parent: AssetItem) {
    const metadata = getOutputAssetMetadata(parent.user_metadata)
    stackParents.set(jobId, parent)
    if (!Object.hasOwn(stackChildrenByJobId.value, jobId) || !metadata) return
    const children = stackChildrenByJobId.value[jobId]
    stackChildrenByJobId.value[jobId] = children.map((child) => ({
      ...child,
      created_at: parent.created_at,
      updated_at: parent.created_at,
      user_metadata: {
        ...child.user_metadata,
        executionTimeInSeconds: metadata.executionTimeInSeconds,
        workflow: metadata.workflow
      }
    }))
  }

  watch(
    assets,
    (items) => {
      if (!historyRevisions.size) return
      const parents = new Map(
        items.flatMap((asset) => {
          const metadata = getOutputAssetMetadata(asset.user_metadata)
          const revision = metadata && getHistoryOutputSource(metadata)
          return revision
            ? [[metadata.jobId, { revision, asset }] as const]
            : []
        })
      )
      for (const [jobId, revision] of historyRevisions) {
        const parent = parents.get(jobId)
        if (parent?.revision === revision) {
          if (stackParents.get(jobId) !== parent.asset) {
            refreshChildMetadata(jobId, parent.asset)
          }
          continue
        }
        historyRevisions.delete(jobId)
        stackParents.delete(jobId)
        delete stackChildrenByJobId.value[jobId]
        expandedStackJobIds.value.delete(jobId)
        loadingStackJobIds.value.delete(jobId)
      }
    },
    { flush: 'sync' }
  )

  const assetItems = computed<OutputStackListItem[]>(() => {
    const items: OutputStackListItem[] = []

    for (const asset of assets.value) {
      const jobId = getStackJobId(asset)
      items.push({
        id: asset.id,
        asset
      })

      if (!jobId || !expandedStackJobIds.value.has(jobId)) {
        continue
      }

      const children = stackChildrenByJobId.value[jobId] ?? []
      for (const child of children) {
        items.push({
          id: child.id,
          asset: withParentCanModify(child, asset.can_modify),
          isChild: true
        })
      }
    }

    return items
  })

  const selectableAssets = computed(() =>
    assetItems.value.map((item) => item.asset)
  )

  function getStackJobId(asset: AssetItem): string | null {
    const metadata = getOutputAssetMetadata(asset.user_metadata)
    if (!metadata || (metadata.outputCount ?? 0) <= 1) return null
    return metadata.jobId
  }

  function isStackExpanded(asset: AssetItem): boolean {
    const jobId = getStackJobId(asset)
    if (!jobId) return false
    return expandedStackJobIds.value.has(jobId)
  }

  async function toggleStack(asset: AssetItem) {
    const jobId = getStackJobId(asset)
    if (!jobId) return

    if (expandedStackJobIds.value.has(jobId)) {
      const next = new Set(expandedStackJobIds.value)
      next.delete(jobId)
      expandedStackJobIds.value = next
      return
    }

    const metadata = getOutputAssetMetadata(asset.user_metadata)
    const revision = metadata && getHistoryOutputSource(metadata)
    if (
      !stackChildrenByJobId.value[jobId]?.length &&
      !(await loadStackChildren(jobId, asset))
    )
      return
    if (revision && historyRevisions.get(jobId) !== revision) return
    if (!stackChildrenByJobId.value[jobId]?.length) return

    const nextExpanded = new Set(expandedStackJobIds.value)
    nextExpanded.add(jobId)
    expandedStackJobIds.value = nextExpanded
  }

  async function loadStackChildren(jobId: string, asset: AssetItem) {
    if (loadingStackJobIds.value.has(jobId)) return false
    loadingStackJobIds.value.add(jobId)

    const metadata = getOutputAssetMetadata(asset.user_metadata)
    const revision = metadata && getHistoryOutputSource(metadata)
    if (revision) {
      historyRevisions.set(jobId, revision)
      stackParents.set(jobId, asset)
    }

    const children = await resolveStackChildren(asset)
    if (revision && historyRevisions.get(jobId) !== revision) return false
    loadingStackJobIds.value.delete(jobId)
    if (!children.length) return false

    stackChildrenByJobId.value[jobId] = children
    // The parent may have been refreshed with new timing while loading.
    const parent = stackParents.get(jobId) ?? asset
    if (parent === asset) stackParents.set(jobId, asset)
    else refreshChildMetadata(jobId, parent)
    return true
  }

  async function resolveStackChildren(asset: AssetItem): Promise<AssetItem[]> {
    const metadata = getOutputAssetMetadata(asset.user_metadata)
    if (!metadata) {
      return []
    }

    const excludeOutputKey =
      getOutputKey({
        nodeId: metadata.nodeId,
        subfolder: metadata.subfolder,
        filename: asset.name
      }) ?? undefined

    try {
      return await resolveOutputAssetItems(metadata, {
        createdAt: asset.created_at,
        excludeOutputKey,
        ...(getHistoryOutputSource(metadata) ? { requireComplete: true } : {})
      })
    } catch (error) {
      console.error('Failed to resolve stack children:', error)
      return []
    }
  }

  return {
    assetItems,
    selectableAssets,
    isStackExpanded,
    toggleStack
  }
}
