import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { unflattenOutputAssets } from '@/platform/assets/adapters/outputAssetMappers'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { useOutputStacks } from '@/platform/assets/composables/useOutputStacks'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'

import {
  associateHistoryOutputs,
  createHistoryOutputRequests,
} from './historyOutputRequests'

vi.mock(import('@/platform/assets/adapters/outputAssetResolver'), {
  spy: true,
})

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

  it('lists the file shown on the card once when its job is opened', async () => {
    const [job] = unflattenOutputAssets(
      ['first', 'second', 'cover'].map((id, second) =>
        createAsset({
          id,
          name: `${id}.png`,
          job_id: 'job-1',
          created_at: `2025-01-01T00:00:0${second}.000Z`,
          user_metadata: {},
        }),
      ),
    )
    const { assetItems, toggleStack } = useOutputStacks({ assets: ref([job]) })

    await toggleStack(job)

    expect(assetItems.value.map(({ asset }) => asset.name)).toEqual([
      'cover.png',
      'second.png',
      'first.png',
    ])
  })

  describe('when two files of a job have the same name', () => {
    function jobOf(...files: Partial<AssetItem>[]) {
      const [job] = unflattenOutputAssets(
        files.map((file, second) =>
          createAsset({
            name: 'same.png',
            job_id: 'job-1',
            created_at: `2025-01-01T00:00:0${second}.000Z`,
            user_metadata: {},
            ...file,
          }),
        ),
      )
      return job
    }

    it.for([
      { files: 'no node', user_metadata: {} },
      {
        files: 'the same node',
        user_metadata: { jobId: 'job-1', nodeId: '9', subfolder: '' },
      },
    ])(
      'lists the one that is not on the card, from $files',
      async ({ user_metadata }) => {
        const job = jobOf(
          { id: 'other', user_metadata },
          { id: 'cover', user_metadata },
        )
        const { assetItems, toggleStack } = useOutputStacks({
          assets: ref([job]),
        })

        await toggleStack(job)

        expect(assetItems.value.map(({ id }) => id)).toEqual(['job-1', 'other'])
      },
    )

    it('lists the previous cover when the other file takes its place', async () => {
      const assets = ref([jobOf({ id: 'a' }, { id: 'b' })])
      const { assetItems, toggleStack } = useOutputStacks({ assets })
      await toggleStack(assets.value[0])
      expect(assetItems.value.map(({ id }) => id)).toEqual(['job-1', 'a'])

      assets.value = [jobOf({ id: 'a' }, { id: 'b', tags: ['temp'] })]

      await vi.waitFor(() =>
        expect(assetItems.value.map(({ id }) => id)).toEqual(['job-1', 'b']),
      )
    })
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

    it('reopens a history job without the files of its dropped load', async () => {
      const { search, job, listedIds, toggleStack } = setup()
      associateHistoryOutputs(
        getOutputAssetMetadata(job.user_metadata)!,
        createHistoryOutputRequests()('job-1', [], true),
      )
      const before = createDeferred<AssetItem[]>()
      const after = createDeferred<AssetItem[]>()
      vi.mocked(resolveOutputAssetItems)
        .mockReturnValueOnce(before.promise)
        .mockReturnValueOnce(after.promise)
      const openingBefore = toggleStack(job)

      search.value = 'cat'
      search.value = ''
      const openingAfter = toggleStack(job)
      before.resolve([file('dog')])
      await openingBefore
      expect(listedIds()).toEqual([job.id])

      after.resolve([file('cat')])
      await openingAfter
      expect(listedIds()).toEqual([job.id, 'cat'])
    })
  })

  describe('when the files of a job change', () => {
    const file = (id: string) =>
      createAsset({ id, name: `${id}.png`, user_metadata: undefined })

    function jobWith(cover: string, ...others: string[]) {
      const ids = [cover, ...others]
      return createAsset({
        id: 'job-1',
        name: `${cover}.png`,
        user_metadata: {
          jobId: 'job-1',
          assetId: cover,
          nodeId: 'node-1',
          subfolder: 'outputs',
          outputCount: ids.length,
          allOutputs: ids.map((id) =>
            fromPartial<AugmentedResultItem>({
              assetId: id,
              filename: `${id}.png`,
              nodeId: 'node-1',
              subfolder: 'outputs',
            }),
          ),
        },
      })
    }

    function resolveFrom(asset: AssetItem) {
      const outputs = getOutputAssetMetadata(asset.user_metadata)?.allOutputs
      return (outputs ?? [])
        .filter(({ filename }) => filename !== asset.name)
        .map(({ assetId }) => file(assetId!))
    }

    async function openJob(job: AssetItem) {
      const assets = ref([job])
      const stacks = useOutputStacks({ assets })
      vi.mocked(resolveOutputAssetItems).mockImplementation(async () =>
        resolveFrom(assets.value[0]),
      )
      await stacks.toggleStack(job)
      const listedNames = () =>
        stacks.assetItems.value.map(({ asset }) => asset.name)
      return { ...stacks, assets, listedNames }
    }

    it.for([
      {
        change: 'a file is deleted',
        after: jobWith('a', 'c'),
        listed: ['a.png', 'c.png'],
      },
      {
        change: 'another file loads',
        after: jobWith('a', 'b', 'c', 'd'),
        listed: ['a.png', 'b.png', 'c.png', 'd.png'],
      },
      {
        change: 'the file shown on the card is deleted',
        after: jobWith('b', 'c'),
        listed: ['b.png', 'c.png'],
      },
      {
        change: 'one file is left',
        after: jobWith('a'),
        listed: ['a.png'],
      },
    ])('lists its current files after $change', async ({ after, listed }) => {
      const { assets, listedNames } = await openJob(jobWith('a', 'b', 'c'))
      expect(listedNames()).toEqual(['a.png', 'b.png', 'c.png'])

      assets.value = [after]

      await vi.waitFor(() => expect(listedNames()).toEqual(listed))
    })

    it.for([
      { gone: 'a file', after: jobWith('a', 'c'), listed: ['a.png', 'c.png'] },
      {
        gone: 'the file shown on the card',
        after: jobWith('b', 'c'),
        listed: ['b.png', 'c.png'],
      },
    ])(
      'stops listing $gone at once, before the new list loads',
      async ({ after, listed }) => {
        const { assets, listedNames } = await openJob(jobWith('a', 'b', 'c'))
        vi.mocked(resolveOutputAssetItems).mockReturnValue(
          createDeferred<AssetItem[]>().promise,
        )

        assets.value = [after]

        expect(listedNames()).toEqual(listed)
      },
    )

    it('loads the list again when only the number of files changes', async () => {
      const job = jobWith('a', 'b')
      const { assets, listedNames } = await openJob(job)
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([
        file('b'),
        file('c'),
      ])

      assets.value = [
        { ...job, user_metadata: { ...job.user_metadata, outputCount: 3 } },
      ]

      await vi.waitFor(() =>
        expect(listedNames()).toEqual(['a.png', 'b.png', 'c.png']),
      )
    })

    it('closes a job whose changed files cannot be loaded', async () => {
      const { assets, isStackExpanded, listedNames } = await openJob(
        jobWith('a', 'b', 'c'),
      )
      vi.mocked(resolveOutputAssetItems).mockRejectedValue(new Error('offline'))

      assets.value = [jobWith('a', 'c')]

      await vi.waitFor(() => expect(listedNames()).toEqual(['a.png']))
      expect(isStackExpanded(assets.value[0])).toBe(false)
    })

    it('lists the current files of a job that changed while it was closed', async () => {
      const { assets, listedNames, toggleStack } = await openJob(
        jobWith('a', 'b', 'c'),
      )
      await toggleStack(assets.value[0])

      assets.value = [jobWith('a', 'c')]
      await nextTick()
      expect(listedNames()).toEqual(['a.png'])

      await toggleStack(assets.value[0])
      expect(listedNames()).toEqual(['a.png', 'c.png'])
    })

    it('keeps the newest files when an earlier load ends last', async () => {
      const { assets, listedNames } = await openJob(jobWith('a', 'b', 'c'))
      const earlier = createDeferred<AssetItem[]>()
      const later = createDeferred<AssetItem[]>()
      vi.mocked(resolveOutputAssetItems)
        .mockReturnValueOnce(earlier.promise)
        .mockReturnValueOnce(later.promise)

      assets.value = [jobWith('a', 'b')]
      await nextTick()
      assets.value = [jobWith('a', 'c')]
      await nextTick()
      later.resolve([file('c')])
      earlier.resolve([file('b')])
      await new Promise((resolve) => setTimeout(resolve))

      expect(listedNames()).toEqual(['a.png', 'c.png'])
    })

    it('stays open when its files change back before the new ones load', async () => {
      const { assets, listedNames } = await openJob(jobWith('a', 'b', 'c'))
      const obsolete = createDeferred<AssetItem[]>()
      vi.mocked(resolveOutputAssetItems).mockReturnValueOnce(obsolete.promise)

      assets.value = [jobWith('a', 'b')]
      await nextTick()
      assets.value = [jobWith('a', 'b', 'c')]
      await nextTick()
      obsolete.resolve([])
      await new Promise((resolve) => setTimeout(resolve))

      expect(listedNames()).toEqual(['a.png', 'b.png', 'c.png'])
    })

    it('lists files that arrive while the job is still opening', async () => {
      const opening = createDeferred<AssetItem[]>()
      const assets = ref([jobWith('a', 'b')])
      const { assetItems, toggleStack } = useOutputStacks({ assets })
      vi.mocked(resolveOutputAssetItems)
        .mockReturnValueOnce(opening.promise)
        .mockResolvedValueOnce([file('b'), file('c')])
      const opened = toggleStack(assets.value[0])

      assets.value = [jobWith('a', 'b', 'c')]
      await nextTick()
      opening.resolve([file('b')])
      await opened

      await vi.waitFor(() =>
        expect(assetItems.value.map(({ asset }) => asset.name)).toEqual([
          'a.png',
          'b.png',
          'c.png',
        ]),
      )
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

  it('requires complete descriptors for a history stack and retries an empty load', async () => {
    const parent = createAsset()
    const metadata = getOutputAssetMetadata(parent.user_metadata)!
    associateHistoryOutputs(
      metadata,
      createHistoryOutputRequests()('job-1', [], true),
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
      expect.objectContaining({ requireComplete: true }),
    )
    await stacks.toggleStack(parent)
    expect(stacks.isStackExpanded(parent)).toBe(true)
    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(2)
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
