import { assert, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

import { api } from '@/scripts/api'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import { classifyAssetUrl } from '@/workbench/extensions/agent/utils/replyAssets'

import { useBoundComparePairs } from './useBoundComparePairs'

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: false }))

const pair: ComparePair = {
  v: 1,
  kind: 'upscale',
  before: { filename: 'photo.png', subfolder: '', type: 'input' },
  after: { node_id: '9', filename: 'up.png', subfolder: '', type: 'output' },
  align: 'exact',
  job_id: 'job-1',
  job_started_at: '2026-12-04T10:00:00Z',
}

function result(filename: string) {
  const asset = classifyAssetUrl(`/api/view?filename=${filename}&type=output`)
  assert.exists(asset)
  return asset
}

function bind(assets = [result('up.png')], pairs = [pair]) {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const binding = scope.run(() => useBoundComparePairs(assets, pairs))
  assert.exists(binding)
  return { ...binding, stop: () => scope.stop() }
}

function beforeResponse() {
  return new Response(null, {
    headers: { 'Last-Modified': 'Fri, 04 Dec 2026 09:00:00 GMT' },
  })
}

it('shares pending bytes without allocating for a disposed owner or revoking a surviving owner’s URL', async () => {
  const asset = result('up.png')
  let resolveBody!: (image: Blob) => void
  const body = new Promise<Blob>((resolve) => {
    resolveBody = resolve
  })
  const response = beforeResponse()
  const readBody = vi.spyOn(response, 'blob').mockReturnValue(body)
  const fetchApi = vi.spyOn(api, 'fetchApi').mockResolvedValue(response)
  const create = vi.spyOn(URL, 'createObjectURL')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')

  const disposed = bind([asset])
  const first = bind([asset])
  const second = bind([asset])
  await vi.waitFor(() => expect(readBody).toHaveBeenCalledOnce())
  disposed.stop()
  resolveBody(new Blob(['image']))

  await vi.waitFor(() => expect(second.boundCompareFor(asset)).not.toBeNull())
  const firstUrl = first.boundCompareFor(asset)?.beforeUrl
  const secondUrl = second.boundCompareFor(asset)?.beforeUrl
  assert.exists(firstUrl)
  assert.exists(secondUrl)
  expect(fetchApi).toHaveBeenCalledOnce()
  expect(create).toHaveBeenCalledTimes(2)
  expect(firstUrl).not.toBe(secondUrl)

  first.stop()
  expect(revoke.mock.calls).toEqual([[firstUrl]])
  expect(second.boundCompareFor(asset)?.beforeUrl).toBe(secondUrl)

  second.stop()
  expect(revoke.mock.calls).toEqual([[firstUrl], [secondUrl]])
})

it('releases the Before URL only after the last result sharing it is dismissed', async () => {
  const first = result('up.png')
  const second = result('other.png')
  const response = beforeResponse()
  vi.spyOn(response, 'blob').mockResolvedValue(new Blob(['image']))
  vi.spyOn(api, 'fetchApi').mockResolvedValue(response)
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const binding = bind(
    [first, second],
    [pair, { ...pair, after: { ...pair.after, filename: 'other.png' } }],
  )
  await vi.waitFor(() => expect(binding.boundCompareFor(first)).not.toBeNull())
  const url = binding.boundCompareFor(first)?.beforeUrl
  assert.exists(url)

  binding.dismissCompareFor(first)
  await nextTick()

  expect(binding.boundCompareFor(first)).toBeNull()
  expect(binding.boundCompareFor(second)?.beforeUrl).toBe(url)
  expect(revoke).not.toHaveBeenCalled()

  binding.dismissCompareFor(second)
  await nextTick()

  expect(binding.boundCompareFor(second)).toBeNull()
  expect(revoke).toHaveBeenCalledExactlyOnceWith(url)

  binding.stop()
  expect(revoke).toHaveBeenCalledOnce()
})
