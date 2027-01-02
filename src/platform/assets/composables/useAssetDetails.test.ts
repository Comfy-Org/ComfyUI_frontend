import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'

import { useAssetDetails } from '@/platform/assets/composables/useAssetDetails'

vi.mock(import('@comfyorg/telemetry/reportError'))

function asset(id: string): AssetItem {
  return {
    id,
    name: `${id}.png`,
    tags: ['output'],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

const [a, b, c] = ['a', 'b', 'c'].map(asset)

function flushPromises() {
  return new Promise<void>((resolve) => setTimeout(resolve))
}

describe('useAssetDetails', () => {
  it('is closed until an asset is opened', () => {
    const details = useAssetDetails([a, b, c])

    expect(details.asset.value).toBeUndefined()
    expect(details.index.value).toBe(-1)
  })

  it('opens an asset at its place in the list', () => {
    const details = useAssetDetails([a, b, c])

    details.open(b)

    expect(details.asset.value).toBe(b)
    expect(details.index.value).toBe(1)
  })

  it('steps to the neighbors and stops at both ends', () => {
    const details = useAssetDetails([a, b, c])
    details.open(b)

    details.step(1)
    expect(details.asset.value).toBe(c)
    details.step(1)
    expect(details.asset.value).toBe(c)

    details.step(-1)
    details.step(-1)
    expect(details.asset.value).toBe(a)
    details.step(-1)
    expect(details.asset.value).toBe(a)
  })

  it('stays closed for an asset that is not in the list', () => {
    const details = useAssetDetails([a, b])

    details.open(c)

    expect(details.asset.value).toBeUndefined()
  })

  it('keeps the open asset and follows the new order when the list changes', async () => {
    const list = shallowRef([a, b, c])
    const details = useAssetDetails(list)
    details.open(b)

    list.value = [c, b, a]
    await nextTick()
    details.step(1)

    expect(details.asset.value).toBe(a)
  })

  it('shows the asset that took the place of a removed one', async () => {
    const list = shallowRef([a, b, c])
    const details = useAssetDetails(list)
    details.open(b)
    await nextTick()

    list.value = [a, c]
    await nextTick()

    expect(details.asset.value).toBe(c)
  })

  it('shows the last asset when the removed one was at the end', async () => {
    const list = shallowRef([a, b, c])
    const details = useAssetDetails(list)
    details.open(c)
    await nextTick()

    list.value = [a, b]
    await nextTick()

    expect(details.asset.value).toBe(b)
  })

  it('closes when the list empties without a reload', async () => {
    const list = shallowRef([a])
    const details = useAssetDetails(list)
    details.open(a)
    await nextTick()

    list.value = []
    await nextTick()

    expect(details.asset.value).toBeUndefined()
  })

  describe('while the list reloads', () => {
    async function reloading(shown: AssetItem) {
      const list = shallowRef([a, b, c])
      const loading = ref(false)
      const details = useAssetDetails(list, loading)
      details.open(shown)
      await nextTick()
      list.value = []
      loading.value = true
      await nextTick()

      async function finish(loaded: AssetItem[]) {
        list.value = loaded
        loading.value = false
        await nextTick()
      }
      return { details, list, finish }
    }

    it('keeps the open asset and picks it up again', async () => {
      const { details, finish } = await reloading(b)
      expect(details.asset.value).toBe(b)
      expect(details.index.value).toBe(-1)

      await finish([a, b, c])

      expect(details.asset.value).toBe(b)
      expect(details.index.value).toBe(1)
    })

    it('stays on the open asset when the reload does not reach it', async () => {
      const { details, finish } = await reloading(c)

      await finish([a])

      expect(details.asset.value).toBe(c)
      expect(details.index.value).toBe(-1)
    })

    it('keeps the latest record of an asset the reload does not reach', async () => {
      const list = shallowRef([a, b, c])
      const loading = ref(false)
      const details = useAssetDetails(list, loading)
      details.open(c)
      await nextTick()
      const renamed = { ...c, name: 'renamed.png' }
      list.value = [a, b, renamed]
      await nextTick()

      list.value = []
      loading.value = true
      await nextTick()
      list.value = [a]
      loading.value = false
      await nextTick()

      expect(details.asset.value).toBe(renamed)
    })

    it('closes when the reload ends with nothing left', async () => {
      const { details, finish } = await reloading(a)

      await finish([])

      expect(details.asset.value).toBeUndefined()
      expect(details.index.value).toBe(-1)
    })

    it('keeps the open asset when a reload fails and recovers when a subsequent reload succeeds', async () => {
      const list = shallowRef([a, b, c])
      const loading = ref(false)
      const hasError = ref(false)
      const details = useAssetDetails(list, loading, undefined, hasError)
      details.open(b)
      await nextTick()

      list.value = []
      loading.value = true
      await nextTick()

      hasError.value = true
      loading.value = false
      await nextTick()

      expect(details.asset.value).toBe(b)
      expect(details.index.value).toBe(-1)

      loading.value = true
      hasError.value = false
      await nextTick()
      list.value = [a, b, c]
      loading.value = false
      await nextTick()

      expect(details.asset.value).toBe(b)
      expect(details.index.value).toBe(1)
    })

    it('closes when a later reload succeeds with an empty list after a failed reload', async () => {
      const list = shallowRef([a, b])
      const loading = ref(false)
      const hasError = ref(false)
      const details = useAssetDetails(list, loading, undefined, hasError)
      details.open(a)
      await nextTick()

      list.value = []
      loading.value = true
      await nextTick()
      hasError.value = true
      loading.value = false
      await nextTick()

      expect(details.asset.value).toBe(a)

      loading.value = true
      hasError.value = false
      await nextTick()
      loading.value = false
      await nextTick()

      expect(details.asset.value).toBeUndefined()
      expect(details.index.value).toBe(-1)
    })

    it.for([
      {
        shown: c,
        loaded: [a],
        direction: 1,
        lands: c,
        name: 'next past the end stays',
      },
      {
        shown: c,
        loaded: [a],
        direction: -1,
        lands: a,
        name: 'previous reaches the last item',
      },
      {
        shown: b,
        loaded: [a, c],
        direction: -1,
        lands: a,
        name: 'previous goes to the item before',
      },
      {
        shown: b,
        loaded: [a, c],
        direction: 1,
        lands: c,
        name: 'next goes to the item now in its place',
      },
    ] as const)(
      'steps from the place the missing asset had: $name',
      async ({ shown, loaded, direction, lands }) => {
        const { details, finish } = await reloading(shown)
        await finish([...loaded])

        details.step(direction)

        expect(details.asset.value).toBe(lands)
      },
    )
  })

  it('closes on request', () => {
    const details = useAssetDetails([a, b])
    details.open(a)

    details.close()

    expect(details.asset.value).toBeUndefined()
  })

  describe('leaving an asset that is going away', () => {
    it('moves to the asset that will take its place', () => {
      const details = useAssetDetails([a, b, c])
      details.open(b)

      details.leave(b)

      expect(details.asset.value).toBe(c)
    })

    it('moves back when the asset was the last in the list', () => {
      const details = useAssetDetails([a, b, c])
      details.open(c)

      details.leave(c)

      expect(details.asset.value).toBe(b)
    })

    it('closes when it was the only asset', () => {
      const details = useAssetDetails([a])
      details.open(a)

      details.leave(a)

      expect(details.asset.value).toBeUndefined()
    })

    it('stays on the asset already shown in its place', async () => {
      const assets = shallowRef([a, b, c])
      const details = useAssetDetails(assets)
      details.open(b)
      await nextTick()
      assets.value = [a, c]
      await nextTick()

      details.leave(b)

      expect(details.asset.value).toBe(c)
    })

    it('forgets a leave when the asset is still there after the reload', async () => {
      const assets = shallowRef([a, b, c])
      const loading = ref(false)
      const details = useAssetDetails(assets, loading)
      details.open(b)
      assets.value = []
      loading.value = true
      await nextTick()
      details.leave(b)
      assets.value = [a, b, c]
      loading.value = false
      await nextTick()

      assets.value = []
      loading.value = true
      await nextTick()
      assets.value = [a, c]
      await nextTick()

      expect(details.asset.value).toBe(b)
    })

    it('moves on once a reload that already emptied the list is back', async () => {
      const assets = shallowRef([a, b, c])
      const loading = ref(false)
      const details = useAssetDetails(assets, loading)
      details.open(b)
      assets.value = []
      loading.value = true
      await nextTick()

      details.leave(b)
      assets.value = [a, c]
      loading.value = false
      await nextTick()

      expect(details.asset.value).toBe(c)
    })

    it('closes when leaving an asset after a prior fetch error left the list empty', async () => {
      const assets = shallowRef([a])
      const loading = ref(false)
      const hasError = ref(true)
      const details = useAssetDetails(assets, loading, undefined, hasError)
      details.open(a)
      await nextTick()

      assets.value = []
      await nextTick()
      expect(details.asset.value).toBe(a)

      details.leave(a)
      await nextTick()

      expect(details.asset.value).toBeUndefined()
      expect(details.index.value).toBe(-1)
    })

    it('closes when leaving during a reload that finishes empty with a prior fetch error', async () => {
      const assets = shallowRef([a])
      const loading = ref(false)
      const hasError = ref(true)
      const details = useAssetDetails(assets, loading, undefined, hasError)
      details.open(a)
      await nextTick()

      assets.value = []
      loading.value = true
      await nextTick()

      details.leave(a)
      loading.value = false
      await nextTick()

      expect(details.asset.value).toBeUndefined()
      expect(details.index.value).toBe(-1)
    })
  })

  describe('loading more as the open asset nears the end', () => {
    function assetsNamed(prefix: string, count: number) {
      return Array.from({ length: count }, (_, i) => asset(`${prefix}${i}`))
    }

    function paged(
      count: number,
      shownPerLoadedPage: number[] = [],
      hasMore = true,
    ) {
      const list = shallowRef(assetsNamed('n', count))
      const remaining = [...shownPerLoadedPage]
      const loadMore = vi.fn(async () => {
        const added = remaining.shift()
        if (added === undefined) return false
        list.value = [
          ...list.value,
          ...assetsNamed(`p${remaining.length}-`, added),
        ]
        return true
      })
      const more = { hasMore: ref(hasMore), loadMore }
      const details = useAssetDetails(list, false, more)
      return { list, more, details }
    }

    function reloadedToFirstPage(openAt: number, pages: AssetItem[][]) {
      const all = assetsNamed('n', 250)
      const list = shallowRef(all)
      const loading = ref(false)
      const remaining = [...pages]
      const loadMore = vi.fn(async () => {
        const page = remaining.shift()
        if (!page) return false
        list.value = [...list.value, ...page]
        return true
      })
      const details = useAssetDetails(list, loading, {
        hasMore: ref(true),
        loadMore,
      })
      details.open(all[openAt])
      async function reload() {
        loading.value = true
        list.value = []
        await flushPromises()
        list.value = all.slice(0, 100)
        await flushPromises()
        expect(loadMore).not.toHaveBeenCalled()
        loading.value = false
        await flushPromises()
      }
      return { all, details, loadMore, reload }
    }

    it('loads pages until an asset a reload dropped is in the list again', async () => {
      const all = assetsNamed('n', 250)
      const { details, loadMore, reload } = reloadedToFirstPage(220, [
        all.slice(100, 200),
        all.slice(200, 250),
      ])

      await reload()

      expect(loadMore).toHaveBeenCalledTimes(2)
      expect(details.index.value).toBe(220)
      expect(details.moreStatus.value).toBe('idle')
    })

    it('stops looking for a dropped asset once the list is past where it was', async () => {
      const { details, loadMore, reload } = reloadedToFirstPage(150, [
        assetsNamed('other', 100),
        assetsNamed('further', 100),
      ])

      await reload()

      expect(loadMore).toHaveBeenCalledOnce()
      expect(details.index.value).toBe(-1)
      expect(details.asset.value?.id).toBe('n150')
    })

    it('loads nothing while the modal is closed', async () => {
      const { more } = paged(5, [30])

      await flushPromises()

      expect(more.loadMore).not.toHaveBeenCalled()
    })

    it.for([
      { after: 10, requests: 0 },
      { after: 9, requests: 1 },
    ])(
      'loads $requests pages on moving to an asset with $after after it',
      async ({ after, requests }) => {
        const { list, more, details } = paged(30, [30])
        details.open(list.value[0])
        await flushPromises()
        expect(more.loadMore).not.toHaveBeenCalled()

        details.open(list.value[29 - after])
        await flushPromises()

        expect(more.loadMore).toHaveBeenCalledTimes(requests)
      },
    )

    it('keeps loading while a page leaves the open asset near the end', async () => {
      const { list, more, details } = paged(30, [1, 30, 30])

      details.open(list.value[29])
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(2)
    })

    it('keeps loading past pages that add nothing to the list', async () => {
      const { list, more, details } = paged(30, [0, 0, 30, 30])

      details.open(list.value[29])
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(3)
    })

    it('looks further when stepping past the end after giving up', async () => {
      const { list, more, details } = paged(30, [0, 0, 0, 0, 0, 0, 30])
      details.open(list.value[29])
      await flushPromises()

      details.step(1)
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(7)
    })

    it('says it is loading until the page arrives, and stays on the open asset', async () => {
      const list = shallowRef(assetsNamed('n', 5))
      const open = list.value[4]
      let arrive!: (loaded: boolean) => void
      const arrived = new Promise<boolean>((resolve) => (arrive = resolve))
      const more = { hasMore: ref(true), loadMore: () => arrived }
      const details = useAssetDetails(list, false, more)
      expect(details.moreStatus.value).toBe('idle')

      details.open(open)
      await flushPromises()
      expect(details.moreStatus.value).toBe('loading')

      details.step(1)
      list.value = [...list.value, ...assetsNamed('p', 30)]
      more.hasMore.value = false
      arrive(true)
      await flushPromises()
      expect(details.moreStatus.value).toBe('idle')
      expect(details.asset.value).toBe(open)
    })

    it('says so when a load fails, until the modal closes', async () => {
      const { list, details } = paged(30)

      details.open(list.value[29])
      await flushPromises()
      expect(details.moreStatus.value).toBe('failed')

      details.close()
      await flushPromises()
      expect(details.moreStatus.value).toBe('idle')
    })

    it('forgets a failure once the list changes', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await flushPromises()
      more.hasMore.value = false

      list.value = [...list.value, ...assetsNamed('late', 30)]
      await flushPromises()

      expect(details.moreStatus.value).toBe('idle')
    })

    it('waits for a step past the end before trying a failed page again', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await flushPromises()

      more.hasMore.value = false
      await flushPromises()
      more.hasMore.value = true
      details.step(-1)
      await flushPromises()
      expect(more.loadMore).toHaveBeenCalledOnce()

      details.step(1)
      details.step(1)
      await flushPromises()
      expect(more.loadMore).toHaveBeenCalledTimes(2)
    })

    it('says a load failed when it throws, and can try again', async () => {
      const list = shallowRef(assetsNamed('n', 5))
      const loadMore = vi.fn<() => Promise<boolean>>()
      const offline = new Error('offline')
      loadMore.mockRejectedValueOnce(offline)
      loadMore.mockResolvedValue(false)
      const details = useAssetDetails(list, false, {
        hasMore: ref(true),
        loadMore,
      })

      details.open(list.value[4])
      await flushPromises()
      expect(details.moreStatus.value).toBe('failed')
      expect(reportError).toHaveBeenCalledWith(offline, {
        surface: 'assets',
        errorType: 'failure_loading_more_asset_details',
      })

      details.step(1)
      await flushPromises()
      expect(loadMore).toHaveBeenCalledTimes(2)
    })

    it('does not look again after giving up when stepping near the end', async () => {
      const { list, more, details } = paged(30, [0, 0, 0, 0, 0, 0, 30])
      details.open(list.value[29])
      await flushPromises()

      details.step(-1)
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(5)
    })

    it('does not count assets added before the open one as a page that added something', async () => {
      const list = shallowRef(assetsNamed('n', 30))
      let prepended = 0
      const loadMore = vi.fn(async () => {
        list.value = [asset(`new${prepended++}`), ...list.value]
        return true
      })
      const details = useAssetDetails(list, false, {
        hasMore: ref(true),
        loadMore,
      })

      details.open(list.value[29])
      await flushPromises()

      expect(loadMore).toHaveBeenCalledTimes(5)
    })

    it('stays given up when new assets arrive before the open one', async () => {
      const { list, more, details } = paged(30, [0, 0, 0, 0, 0, 0, 30])
      details.open(list.value[29])
      await flushPromises()

      list.value = [asset('new'), ...list.value]
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(5)
    })

    it('forgets a failure when the list is replaced by one of the same length', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await flushPromises()
      more.hasMore.value = false

      list.value = [...list.value.slice(0, 29), asset('other')]
      await flushPromises()

      expect(details.moreStatus.value).toBe('idle')
    })

    it('pauses after five pages in a row add nothing', async () => {
      const { list, more, details } = paged(30, [0, 0, 0, 0, 0, 0, 30])

      details.open(list.value[29])
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(5)
      expect(details.moreStatus.value).toBe('paused')
    })

    it('stays paused when more pages go away and come back', async () => {
      const { list, more, details } = paged(30, [0, 0, 0, 0, 0, 0, 30])
      details.open(list.value[29])
      await flushPromises()

      more.hasMore.value = false
      await flushPromises()
      more.hasMore.value = true
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(5)
    })

    it('makes a requested try once more pages are available again', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await flushPromises()
      more.hasMore.value = false

      details.loadMore()
      await flushPromises()
      expect(more.loadMore).toHaveBeenCalledOnce()
      expect(details.moreStatus.value).toBe('failed')

      more.hasMore.value = true
      await flushPromises()
      expect(more.loadMore).toHaveBeenCalledTimes(2)
    })

    it('loads a page on request however far the open asset is from the end', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await flushPromises()
      details.open(list.value[0])
      await flushPromises()

      details.loadMore()
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(2)
    })

    it('keeps looking when asked during the last page before a pause', async () => {
      const list = shallowRef(assetsNamed('n', 30))
      const loadMore = vi.fn(async (): Promise<boolean> => {
        const call = loadMore.mock.calls.length
        if (call === 5) details.loadMore()
        if (call === 7) list.value = [...list.value, ...assetsNamed('p', 30)]
        return true
      })
      const details = useAssetDetails(list, false, {
        hasMore: ref(true),
        loadMore,
      })

      details.open(list.value[29])
      await flushPromises()

      expect(loadMore).toHaveBeenCalledTimes(7)
      expect(details.moreStatus.value).toBe('idle')
    })

    it('counts a page as adding nothing when the old end left the list', async () => {
      const list = shallowRef(assetsNamed('n', 30))
      let reloads = 0
      const loadMore = vi.fn(async () => {
        list.value = [...list.value.slice(0, 29), asset(`reloaded${reloads++}`)]
        return true
      })
      const details = useAssetDetails(list, false, {
        hasMore: ref(true),
        loadMore,
      })

      details.open(list.value[28])
      await flushPromises()

      expect(loadMore).toHaveBeenCalledTimes(5)
    })

    it('does not take a step back during a load for a page that added something', async () => {
      const list = shallowRef(assetsNamed('n', 30))
      const loadMore = vi.fn(async (): Promise<boolean> => {
        details.step(-1)
        return true
      })
      const details = useAssetDetails(list, false, {
        hasMore: ref(true),
        loadMore,
      })

      details.open(list.value[29])
      await flushPromises()

      expect(loadMore).toHaveBeenCalledTimes(5)
    })

    it('says a load failed when it throws before returning a promise', async () => {
      const list = shallowRef(assetsNamed('n', 5))
      const noList = new Error('no list')
      const details = useAssetDetails(list, false, {
        hasMore: ref(true),
        loadMore: () => {
          throw noList
        },
      })

      details.open(list.value[4])
      await flushPromises()

      expect(details.moreStatus.value).toBe('failed')
      expect(reportError).toHaveBeenCalledWith(noList, {
        surface: 'assets',
        errorType: 'failure_loading_more_asset_details',
      })
    })

    it('tries a failed page again on request', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await flushPromises()

      details.loadMore()
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledTimes(2)
    })

    it('keeps looking after a load the list changed under', async () => {
      const list = shallowRef(assetsNamed('n', 30))
      const loadMore = vi
        .fn<() => Promise<boolean>>()
        .mockImplementationOnce(async () => {
          list.value = list.value.slice(1)
          return false
        })
        .mockImplementation(async () => {
          list.value = [...list.value, ...assetsNamed('p', 30)]
          return true
        })
      const details = useAssetDetails(list, false, {
        hasMore: ref(true),
        loadMore,
      })

      details.open(list.value[29])
      await flushPromises()

      expect(loadMore).toHaveBeenCalledTimes(2)
      expect(details.moreStatus.value).toBe('idle')
    })

    it('does not call a load failed when the list changed under it', async () => {
      const list = shallowRef(assetsNamed('n', 30))
      const hasMore = ref(true)
      const loadMore = vi.fn(async () => {
        hasMore.value = false
        list.value = list.value.slice(1)
        return false
      })
      const details = useAssetDetails(list, false, { hasMore, loadMore })

      details.open(list.value[29])
      await flushPromises()

      expect(details.moreStatus.value).toBe('idle')
    })

    it('drops the result of a load that ends after the modal closed', async () => {
      const list = shallowRef(assetsNamed('n', 5))
      let arrive!: (loaded: boolean) => void
      const arrived = new Promise<boolean>((resolve) => (arrive = resolve))
      const hasMore = ref(true)
      const details = useAssetDetails(list, false, {
        hasMore,
        loadMore: () => arrived,
      })
      details.open(list.value[4])
      await flushPromises()

      details.close()
      await flushPromises()
      hasMore.value = false
      details.open(list.value[0])
      arrive(false)
      await flushPromises()

      expect(details.moreStatus.value).toBe('idle')
    })

    it('starts no further load once its scope is gone', async () => {
      const list = shallowRef(assetsNamed('n', 5))
      let arrive!: (loaded: boolean) => void
      const arrived = new Promise<boolean>((resolve) => (arrive = resolve))
      const loadMore = vi.fn(() => arrived)
      const scope = effectScope()
      const details = scope.run(() =>
        useAssetDetails(list, false, { hasMore: ref(true), loadMore }),
      )
      details?.open(list.value[4])
      await flushPromises()

      scope.stop()
      list.value = [...list.value, asset('late')]
      arrive(true)
      await flushPromises()

      expect(loadMore).toHaveBeenCalledOnce()
    })

    it('loads nothing when there are no more pages', async () => {
      const { list, more, details } = paged(5, [30], false)

      details.open(list.value[4])
      details.step(1)
      await flushPromises()

      expect(more.loadMore).not.toHaveBeenCalled()
    })

    it('tries again when more pages become available', async () => {
      const { list, more, details } = paged(5, [30], false)
      details.open(list.value[4])
      await flushPromises()

      more.hasMore.value = true
      await flushPromises()

      expect(more.loadMore).toHaveBeenCalledOnce()
    })
  })
})
