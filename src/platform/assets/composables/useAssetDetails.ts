import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { MaybeRefOrGetter } from 'vue'
import { computed, onScopeDispose, ref, shallowRef, toValue, watch } from 'vue'

const LOAD_MORE_WITHIN = 10
const MAX_PAGES_ADDING_NOTHING = 5

/** Whether a further page of the list is on its way, the last try failed, or the search stopped after pages that added nothing. */
export type MoreAssetsStatus = 'idle' | 'loading' | 'failed' | 'paused'

interface MoreAssets {
  hasMore: MaybeRefOrGetter<boolean>
  loadMore: () => Promise<boolean>
}

/**
 * Previous and next follow the list as it is now, not as it was on open.
 * While the list is loading, an open asset that is missing from it is kept.
 */
export function useAssetDetails(
  assets: MaybeRefOrGetter<readonly AssetItem[]>,
  isLoading: MaybeRefOrGetter<boolean> = false,
  more?: MoreAssets,
  hasError: MaybeRefOrGetter<boolean> = false,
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
      : toValue(assets)[index.value],
  )

  function neighbor(list: readonly AssetItem[]) {
    return list[Math.min(Math.max(lastIndex, 0), list.length - 1)]
  }

  watch(
    [
      index,
      () => toValue(assets).length,
      () => toValue(isLoading),
      () => toValue(hasError),
      () => toValue(assets)[index.value],
    ],
    ([current, length, loading, failed]) => {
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
      if (length === 0) {
        if (leaving || !failed) close()
      } else if (!heldThroughReload) {
        show(neighbor(toValue(assets)))
      }
    },
  )

  const moreStatus = ref<MoreAssetsStatus>('idle')
  let run = 0

  function isNearEnd(hasMore: boolean) {
    const afterOpen = toValue(assets).length - 1 - index.value
    return hasMore && index.value !== -1 && afterOpen < LOAD_MORE_WITHIN
  }

  function countAfter(id: string | undefined) {
    const list = toValue(assets)
    const at = list.findIndex((item) => item.id === id)
    return at === -1 ? 0 : list.length - 1 - at
  }

  async function loadPage(loadMore: () => Promise<boolean>, current: number) {
    const length = toValue(assets).length
    const last = toValue(assets).at(-1)?.id
    let loaded = false
    try {
      loaded = await loadMore()
    } catch (error) {
      reportError(error, {
        surface: 'assets',
        errorType: 'failure_loading_more_asset_details',
      })
    }
    if (current !== run) return 'superseded'
    const wasInterrupted = toValue(assets).length !== length
    if (!loaded && !wasInterrupted) return 'failed'
    return countAfter(last) > 0 ? 'added' : 'empty'
  }

  let isAskedForMore = false

  function isLostAfterReload() {
    const length = toValue(assets).length
    const isMissing = openAsset.value !== null && index.value === -1
    const mayBeFurtherOn = length > 0 && length <= lastIndex + LOAD_MORE_WITHIN
    return isMissing && !toValue(isLoading) && mayBeFurtherOn
  }

  function wantsPage(hasMore: boolean) {
    if (!hasMore) return false
    const isAsked = isAskedForMore && index.value !== -1
    return isAsked || isNearEnd(hasMore) || isLostAfterReload()
  }

  async function loadWhileNearEnd() {
    if (!more || moreStatus.value === 'loading') return
    const current = ++run
    const stopped = moreStatus.value
    let pagesAddingNothing = 0
    let tried = false
    while (wantsPage(toValue(more.hasMore))) {
      const isSpent = pagesAddingNothing === MAX_PAGES_ADDING_NOTHING
      if (isSpent && !isAskedForMore) {
        moreStatus.value = 'paused'
        return
      }
      moreStatus.value = 'loading'
      tried = true
      isAskedForMore = false
      const outcome = await loadPage(() => more.loadMore(), current)
      if (outcome === 'superseded') return
      if (outcome === 'failed') {
        moreStatus.value = 'failed'
        return
      }
      const emptyBefore = isSpent ? 0 : pagesAddingNothing
      pagesAddingNothing = outcome === 'added' ? 0 : emptyBefore + 1
    }
    moreStatus.value = tried ? 'idle' : stopped
  }

  /** Loads at least one more page, now or once more pages are available. */
  function loadMore() {
    isAskedForMore = true
    void loadWhileNearEnd()
  }

  function stopLoadingMore() {
    run++
    isAskedForMore = false
    moreStatus.value = 'idle'
  }

  if (more) {
    watch(
      [
        index,
        () => toValue(assets).length,
        () => toValue(more.hasMore),
        () => toValue(assets).at(-1)?.id,
        () => toValue(isLoading),
      ],
      ([, , hasMore, last], [, , , lastBefore]) => {
        const hasStopped =
          moreStatus.value === 'failed' || moreStatus.value === 'paused'
        const isHeld = last === lastBefore && !(isAskedForMore && hasMore)
        if (hasStopped && isHeld) return
        if (hasStopped) moreStatus.value = 'idle'
        void loadWhileNearEnd()
      },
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
      if (toValue(isLoading)) leaving = true
      else close()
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
    else if (next === list.length) loadMore()
  }

  return {
    asset,
    index,
    moreStatus,
    open,
    close,
    step,
    leave,
    loadMore,
  }
}
