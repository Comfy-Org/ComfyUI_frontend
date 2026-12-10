import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { MaybeRefOrGetter } from 'vue'
import { computed, shallowRef, toValue, watch } from 'vue'

/**
 * Previous and next follow the list as it is now, not as it was on open.
 * While the list is loading, an open asset that is missing from it is kept.
 */
export function useAssetDetails(
  assets: MaybeRefOrGetter<readonly AssetItem[]>,
  isLoading: MaybeRefOrGetter<boolean> = false
) {
  const openAsset = shallowRef<AssetItem | null>(null)
  let lastIndex = -1
  let heldThroughReload = false

  const index = computed(() => {
    const open = openAsset.value
    return open ? toValue(assets).findIndex((item) => item.id === open.id) : -1
  })
  const asset = computed<AssetItem | undefined>(() =>
    index.value === -1
      ? (openAsset.value ?? undefined)
      : toValue(assets)[index.value]
  )

  function neighbor(list: readonly AssetItem[]) {
    return list[Math.min(Math.max(lastIndex, 0), list.length - 1)]
  }

  watch(
    [
      index,
      () => toValue(assets).length,
      () => toValue(isLoading),
      () => toValue(assets)[index.value]
    ],
    ([current, length, loading]) => {
      if (!openAsset.value) return
      if (current !== -1) {
        lastIndex = current
        heldThroughReload = false
        openAsset.value = toValue(assets)[current]
        return
      }
      if (loading) {
        heldThroughReload = true
        return
      }
      if (length === 0) close()
      else if (!heldThroughReload) openAsset.value = neighbor(toValue(assets))
    }
  )

  function placeBeside(direction: -1 | 1) {
    if (direction === 1) return lastIndex
    return Math.min(lastIndex, toValue(assets).length) - 1
  }

  function open(target: AssetItem) {
    const at = toValue(assets).findIndex((item) => item.id === target.id)
    if (at === -1) return
    lastIndex = at
    heldThroughReload = false
    openAsset.value = target
  }

  function close() {
    openAsset.value = null
    heldThroughReload = false
  }

  function step(direction: -1 | 1) {
    const list = toValue(assets)
    if (!openAsset.value || list.length === 0) return
    const next =
      index.value === -1 ? placeBeside(direction) : index.value + direction
    if (next >= 0 && next < list.length) open(list[next])
  }

  return { asset, index, open, close, step }
}
