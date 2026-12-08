import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { MaybeRefOrGetter } from 'vue'
import { computed, onScopeDispose, ref, shallowRef, toValue, watch } from 'vue'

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
 * After a failed page, the next try waits for `loadMore`, a step past the end or a new end of the list.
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
        show(toValue(assets)[current])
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
  let gaveUp = false
  let run = 0

  function countAfterOpen() {
    return toValue(assets).length - 1 - index.value
  }

  function isNearEnd(hasMore: boolean) {
    return hasMore && index.value !== -1 && countAfterOpen() < LOAD_MORE_WITHIN
  }

  async function loadWhileNearEnd() {
    if (!more || moreStatus.value === 'loading') return
    const current = ++run
    let pagesAddingNothing = 0
    gaveUp = false
    while (isNearEnd(toValue(more.hasMore))) {
      if (pagesAddingNothing === MAX_PAGES_ADDING_NOTHING) {
        gaveUp = true
        break
      }
      moreStatus.value = 'loading'
      const length = toValue(assets).length
      const after = countAfterOpen()
      const loaded = await more.loadMore().catch((error: unknown) => {
        reportError(error, {
          surface: 'assets',
          errorType: 'failure_loading_more_asset_details'
        })
        return false
      })
      if (current !== run) return
      const wasInterrupted = !loaded && toValue(assets).length !== length
      if (!loaded && !wasInterrupted) {
        moreStatus.value = 'failed'
        return
      }
      pagesAddingNothing = countAfterOpen() > after ? 0 : pagesAddingNothing + 1
    }
    moreStatus.value = 'idle'
  }

  function stopLoadingMore() {
    run++
    gaveUp = false
    moreStatus.value = 'idle'
  }

  if (more) {
    watch(
      [
        index,
        () => toValue(assets).length,
        () => toValue(more.hasMore),
        () => toValue(assets).at(-1)?.id
      ],
      ([, , hasMore, last], [, , hadMore, lastBefore]) => {
        const endChanged = last !== lastBefore
        if (endChanged && moreStatus.value === 'failed')
          moreStatus.value = 'idle'
        if (endChanged || hasMore !== hadMore) gaveUp = false
        if (moreStatus.value === 'failed' || gaveUp) return
        void loadWhileNearEnd()
      }
    )
    watch(openAsset, (open) => {
      if (!open) stopLoadingMore()
    })
    onScopeDispose(stopLoadingMore, true)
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

  return {
    asset,
    index,
    moreStatus,
    open,
    close,
    step,
    leave,
    loadMore: loadWhileNearEnd
  }
}
