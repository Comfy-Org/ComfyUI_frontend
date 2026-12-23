import type { JobDetail, JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, toValue } from 'vue'

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { api } from '@/scripts/api'

import { useOutputStacks } from './useOutputStacks'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/composables/useFeatureFlags'))

describe('output stacks over job history', () => {
  beforeEach(() => {
    vi.mocked(fetch).mockImplementation(async () => new Response('[]'))
  })

  function job(id: string): JobListItem {
    return {
      id,
      status: 'completed',
      create_time: 1700000000000,
      execution_start_time: 1700000000000,
      priority: 0,
      outputs_count: 2,
      previewable_outputs_count: 2,
      preview_output: {
        filename: `${id}-a.png`,
        mediaType: 'images',
        nodeId: '1',
        subfolder: '',
        type: 'output',
      },
    }
  }

  function detail(id: string): JobDetail {
    return {
      ...job(id),
      outputs: {
        '1': {
          images: [
            { filename: `${id}-a.png`, subfolder: '', type: 'output' },
            { filename: `${id}-b.png`, subfolder: '', type: 'output' },
          ],
        },
      },
    }
  }

  it('updates expanded stack children when only execution timing changes', async () => {
    const original = job('timed')
    let current = original
    vi.mocked(api.getHistory).mockImplementation(async () => [
      structuredClone(current),
    ])
    vi.mocked(api.getJobDetail).mockImplementation(async (id) => detail(id))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(2),
    )
    const stacks = useOutputStacks({
      assets: computed(() => [...toValue(store.outputAssets.items)]),
    })
    await stacks.toggleStack(toValue(store.outputAssets.items)[0])
    const child = () => stacks.assetItems.value.find(({ isChild }) => isChild)
    expect(child()?.asset.name).toBe('timed-b.png')

    current = { ...original, execution_end_time: original.create_time + 6000 }
    await store.outputAssets.loadNew()
    expect(child()?.asset.user_metadata?.executionTimeInSeconds).toBe(6)
    expect(stacks.isStackExpanded(toValue(store.outputAssets.items)[0])).toBe(
      true,
    )
    expect(api.getJobDetail).toHaveBeenCalledTimes(1)
  })

  it('does not expand a stack from a failed descriptor attempt', async () => {
    vi.mocked(api.getHistory).mockResolvedValue([job('retry-stack')])
    vi.mocked(api.getJobDetail)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue(detail('retry-stack'))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.items)).toHaveLength(1),
    )
    await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalledTimes(1))
    // Let the prefetch settle before an explicit expansion retries it.
    await vi.advanceTimersByTimeAsync(0)
    const stacks = useOutputStacks({
      assets: computed(() => [...toValue(store.outputAssets.items)]),
    })
    const parent = toValue(store.outputAssets.items)[0]
    await stacks.toggleStack(parent)
    expect(stacks.isStackExpanded(parent)).toBe(true)
    expect(
      stacks.assetItems.value.filter(({ isChild }) => isChild),
    ).toHaveLength(1)
    expect(api.getJobDetail).toHaveBeenCalledTimes(2)
  })

  it('applies a timing refresh that arrives while a stack is expanding', async () => {
    const original = job('expanding')
    let current = original
    vi.mocked(api.getHistory).mockImplementation(async () => [
      structuredClone(current),
    ])
    let resolveDetail!: (result: JobDetail) => void
    vi.mocked(api.getJobDetail).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDetail = resolve
        }),
    )
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.items)).toHaveLength(1),
    )
    const stacks = useOutputStacks({
      assets: computed(() => [...toValue(store.outputAssets.items)]),
    })
    current = { ...original, execution_end_time: original.create_time + 1000 }
    await store.outputAssets.loadNew()
    const expansion = stacks.toggleStack(toValue(store.outputAssets.items)[0])
    await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalledTimes(1))

    current = { ...original, execution_end_time: original.create_time + 9000 }
    await store.outputAssets.loadNew()
    resolveDetail(detail('expanding'))
    await expansion

    const parent = toValue(store.outputAssets.items)[0]
    const children = stacks.assetItems.value.filter(({ isChild }) => isChild)
    expect(parent.user_metadata?.executionTimeInSeconds).toBe(9)
    expect(children.map(({ asset }) => asset.name)).toEqual(['expanding-b.png'])
    expect(children[0].asset.user_metadata?.executionTimeInSeconds).toBe(9)
    expect(stacks.isStackExpanded(parent)).toBe(true)
    expect(api.getJobDetail).toHaveBeenCalledTimes(1)
  })

  describe('when an open job publishes new outputs', () => {
    async function openJob() {
      let revision = 1
      const publications = new Map<number, (detail: JobDetail) => void>()
      vi.mocked(api.getHistory).mockImplementation(async () => [
        { ...job('rerun'), output_revision: `${revision}` },
      ])
      vi.mocked(api.getJobDetail).mockImplementation(
        () =>
          new Promise((resolve) => {
            publications.set(revision, resolve)
          }),
      )
      const store = useAssetsStore()
      await vi.waitFor(() => expect(publications.has(1)).toBe(true))
      const stacks = useOutputStacks({
        assets: computed(() => [...toValue(store.outputAssets.items)]),
      })
      const parent = () => toValue(store.outputAssets.items)[0]

      return {
        parent,
        isOpen: () => stacks.isStackExpanded(parent()),
        toggle: () => stacks.toggleStack(parent()),
        listedNames: () =>
          stacks.assetItems.value.map(({ asset }) => asset.name),
        async publish() {
          revision++
          await store.outputAssets.loadNew()
        },
        async load(file: string) {
          const publication = revision
          await vi.waitFor(() =>
            expect(publications.has(publication)).toBe(true),
          )
          const result = detail('rerun')
          result.outputs!['1'].images![1].filename = file
          publications.get(publication)!(result)
        },
      }
    }

    it('replaces the earlier files and stays open', async () => {
      const { isOpen, listedNames, load, publish, toggle } = await openJob()
      const opening = toggle()
      await load('first.png')
      await opening
      expect(listedNames()).toEqual(['rerun-a.png', 'first.png'])

      await publish()
      expect(listedNames()).toEqual(['rerun-a.png'])

      await load('second.png')
      await vi.waitFor(() =>
        expect(listedNames()).toEqual(['rerun-a.png', 'second.png']),
      )
      expect(isOpen()).toBe(true)
    })

    it('finishes opening with the files that replaced the requested ones', async () => {
      const { isOpen, listedNames, load, publish, toggle } = await openJob()
      const opening = toggle()

      await publish()
      await load('second.png')
      await opening

      expect(isOpen()).toBe(true)
      expect(listedNames()).toEqual(['rerun-a.png', 'second.png'])
    })

    it('stays open when another publication cancels a reload', async () => {
      const { isOpen, listedNames, load, publish, toggle } = await openJob()
      const opening = toggle()
      await load('first.png')
      await opening

      await publish()
      await publish()
      await load('third.png')

      await vi.waitFor(() =>
        expect(listedNames()).toEqual(['rerun-a.png', 'third.png']),
      )
      expect(isOpen()).toBe(true)
    })
  })
})
