import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'

import { resolveOutputAssetResolution } from '@/platform/assets/adapters/outputAssetResolver'
import { mockPagedList } from '@/utils/__tests__/pagedListUtils'

import { useCloudHistoryResolutions } from './useCloudHistoryResolutions'

vi.mock(import('@/platform/assets/adapters/outputAssetResolver'), () => ({
  resolveOutputAssetResolution: vi.fn(),
}))
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

function historyAsset(jobId: string) {
  return fromPartial<AssetItem>({
    id: jobId,
    name: `${jobId}.png`,
    created_at: '2026-01-01T00:00:00Z',
    user_metadata: { jobId, nodeId: '1', subfolder: '', outputCount: 2 },
  })
}

function child(name: string) {
  return fromPartial<AssetItem>({ id: name, name })
}

function setup(items: AssetItem[]) {
  const assets = shallowRef(items)
  const loading = ref(false)
  const history = mockPagedList<AssetItem>({
    items: assets,
    isLoading: loading,
  })
  const scope = effectScope()
  const resolved = scope.run(() => useCloudHistoryResolutions(history))!
  async function refresh(times = 1, beforeRefresh?: (attempt: number) => void) {
    for (let attempt = 1; attempt <= times; attempt++) {
      beforeRefresh?.(attempt)
      loading.value = true
      await nextTick()
      loading.value = false
      await nextTick()
      await Promise.resolve()
    }
  }
  return { assets, resolved, refresh, scope }
}

it('retries a partial resolution on later refreshes and keeps its usable items', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000)
  const resolve = vi.mocked(resolveOutputAssetResolution)
  resolve
    .mockResolvedValueOnce({ items: [child('preview')], complete: false })
    .mockResolvedValue({
      items: [child('second'), child('preview')],
      complete: true,
    })
  const { resolved, refresh, scope } = setup([historyAsset('job')])
  await vi.waitFor(() =>
    expect(resolved.value.job?.map(({ name }) => name)).toEqual(['preview']),
  )

  await refresh()
  expect(resolve).toHaveBeenCalledTimes(1)

  clock.mockReturnValue(11_000)
  await refresh()
  await vi.waitFor(() =>
    expect(resolved.value.job?.map(({ name }) => name)).toEqual([
      'second',
      'preview',
    ]),
  )
  expect(resolve).toHaveBeenLastCalledWith(expect.anything(), {
    createdAt: '2026-01-01T00:00:00Z',
    fallbackItems: [child('preview')],
  })

  clock.mockReturnValue(100_000)
  await refresh(5)
  expect(resolve).toHaveBeenCalledTimes(2)
  scope.stop()
})

it('stops retrying a partial resolution after a bounded number of attempts', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
  const resolve = vi.mocked(resolveOutputAssetResolution)
  resolve.mockReset()
  resolve.mockResolvedValue({ items: [child('preview')], complete: false })
  const { assets, refresh, scope } = setup([historyAsset('job')])
  await refresh(10, (i) => clock.mockReturnValue(i * 60_000))
  expect(resolve).toHaveBeenCalledTimes(6)

  assets.value = [historyAsset('job')]
  await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(7))
  scope.stop()
})
