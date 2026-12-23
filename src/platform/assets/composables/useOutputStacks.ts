import type { AssetItem } from '@comfyorg/assets-core/schema'
import { computed, ref, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter, Ref } from 'vue'

import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { getHistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import type { HistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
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

type StackFiles = string | HistoryOutputSource

type OutputStack = {
  files: StackFiles
  children: AssetItem[]
}

type StackLoad = {
  files: StackFiles
  children: Promise<AssetItem[]>
  isListed: Promise<boolean>
}

function getHistorySource(asset: AssetItem): HistoryOutputSource | undefined {
  const metadata = getOutputAssetMetadata(asset.user_metadata)
  return metadata ? getHistoryOutputSource(metadata) : undefined
}

function describeFiles(asset: AssetItem): StackFiles {
  const source = getHistorySource(asset)
  if (source) return source

  const metadata = getOutputAssetMetadata(asset.user_metadata)
  return JSON.stringify([
    asset.name,
    metadata?.assetId,
    metadata?.nodeId,
    metadata?.subfolder,
    metadata?.outputCount,
    metadata?.allOutputs?.map((output) => [
      output.assetId,
      getOutputKey(output),
    ]),
  ])
}

function withParentCanModify(
  child: AssetItem,
  canModify: boolean | undefined,
): AssetItem {
  if (typeof child.can_modify === 'boolean') return child
  if (typeof canModify !== 'boolean') return child
  return { ...child, can_modify: canModify }
}

function withHistoryParentDetails(
  child: AssetItem,
  parent: AssetItem,
): AssetItem {
  if (!getHistorySource(parent)) return child
  const { executionTimeInSeconds, workflow } =
    getOutputAssetMetadata(parent.user_metadata) ?? {}
  if (
    child.created_at === parent.created_at &&
    child.user_metadata?.executionTimeInSeconds === executionTimeInSeconds &&
    child.user_metadata?.workflow === workflow
  )
    return child
  return {
    ...child,
    created_at: parent.created_at,
    updated_at: parent.created_at,
    user_metadata: { ...child.user_metadata, executionTimeInSeconds, workflow },
  }
}

export function useOutputStacks({
  assets,
  search = '',
}: UseOutputStacksOptions) {
  const expandedStackJobIds = ref<Set<string>>(new Set())
  const stacksByJobId = shallowRef<ReadonlyMap<string, OutputStack>>(new Map())
  const loadsByJobId = new Map<string, StackLoad>()

  watch(
    () => toValue(search),
    () => {
      expandedStackJobIds.value = new Set()
      stacksByJobId.value = new Map()
      loadsByJobId.clear()
    },
    { flush: 'sync' },
  )

  watch(
    () => assets.value.filter(isStackExpanded),
    (expanded) => expanded.forEach(followFiles),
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

      for (const child of listedChildren(asset, jobId)) {
        items.push({
          id: child.id,
          asset: withParentCanModify(
            withHistoryParentDetails(child, asset),
            asset.can_modify,
          ),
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

  function hasCurrentFiles(asset: AssetItem, jobId: string): boolean {
    return stacksByJobId.value.get(jobId)?.files === describeFiles(asset)
  }

  function listedChildren(asset: AssetItem, jobId: string): AssetItem[] {
    const children = stacksByJobId.value.get(jobId)?.children ?? []
    if (hasCurrentFiles(asset, jobId)) return children

    const metadata = getOutputAssetMetadata(asset.user_metadata)
    const currentIds = new Set(
      metadata?.allOutputs?.map(({ assetId }) => assetId),
    )
    return children.filter(
      ({ id }) => currentIds.has(id) && id !== metadata?.assetId,
    )
  }

  function findReplacement(
    jobId: string,
    files: StackFiles,
  ): AssetItem | undefined {
    const current = assets.value.find((asset) => getStackJobId(asset) === jobId)
    return current && describeFiles(current) !== files ? current : undefined
  }

  function followFiles(asset: AssetItem) {
    const jobId = getStackJobId(asset)
    if (!jobId) return
    if (hasCurrentFiles(asset, jobId)) loadsByJobId.delete(jobId)
    else void loadStack(asset)
  }

  function collapse(jobId: string) {
    const next = new Set(expandedStackJobIds.value)
    next.delete(jobId)
    expandedStackJobIds.value = next
  }

  async function toggleStack(asset: AssetItem) {
    const jobId = getStackJobId(asset)
    if (!jobId) return

    if (expandedStackJobIds.value.has(jobId)) {
      collapse(jobId)
      return
    }

    if (!hasCurrentFiles(asset, jobId) && !(await loadStack(asset))) return

    expandedStackJobIds.value = new Set([...expandedStackJobIds.value, jobId])
  }

  function loadStack(asset: AssetItem): Promise<boolean> {
    const jobId = getStackJobId(asset)
    if (!jobId) return Promise.resolve(false)

    const files = describeFiles(asset)
    const running = loadsByJobId.get(jobId)
    if (running?.files === files) return running.isListed

    const children = resolveStackChildren(asset)
    const isListed = children.then((resolved) => {
      if (loadsByJobId.get(jobId)?.children !== children) return false
      loadsByJobId.delete(jobId)
      const replacement = findReplacement(jobId, files)
      if (!resolved.length && replacement) return loadStack(replacement)
      return listChildren(jobId, { files, children: resolved })
    })
    loadsByJobId.set(jobId, { files, children, isListed })
    return isListed
  }

  function listChildren(jobId: string, stack: OutputStack): boolean {
    const next = new Map(stacksByJobId.value)
    const hasChildren = stack.children.length > 0
    if (hasChildren) next.set(jobId, stack)
    else {
      next.delete(jobId)
      collapse(jobId)
    }
    stacksByJobId.value = next
    return hasChildren
  }

  async function resolveStackChildren(asset: AssetItem): Promise<AssetItem[]> {
    const metadata = getOutputAssetMetadata(asset.user_metadata)
    if (!metadata) {
      return []
    }

    const cover = metadata.assetId
      ? { excludeAssetId: metadata.assetId }
      : {
          excludeOutputKey:
            getOutputKey({
              nodeId: metadata.nodeId,
              subfolder: metadata.subfolder,
              filename: asset.name,
            }) ?? undefined,
        }

    try {
      return await resolveOutputAssetItems(metadata, {
        createdAt: asset.created_at,
        ...cover,
        ...(getHistoryOutputSource(metadata) ? { requireComplete: true } : {}),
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
