import { useKeyModifier } from '@vueuse/core'
import { computed, ref } from 'vue'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useAssetSelectionStore } from '@/platform/assets/stores/useAssetSelectionStore'
import {
  getAssetOutputCount,
  getTotalAssetOutputCount,
} from '@/platform/assets/utils/outputAssetCountUtil'
import { findLastIndex } from '@/utils/arrayUtil'

export function useAssetSelection() {
  const selectionStore = useAssetSelectionStore()

  const isActive = ref<boolean>(true)

  const shiftKeyRaw = useKeyModifier('Shift')
  const ctrlKeyRaw = useKeyModifier('Control')
  const metaKeyRaw = useKeyModifier('Meta')

  const shiftKey = computed(() => isActive.value && shiftKeyRaw.value)
  const ctrlKey = computed(() => isActive.value && ctrlKeyRaw.value)
  const metaKey = computed(() => isActive.value && metaKeyRaw.value)
  const cmdOrCtrlKey = computed(() => ctrlKey.value || metaKey.value)

  function setAnchor(index: number, assetId: string | null) {
    selectionStore.setLastSelectedIndex(index)
    selectionStore.setLastSelectedAssetId(assetId)
  }

  function syncAnchorFromAssets(assets: AssetItem[]) {
    const anchorId = selectionStore.lastSelectedAssetId
    const anchorIndex = anchorId
      ? assets.findIndex((asset) => asset.id === anchorId)
      : -1

    if (anchorIndex !== -1) {
      selectionStore.setLastSelectedIndex(anchorIndex)
      return
    }

    setAnchor(-1, null)
  }

  function toggleAssetSelection(
    asset: AssetItem,
    index: number,
    allAssets: AssetItem[],
  ) {
    if (!asset.id || index < 0 || index >= allAssets.length) {
      console.warn('Invalid asset selection parameters')
      return
    }

    selectionStore.toggleSelection(asset.id)
    setAnchor(index, asset.id)
  }

  function handleAssetClick(
    asset: AssetItem,
    index: number,
    allAssets: AssetItem[],
  ) {
    if (!asset.id || index < 0 || index >= allAssets.length) {
      console.warn('Invalid asset selection parameters')
      return
    }

    const assetId = asset.id

    if (shiftKey.value && selectionStore.lastSelectedIndex >= 0) {
      const start = Math.min(selectionStore.lastSelectedIndex, index)
      const end = Math.max(selectionStore.lastSelectedIndex, index)

      const rangeIds = allAssets.slice(start, end + 1).map((a) => a.id)
      selectionStore.setSelection(rangeIds)

      return
    }

    if (cmdOrCtrlKey.value) {
      toggleAssetSelection(asset, index, allAssets)
      return
    }

    if (
      selectionStore.isSelected(assetId) &&
      selectionStore.selectedCount === 1
    ) {
      return
    }

    selectionStore.clearSelection()
    selectionStore.addToSelection(assetId)
    setAnchor(index, assetId)
  }

  function selectAll(allAssets: AssetItem[]) {
    const allIds = allAssets.map((a) => a.id)
    selectionStore.setSelection(allIds)
    if (allAssets.length > 0) {
      const lastIndex = allAssets.length - 1
      setAnchor(lastIndex, allAssets[lastIndex].id)
    }
  }

  function setSelectedIds(ids: string[], allAssets: AssetItem[]) {
    selectionStore.setSelection(ids)
    const selected = new Set(ids)
    const anchorIndex = findLastIndex(allAssets, (asset) =>
      selected.has(asset.id),
    )
    setAnchor(anchorIndex, anchorIndex >= 0 ? allAssets[anchorIndex].id : null)
  }

  function getSelectedAssets(allAssets: AssetItem[]): AssetItem[] {
    return allAssets.filter((asset) => selectionStore.isSelected(asset.id))
  }

  function reconcileSelection(assets: AssetItem[]) {
    if (selectionStore.selectedAssetIds.size === 0) {
      return
    }

    if (assets.length === 0) {
      selectionStore.clearSelection()
      return
    }

    const visibleIds = new Set(assets.map((asset) => asset.id))
    const nextSelectedIds: string[] = []

    for (const id of selectionStore.selectedAssetIds) {
      if (visibleIds.has(id)) {
        nextSelectedIds.push(id)
      }
    }

    if (nextSelectedIds.length === selectionStore.selectedAssetIds.size) {
      syncAnchorFromAssets(assets)
      return
    }

    if (nextSelectedIds.length === 0) {
      selectionStore.clearSelection()
      return
    }

    selectionStore.setSelection(nextSelectedIds)
    syncAnchorFromAssets(assets)
  }

  function getOutputCount(item: AssetItem): number {
    return getAssetOutputCount(item)
  }

  function getTotalOutputCount(assets: AssetItem[]): number {
    return getTotalAssetOutputCount(assets)
  }

  function activate() {
    isActive.value = true
  }

  function deactivate() {
    isActive.value = false
    selectionStore.clearSelection()
  }

  return {
    selectedIds: computed(() => selectionStore.selectedAssetIds),
    selectedCount: computed(() => selectionStore.selectedCount),
    hasSelection: computed(() => selectionStore.hasSelection),
    isSelected: (assetId: string) => selectionStore.isSelected(assetId),

    handleAssetClick,
    toggleAssetSelection,
    selectAll,
    setSelectedIds,
    clearSelection: () => selectionStore.clearSelection(),
    getSelectedAssets,
    reconcileSelection,
    getOutputCount,
    getTotalOutputCount,
    activate,
    deactivate,

    shiftKey,
    cmdOrCtrlKey,
  }
}
