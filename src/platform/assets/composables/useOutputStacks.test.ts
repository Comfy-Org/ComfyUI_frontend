import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useOutputStacks } from '@/platform/assets/composables/useOutputStacks'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'
import { associateHistoryOutputs, createHistoryOutputRequests } from './historyOutputRequests'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'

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
      outputCount: 2
    },
    ...overrides
  })
}

describe('useOutputStacks', () => {
  it('expands stacks and exposes children as selectable assets', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })
    const childA = createAsset({
      id: 'child-a',
      name: 'child-a.png',
      user_metadata: undefined
    })
    const childB = createAsset({
      id: 'child-b',
      name: 'child-b.png',
      user_metadata: undefined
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
          filename: 'parent.png'
        })
      }
    )
    expect(isStackExpanded(parent)).toBe(true)
    expect(assetItems.value.map((item) => item.asset.id)).toEqual([
      parent.id,
      childA.id,
      childB.id
    ])
    expect(assetItems.value[1]).toMatchObject({
      asset: childA,
      isChild: true
    })
    expect(assetItems.value[2]).toMatchObject({
      asset: childB,
      isChild: true
    })
    expect(selectableAssets.value).toEqual([parent, childA, childB])
  })

  it('collapses an expanded stack when toggled again', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })
    const child = createAsset({
      id: 'child',
      name: 'child.png',
      user_metadata: undefined
    })

    vi.mocked(resolveOutputAssetItems).mockResolvedValue([child])

    const { assetItems, isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([parent])
    })

    await toggleStack(parent)
    await toggleStack(parent)

    expect(isStackExpanded(parent)).toBe(false)
    expect(assetItems.value.map((item) => item.asset.id)).toEqual([parent.id])
  })

  it('lists each file once when an expanded job is listed file by file', async () => {
    const fileMetadata = { jobId: 'job-1', subfolder: 'outputs' }
    const files = ['a', 'b'].map((id) =>
      createAsset({ id, name: `${id}.png`, user_metadata: fileMetadata })
    )
    vi.mocked(resolveOutputAssetItems).mockResolvedValue(files)
    const parent = createAsset({ id: 'parent' })
    const assets = ref([parent])
    const { assetItems, toggleStack } = useOutputStacks({ assets })
    await toggleStack(parent)

    assets.value = files

    expect(assetItems.value.map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('ignores assets without stack metadata', async () => {
    const asset = createAsset({
      id: 'no-meta',
      name: 'no-meta.png',
      user_metadata: undefined
    })

    const { assetItems, isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([asset])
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
      assets: ref([parent])
    })

    await toggleStack(parent)

    expect(isStackExpanded(parent)).toBe(false)
    expect(assetItems.value.map((item) => item.asset.id)).toEqual([parent.id])
  })

  it('requires complete descriptors for a history stack and retries an empty load', async () => {
    const parent = createAsset()
    const metadata = getOutputAssetMetadata(parent.user_metadata)!
    associateHistoryOutputs(
      metadata,
      createHistoryOutputRequests()('job-1', [], true)
    )
    const child = createAsset({ id: 'child', name: 'child.png' })
    vi.mocked(resolveOutputAssetItems)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([child])
    const stacks = useOutputStacks({ assets: ref([parent]) })

    await stacks.toggleStack(parent)
    expect(stacks.isStackExpanded(parent)).toBe(false)
    expect(resolveOutputAssetItems).toHaveBeenLastCalledWith(
      metadata,
      expect.objectContaining({ requireComplete: true })
    )
    await stacks.toggleStack(parent)
    expect(stacks.isStackExpanded(parent)).toBe(true)
    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(2)
  })

  it('does not expand when resolving children throws', async () => {
    const parent = createAsset({ id: 'parent', name: 'parent.png' })

    vi.mocked(resolveOutputAssetItems).mockRejectedValue(
      new Error('resolve failed')
    )

    const { assetItems, isStackExpanded, toggleStack } = useOutputStacks({
      assets: ref([parent])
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
      user_metadata: undefined
    })
    const deferred = createDeferred<AssetItem[]>()

    vi.mocked(resolveOutputAssetItems).mockReturnValue(deferred.promise)

    const { assetItems, toggleStack } = useOutputStacks({
      assets: ref([parent])
    })

    const firstToggle = toggleStack(parent)
    const secondToggle = toggleStack(parent)

    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(1)

    deferred.resolve([child])

    await firstToggle
    await secondToggle

    expect(assetItems.value.map((item) => item.asset.id)).toEqual([
      parent.id,
      child.id
    ])
  })

  it('applies current parent can_modify to cached children without re-resolving when parent refreshes', async () => {
    const parent = createAsset({
      id: 'parent-1',
      name: 'parent.png',
      can_modify: false
    })
    const child = createAsset({
      id: 'child-1',
      name: 'child.png',
      user_metadata: undefined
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
      can_modify: false
    })
    const child = createAsset({
      id: 'child-2',
      name: 'child.png',
      user_metadata: undefined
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
      can_modify: true
    })
    const deniedChild = createAsset({
      id: 'child-explicit-false',
      name: 'child-denied.png',
      can_modify: false,
      user_metadata: undefined
    })
    const inheritedChild = createAsset({
      id: 'child-absent',
      name: 'child-inherited.png',
      user_metadata: undefined
    })
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([
      deniedChild,
      inheritedChild
    ])

    const assets = ref([parent])
    const { assetItems, toggleStack } = useOutputStacks({ assets })

    await toggleStack(parent)

    expect(assetItems.value[1].asset.can_modify).toBe(false)
    expect(assetItems.value[2].asset.can_modify).toBe(true)
  })
})
