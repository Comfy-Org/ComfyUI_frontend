import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { useOutputStacks } from '@/platform/assets/composables/useOutputStacks'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'

vi.mock(import('@/platform/assets/adapters/outputAssetResolver'))

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolveFn, rejectFn) => {
    resolve = resolveFn
    reject = rejectFn
  })
  return { promise, resolve, reject }
}

function createAsset(overrides: Partial<AssetItem> = {}): AssetItem {
  return fromPartial({
    id: 'asset-1',
    name: 'parent.png',
    tags: [],
    created_at: '2025-01-01T00:00:00.000Z',
    user_metadata: {
      jobId: 'job-1',
      nodeId: 'node-1',
      subfolder: 'outputs',
      outputCount: 2,
    },
    ...overrides,
  })
}

describe('useOutputStacks', () => {
  it('expands stacks and exposes children as selectable assets', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })
    const childA = createAsset({
      id: 'child-a',
      name: 'child-a.png',
      user_metadata: undefined,
    })
    const childB = createAsset({
      id: 'child-b',
      name: 'child-b.png',
      user_metadata: undefined,
    })

    vi.mocked(resolveOutputAssetItems).mockResolvedValue([childA, childB])

    const { assetItems, isStackExpanded, selectableAssets, toggleStack } =
      useOutputStacks({ assets: ref([parent]) })

    await toggleStack(parent)

    expect(resolveOutputAssetItems).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'job-1' }),
      {
        createdAt: parent.created_at,
        excludeOutputKey: getOutputKey({
          nodeId: 'node-1',
          subfolder: 'outputs',
          filename: 'parent.png',
        }),
      },
    )
    expect(isStackExpanded(parent)).toBe(true)
    expect(assetItems.value.map((item) => item.asset.id)).toEqual([
      parent.id,
      childA.id,
      childB.id,
    ])
    expect(assetItems.value[1]).toMatchObject({
      asset: childA,
      isChild: true,
    })
    expect(assetItems.value[2]).toMatchObject({
      asset: childB,
      isChild: true,
    })
    expect(selectableAssets.value).toEqual([parent, childA, childB])
  })

  it('collapses an expanded stack when toggled again', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })
    const child = createAsset({
      id: 'child',
      name: 'child.png',
      user_metadata: undefined,
    })

    vi.mocked(resolveOutputAssetItems).mockResolvedValue([child])

    const { assetItems, isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([parent]),
    })

    await toggleStack(parent)
    await toggleStack(parent)

    expect(isStackExpanded(parent)).toBe(false)
    expect(assetItems.value.map((item) => item.asset.id)).toEqual([parent.id])
  })

  it('lists each file once when an expanded job is listed file by file', async () => {
    const fileMetadata = { jobId: 'job-1', subfolder: 'outputs' }
    const files = ['a', 'b'].map((id) =>
      createAsset({ id, name: `${id}.png`, user_metadata: fileMetadata }),
    )
    vi.mocked(resolveOutputAssetItems).mockResolvedValue(files)
    const parent = createAsset({ id: 'parent' })
    const assets = ref([parent])
    const { assetItems, toggleStack } = useOutputStacks({ assets })
    await toggleStack(parent)

    assets.value = files

    expect(assetItems.value.map(({ id }) => id)).toEqual(['a', 'b'])
  })

  describe('when the search changes', () => {
    const file = (id: string) =>
      createAsset({ id, name: `${id}.png`, user_metadata: undefined })

    function setup() {
      const search = ref('')
      const job = createAsset()
      const stacks = useOutputStacks({ assets: ref([job]), search })
      const listedIds = () =>
        stacks.assetItems.value.map(({ asset }) => asset.id)
      return { ...stacks, search, job, listedIds }
    }

    it('closes an open job and lists its files afresh each time', async () => {
      const { search, job, listedIds, toggleStack } = setup()
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([
        file('cat'),
        file('dog'),
      ])
      await toggleStack(job)
      expect(listedIds()).toEqual([job.id, 'cat', 'dog'])

      search.value = 'cat'
      expect(listedIds()).toEqual([job.id])
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([file('cat')])
      await toggleStack(job)
      expect(listedIds()).toEqual([job.id, 'cat'])

      search.value = ''
      expect(listedIds()).toEqual([job.id])
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([file('dog')])
      await toggleStack(job)
      expect(listedIds()).toEqual([job.id, 'dog'])
    })

    it('drops the files of a job that was still loading', async () => {
      const { search, job, listedIds, toggleStack } = setup()
      const before = createDeferred<AssetItem[]>()
      const after = createDeferred<AssetItem[]>()
      vi.mocked(resolveOutputAssetItems)
        .mockReturnValueOnce(before.promise)
        .mockReturnValueOnce(after.promise)
      const openingBefore = toggleStack(job)

      search.value = 'cat'
      const openingAfter = toggleStack(job)
      before.resolve([file('dog')])
      await openingBefore
      expect(listedIds()).toEqual([job.id])

      after.resolve([file('cat')])
      await openingAfter
      expect(listedIds()).toEqual([job.id, 'cat'])
    })

    it('keeps a job closed when its load ends after returning to the same search', async () => {
      const { search, job, listedIds, toggleStack } = setup()
      const files = createDeferred<AssetItem[]>()
      vi.mocked(resolveOutputAssetItems).mockReturnValue(files.promise)
      const opening = toggleStack(job)

      search.value = 'cat'
      search.value = ''
      files.resolve([file('dog')])
      await opening

      expect(listedIds()).toEqual([job.id])
    })
  })

  it('does not expand a job without an ID', async () => {
    const asset = createAsset({
      user_metadata: { jobId: '', subfolder: 'outputs', outputCount: 2 },
    })
    const { isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([asset]),
    })
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([createAsset()])

    await toggleStack(asset)

    expect(isStackExpanded(asset)).toBe(false)
  })

  it('ignores assets without stack metadata', async () => {
    const asset = createAsset({
      id: 'no-meta',
      name: 'no-meta.png',
      user_metadata: undefined,
    })

    const { assetItems, isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([asset]),
    })

    await toggleStack(asset)

    expect(resolveOutputAssetItems).not.toHaveBeenCalled()
    expect(isStackExpanded(asset)).toBe(false)
    expect(assetItems.value).toHaveLength(1)
    expect(assetItems.value[0].asset).toMatchObject(asset)
  })

  it('does not expand when no children are resolved', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })

    vi.mocked(resolveOutputAssetItems).mockResolvedValue([])

    const { assetItems, isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([parent]),
    })

    await toggleStack(parent)

    expect(isStackExpanded(parent)).toBe(false)
    expect(assetItems.value.map((item) => item.asset.id)).toEqual([parent.id])
  })

  it('does not expand when resolving children throws', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })

    vi.mocked(resolveOutputAssetItems).mockRejectedValue(
      new Error('resolve failed'),
    )

    const { assetItems, isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([parent]),
    })

    await toggleStack(parent)

    expect(isStackExpanded(parent)).toBe(false)
    expect(assetItems.value.map((item) => item.asset.id)).toEqual([parent.id])
  })

  it('guards against duplicate loads while a stack is resolving', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })
    const child = createAsset({
      id: 'child',
      name: 'child.png',
      user_metadata: undefined,
    })
    const deferred = createDeferred<AssetItem[]>()

    vi.mocked(resolveOutputAssetItems).mockReturnValue(deferred.promise)

    const { assetItems, toggleStack } = useOutputStacks({
      assets: ref([parent]),
    })

    const firstToggle = toggleStack(parent)
    const secondToggle = toggleStack(parent)

    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(1)

    deferred.resolve([child])

    await firstToggle
    await secondToggle

    expect(assetItems.value.map((item) => item.asset.id)).toEqual([
      parent.id,
      child.id,
    ])
  })

  it('applies current parent can_modify to cached children without re-resolving when parent refreshes', async () => {
    const parent = createAsset({
      id: 'parent-1',
      name: 'parent.png',
      can_modify: false,
    })
    const child = createAsset({
      id: 'child-1',
      name: 'child.png',
      user_metadata: undefined,
    })
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([child])

    const assets = ref([parent])
    const { assetItems, toggleStack } = useOutputStacks({ assets })

    await toggleStack(parent)

    expect(assetItems.value[1].asset.can_modify).toBe(false)
    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(1)

    assets.value = [{ ...parent, can_modify: true }]

    expect(assetItems.value[1].asset.can_modify).toBe(true)
    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(1)
  })

  it('uses parent latest can_modify when parent changes during in-flight stack resolution', async () => {
    const parent = createAsset({
      id: 'parent-2',
      name: 'parent.png',
      can_modify: false,
    })
    const child = createAsset({
      id: 'child-2',
      name: 'child.png',
      user_metadata: undefined,
    })
    const deferred = createDeferred<AssetItem[]>()
    vi.mocked(resolveOutputAssetItems).mockReturnValue(deferred.promise)

    const assets = ref([parent])
    const { assetItems, toggleStack } = useOutputStacks({ assets })

    const expanding = toggleStack(parent)
    assets.value = [{ ...parent, can_modify: true }]
    deferred.resolve([child])
    await expanding

    expect(assetItems.value[1].asset.can_modify).toBe(true)
  })

  it('preserves an explicit child can_modify over the parent value', async () => {
    const parent = createAsset({
      id: 'parent-3',
      name: 'parent.png',
      can_modify: true,
    })
    const deniedChild = createAsset({
      id: 'child-explicit-false',
      name: 'child-denied.png',
      can_modify: false,
      user_metadata: undefined,
    })
    const inheritedChild = createAsset({
      id: 'child-absent',
      name: 'child-inherited.png',
      user_metadata: undefined,
    })
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([
      deniedChild,
      inheritedChild,
    ])

    const assets = ref([parent])
    const { assetItems, toggleStack } = useOutputStacks({ assets })

    await toggleStack(parent)

    expect(assetItems.value[1].asset.can_modify).toBe(false)
    expect(assetItems.value[2].asset.can_modify).toBe(true)
  })
})
