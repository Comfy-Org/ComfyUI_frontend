import type { AssetItem } from '@comfyorg/assets-core/schema'
import { describe, expect, it } from 'vitest'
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

    it('moves on once a reload that already emptied the list is back', async () => {
      const assets = shallowRef([a, b, c])
      const details = useAssetDetails(assets)
      details.open(b)
      assets.value = []
      await nextTick()

      details.leave(b)
      assets.value = [a, c]
      await nextTick()

      expect(details.asset.value).toBe(c)
    })
  })
})
