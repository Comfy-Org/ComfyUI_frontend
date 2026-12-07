import type { AssetItem } from '@comfyorg/assets-core/schema'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref, shallowRef } from 'vue'

import { useAssetDetails } from '@/platform/assets/composables/useAssetDetails'

function asset(id: string): AssetItem {
  return {
    id,
    name: `${id}.png`,
    tags: ['output'],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
  }
}

const [a, b, c] = ['a', 'b', 'c'].map(asset)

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

  it('keeps the open asset while the list reloads and picks it up again', async () => {
    const list = shallowRef([a, b, c])
    const details = useAssetDetails(list)
    details.open(b)
    await nextTick()

    list.value = []
    await nextTick()
    expect(details.asset.value).toBe(b)
    expect(details.index.value).toBe(-1)

    list.value = [a, b, c]
    await nextTick()
    expect(details.asset.value).toBe(b)
    expect(details.index.value).toBe(1)
  })

  it('stays on the open asset when a reload does not reach it', async () => {
    const list = shallowRef([a, b, c])
    const details = useAssetDetails(list)
    details.open(c)
    await nextTick()

    list.value = []
    await nextTick()
    list.value = [a]
    await nextTick()
    expect(details.asset.value).toBe(c)

    details.step(-1)
    expect(details.asset.value).toBe(a)
  })

  it('closes when a reload ends with nothing left', async () => {
    const list = shallowRef([a])
    const loading = ref(false)
    const details = useAssetDetails(list, loading)
    details.open(a)
    await nextTick()

    list.value = []
    loading.value = true
    await nextTick()
    expect(details.asset.value).toBe(a)

    loading.value = false
    await nextTick()
    expect(details.asset.value).toBeUndefined()
    expect(details.index.value).toBe(-1)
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

      details.leave()

      expect(details.asset.value).toBe(c)
    })

    it('moves back when the asset was the last in the list', () => {
      const details = useAssetDetails([a, b, c])
      details.open(c)

      details.leave()

      expect(details.asset.value).toBe(b)
    })

    it('closes when it was the only asset', () => {
      const details = useAssetDetails([a])
      details.open(a)

      details.leave()

      expect(details.asset.value).toBeUndefined()
    })

    it('moves on once a reload that already emptied the list is back', async () => {
      const assets = shallowRef([a, b, c])
      const details = useAssetDetails(assets)
      details.open(b)
      assets.value = []
      await nextTick()

      details.leave()
      assets.value = [a, c]
      await nextTick()

      expect(details.asset.value).toBe(c)
    })
  })

  describe('loading more as the open asset nears the end', () => {
    function paged(count: number, hasMore = true) {
      const list = shallowRef(
        Array.from({ length: count }, (_, i) => asset(`n${i}`))
      )
      const more = { hasMore: ref(hasMore), loadMore: vi.fn() }
      const details = useAssetDetails(list, false, more)
      return { list, more, details }
    }

    it('loads nothing while the modal is closed', async () => {
      const { more } = paged(5)

      await nextTick()

      expect(more.loadMore).not.toHaveBeenCalled()
    })

    it('leaves the list alone while the end is far away', async () => {
      const { list, more, details } = paged(30)

      details.open(list.value[0])
      await nextTick()

      expect(more.loadMore).not.toHaveBeenCalled()
    })

    it('loads the next page once the open asset is near the end', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[0])
      await nextTick()

      details.open(list.value[25])
      await nextTick()

      expect(more.loadMore).toHaveBeenCalledOnce()
    })

    it('keeps loading while a page leaves the open asset near the end', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await nextTick()

      list.value = [...list.value, asset('n30')]
      await nextTick()

      expect(more.loadMore).toHaveBeenCalledTimes(2)
    })

    it('stops once a page puts the end far away again', async () => {
      const { list, more, details } = paged(30)
      details.open(list.value[29])
      await nextTick()

      list.value = [
        ...list.value,
        ...Array.from({ length: 30 }, (_, i) => asset(`m${i}`))
      ]
      await nextTick()

      expect(more.loadMore).toHaveBeenCalledOnce()
    })

    it('loads nothing when there are no more pages', async () => {
      const { list, more, details } = paged(5, false)

      details.open(list.value[4])
      await nextTick()

      expect(more.loadMore).not.toHaveBeenCalled()
    })

    it('tries again when more pages become available', async () => {
      const { list, more, details } = paged(5, false)
      details.open(list.value[4])
      await nextTick()

      more.hasMore.value = true
      await nextTick()

      expect(more.loadMore).toHaveBeenCalledOnce()
    })
  })
})
