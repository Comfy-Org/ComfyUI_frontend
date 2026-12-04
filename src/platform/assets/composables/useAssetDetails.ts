import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { MaybeRefOrGetter } from 'vue'
import { computed, ref, toValue, watch } from 'vue'

/** Previous and next follow the list as it is now, not as it was on open. */
export function useAssetDetails(
  assets: MaybeRefOrGetter<readonly AssetItem[]>
) {
  const openAssetId = ref<string | null>(null)
  let lastIndex = -1

  const index = computed(() =>
    openAssetId.value === null
      ? -1
      : toValue(assets).findIndex((asset) => asset.id === openAssetId.value)
  )
  const asset = computed<AssetItem | undefined>(
    () => toValue(assets)[index.value]
  )

  watch(index, (current) => {
    if (openAssetId.value === null) return
    if (current !== -1) {
      lastIndex = current
      return
    }
    // The open asset left the list, for example it was deleted: show the one
    // that took its place, or close when nothing is left.
    const list = toValue(assets)
    openAssetId.value = list.length
      ? list[Math.min(lastIndex, list.length - 1)].id
      : null
  })

  function open(target: AssetItem) {
    lastIndex = toValue(assets).findIndex((item) => item.id === target.id)
    openAssetId.value = lastIndex === -1 ? null : target.id
  }

  function close() {
    openAssetId.value = null
  }

  function step(direction: -1 | 1) {
    const list = toValue(assets)
    const next = index.value + direction
    if (index.value !== -1 && next >= 0 && next < list.length) open(list[next])
  }

  return { asset, index, open, close, step }
}
