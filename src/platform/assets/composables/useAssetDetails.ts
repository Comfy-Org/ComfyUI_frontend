import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { MaybeRefOrGetter } from 'vue'
import { computed, ref, shallowRef, toValue, watch } from 'vue'

const LOAD_MORE_WITHIN = 10
const MAX_PAGES_ADDING_NOTHING = 5

/** Whether a further page of the list is on its way, or the last try failed. */
export type MoreAssetsStatus = 'idle' | 'loading' | 'failed'

interface MoreAssets {
  hasMore: MaybeRefOrGetter<boolean>
  loadMore: () => Promise<boolean>
}

/**
 * Previous and next follow the list as it is now, not as it was on open.
 * While the list is loading, an open asset that is missing from it is kept.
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
      if (leaving && length > 0) {
        show(neighbor(toValue(assets)))
        return
      }
      if (loading) {
        heldThroughReload = true
        return
      }
      if (length === 0) close()
      else if (!heldThroughReload) show(neighbor(toValue(assets)))
    }
  )

  const moreStatus = ref<MoreAssetsStatus>('idle')

  function isNearEnd(hasMore: boolean) {
    const afterOpen = toValue(assets).length - 1 - index.value
    return hasMore && index.value !== -1 && afterOpen < LOAD_MORE_WITHIN
  }

  async function loadWhileNearEnd() {
    if (!more || moreStatus.value === 'loading') return
    let pagesAddingNothing = 0
    while (
      pagesAddingNothing < MAX_PAGES_ADDING_NOTHING &&
      isNearEnd(toValue(more.hasMore))
    ) {
      moreStatus.value = 'loading'
      const before = toValue(assets).length
      if (!(await more.loadMore())) {
        moreStatus.value = openAsset.value ? 'failed' : 'idle'
        return
      }
      const grew = toValue(assets).length > before
      pagesAddingNothing = grew ? 0 : pagesAddingNothing + 1
    }
    moreStatus.value = 'idle'
  }

  if (more) {
    watch(
      [index, () => toValue(assets).length, () => toValue(more.hasMore)],
      ([current, length], [, lengthBefore]) => {
        const failureIsStale = current === -1 || length !== lengthBefore
        if (moreStatus.value === 'failed' && failureIsStale)
          moreStatus.value = 'idle'
        void loadWhileNearEnd()
      }
    )
  }

  function show(target: AssetItem | null) {
    openAsset.value = target
    heldThroughReload = false
    leaving = false
  }

  function placeBeside(direction: -1 | 1) {
    if (direction === 1) return lastIndex
    return Math.min(lastIndex, toValue(assets).length) - 1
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

  function leave(gone: AssetItem) {
    if (openAsset.value?.id !== gone.id) return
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
    const next =
      index.value === -1 ? placeBeside(direction) : index.value + direction
    if (next >= 0 && next < list.length) open(list[next])
    else if (next === list.length) void loadWhileNearEnd()
  }

  return { asset, index, moreStatus, open, close, step, leave }
}
