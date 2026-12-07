import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { MaybeRefOrGetter } from 'vue'
import { computed, shallowRef, toValue, watch } from 'vue'

const LOAD_MORE_WITHIN = 10
const MAX_PAGES_ADDING_NOTHING = 5

interface MoreAssets {
  hasMore: MaybeRefOrGetter<boolean>
  loadMore: () => Promise<boolean>
}

/**
 * Previous and next follow the list as it is now, not as it was on open.
 * A reload that empties the list keeps the open asset until it is back.
 * `leave` moves off an asset that is going away, such as one just deleted.
 * With `more`, further pages are loaded as the open asset nears the end.
 */
export function useAssetDetails(
  assets: MaybeRefOrGetter<readonly AssetItem[]>,
  isLoading: MaybeRefOrGetter<boolean> = false,
  more?: MoreAssets
) {
  const openAsset = shallowRef<AssetItem | null>(null)
  let lastIndex = -1
  let heldThroughReload = false
  let leaving = false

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

  watch([index, () => toValue(assets).length], ([current, length]) => {
    if (!openAsset.value) return
    if (current !== -1) {
      lastIndex = current
      heldThroughReload = false
      return
    }
    if (length === 0) {
      heldThroughReload = true
      return
    }
    if (!heldThroughReload || leaving) show(neighbor(toValue(assets)))
  })

  watch(
    () => toValue(isLoading),
    (loading) => {
      if (!loading && openAsset.value && toValue(assets).length === 0) close()
    }
  )

  let loadingMore = false

  function isNearEnd(hasMore: boolean) {
    const afterOpen = toValue(assets).length - 1 - index.value
    return hasMore && index.value !== -1 && afterOpen < LOAD_MORE_WITHIN
  }

  async function loadWhileNearEnd() {
    if (!more || loadingMore) return
    loadingMore = true
    try {
      let pagesAddingNothing = 0
      while (
        pagesAddingNothing < MAX_PAGES_ADDING_NOTHING &&
        isNearEnd(toValue(more.hasMore))
      ) {
        const before = toValue(assets).length
        if (!(await more.loadMore())) return
        const grew = toValue(assets).length > before
        pagesAddingNothing = grew ? 0 : pagesAddingNothing + 1
      }
    } finally {
      loadingMore = false
    }
  }

  if (more) {
    watch(
      [index, () => toValue(assets).length, () => toValue(more.hasMore)],
      () => void loadWhileNearEnd()
    )
  }

  function show(target: AssetItem | null) {
    openAsset.value = target
    heldThroughReload = false
    leaving = false
  }

  function open(target: AssetItem) {
    const at = toValue(assets).findIndex((item) => item.id === target.id)
    if (at === -1) return
    lastIndex = at
    show(target)
  }

  function close() {
    show(null)
  }

  function leave() {
    const gone = openAsset.value
    if (!gone) return
    const list = toValue(assets)
    if (list.length === 0) {
      leaving = true
      return
    }
    const others = list.filter((item) => item.id !== gone.id)
    if (others.length === 0) close()
    else open(others[Math.min(Math.max(lastIndex, 0), others.length - 1)])
  }

  function step(direction: -1 | 1) {
    const list = toValue(assets)
    if (!openAsset.value || list.length === 0) return
    if (index.value === -1) {
      open(neighbor(list))
      return
    }
    const next = index.value + direction
    if (next >= 0 && next < list.length) open(list[next])
    else if (next === list.length) void loadWhileNearEnd()
  }

  return { asset, index, open, close, step, leave }
}
