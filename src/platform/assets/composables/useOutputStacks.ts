import type { AssetItem } from '@comfyorg/assets-core/schema'
import { computed, ref, toValue, watch } from 'vue'
import type { MaybeRefOrGetter, Ref } from 'vue'

import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'

export type OutputStackListItem = {
  id: string
  asset: AssetItem
  isChild?: boolean
}

type UseOutputStacksOptions = {
  assets: Ref<AssetItem[]>
  search?: MaybeRefOrGetter<string>
}

function withParentCanModify(
  child: AssetItem,
  canModify: boolean | undefined,
): AssetItem {
  if (typeof child.can_modify === 'boolean') return child
  if (typeof canModify !== 'boolean') return child
  return { ...child, can_modify: canModify }
}

export function useOutputStacks({
  assets,
  search = '',
}: UseOutputStacksOptions) {
  const expandedStackJobIds = ref<Set<string>>(new Set())
  const stackChildrenByJobId = ref<Record<string, AssetItem[]>>({})
  const loadingStackJobIds = ref<Set<string>>(new Set())

  let searchCount = 0
  watch(
    () => toValue(search),
    () => {
      searchCount++
      expandedStackJobIds.value = new Set()
      stackChildrenByJobId.value = {}
      loadingStackJobIds.value = new Set()
    },
    { flush: 'sync' },
  )

  const assetItems = computed<OutputStackListItem[]>(() => {
    const items: OutputStackListItem[] = []

    for (const asset of assets.value) {
      const jobId = getStackJobId(asset)
      items.push({
        id: asset.id,
        asset,
      })

      if (!jobId || !expandedStackJobIds.value.has(jobId)) {
        continue
      }

      const children = stackChildrenByJobId.value[jobId] ?? []
      for (const child of children) {
        items.push({
          id: child.id,
          asset: withParentCanModify(child, asset.can_modify),
          isChild: true,
        })
      }
    }

    return items
  })

  const selectableAssets = computed(() =>
    assetItems.value.map((item) => item.asset),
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

    if (!stackChildrenByJobId.value[jobId]?.length) {
      if (loadingStackJobIds.value.has(jobId)) {
        return
      }
      const nextLoading = new Set(loadingStackJobIds.value)
      nextLoading.add(jobId)
      loadingStackJobIds.value = nextLoading

      const requestedDuring = searchCount
      const children = await resolveStackChildren(asset)
      if (searchCount !== requestedDuring) return

      const afterLoading = new Set(loadingStackJobIds.value)
      afterLoading.delete(jobId)
      loadingStackJobIds.value = afterLoading

      if (!children.length) {
        return
      }

      stackChildrenByJobId.value = {
        ...stackChildrenByJobId.value,
        [jobId]: children,
      }
    }

    const nextExpanded = new Set(expandedStackJobIds.value)
    nextExpanded.add(jobId)
    expandedStackJobIds.value = nextExpanded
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
        filename: asset.name,
      }) ?? undefined

    try {
      return await resolveOutputAssetItems(metadata, {
        createdAt: asset.created_at,
        excludeOutputKey,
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
    toggleStack,
  }
}
