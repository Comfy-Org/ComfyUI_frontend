import type { AssetItem } from '@comfyorg/assets-core/schema'
import { computed, ref, toValue } from 'vue'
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
  const expandedStackKeys = ref<Set<string>>(new Set())
  const stackChildrenByKey = ref<Record<string, AssetItem[]>>({})
  const loadingStackKeys = ref<Set<string>>(new Set())

  const assetItems = computed<OutputStackListItem[]>(() => {
    const items: OutputStackListItem[] = []

    for (const asset of assets.value) {
      const stackKey = getStackKey(asset)
      items.push({
        id: asset.id,
        asset,
      })

      if (!stackKey || !expandedStackKeys.value.has(stackKey)) {
        continue
      }

      const children = stackChildrenByKey.value[stackKey] ?? []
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

  function getStackKey(asset: AssetItem): string | null {
    const metadata = getOutputAssetMetadata(asset.user_metadata)
    if (!metadata || (metadata.outputCount ?? 0) <= 1) return null
    return JSON.stringify([toValue(search), metadata.jobId])
  }

  function isStackExpanded(asset: AssetItem): boolean {
    const stackKey = getStackKey(asset)
    if (!stackKey) return false
    return expandedStackKeys.value.has(stackKey)
  }

  async function toggleStack(asset: AssetItem) {
    const stackKey = getStackKey(asset)
    if (!stackKey) return

    if (expandedStackKeys.value.has(stackKey)) {
      const next = new Set(expandedStackKeys.value)
      next.delete(stackKey)
      expandedStackKeys.value = next
      return
    }

    if (!stackChildrenByKey.value[stackKey]?.length) {
      if (loadingStackKeys.value.has(stackKey)) {
        return
      }
      const nextLoading = new Set(loadingStackKeys.value)
      nextLoading.add(stackKey)
      loadingStackKeys.value = nextLoading

      const children = await resolveStackChildren(asset)

      const afterLoading = new Set(loadingStackKeys.value)
      afterLoading.delete(stackKey)
      loadingStackKeys.value = afterLoading

      if (!children.length) {
        return
      }

      stackChildrenByKey.value = {
        ...stackChildrenByKey.value,
        [stackKey]: children,
      }
    }

    const nextExpanded = new Set(expandedStackKeys.value)
    nextExpanded.add(stackKey)
    expandedStackKeys.value = nextExpanded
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
