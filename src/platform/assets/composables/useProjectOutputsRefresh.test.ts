import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import {
  PROJECT_OUTPUTS_REFRESH_MS,
  useProjectOutputsRefresh
} from '@/platform/assets/composables/useProjectOutputsRefresh'
import { api } from '@/scripts/api'
import type { PagedList } from '@/utils/pagedList'

vi.mock(import('@/scripts/api'))

const fetchApiMock = vi.mocked(api.fetchApi)

function asset(id: string): AssetItem {
  return {
    id,
    name: `${id}.png`,
    loader_path: `${id}.png`,
    tags: ['output'],
    created_at: '2026-12-15T00:00:00Z',
    updated_at: '2026-12-15T00:00:00Z'
  }
}

function newest(...ids: string[]): Response {
  const body: AssetResponse = {
    assets: ids.map(asset),
    total: ids.length,
    has_more: false
  }
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' }
  })
}

function outputList(ids: string[]) {
  return {
    hasMore: ref(false),
    isLoading: ref(false),
    items: ref(ids.map(asset)),
    invalidate: vi.fn(async () => undefined),
    loadMore: vi.fn(async () => false),
    loadNew: vi.fn(async () => undefined)
  } satisfies PagedList<AssetItem>
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useProjectOutputsRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    fetchApiMock.mockReset()
    setVisibility('visible')
  })

  function start(active: () => boolean, list: ReturnType<typeof outputList>) {
    const scope = effectScope()
    scope.run(() => useProjectOutputsRefresh(active, () => list))
    return scope
  }

  async function tick() {
    await vi.advanceTimersByTimeAsync(PROJECT_OUTPUTS_REFRESH_MS)
  }

  it('loads new outputs when the newest one is not listed yet', async () => {
    const list = outputList(['a'])
    fetchApiMock.mockResolvedValue(newest('b'))
    const scope = start(() => true, list)

    await tick()
    expect(fetchApiMock).toHaveBeenCalledTimes(1)
    expect(fetchApiMock.mock.calls[0][0]).toContain('limit=1')
    expect(list.loadNew).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('leaves the list alone while the newest output is already listed', async () => {
    const list = outputList(['a'])
    fetchApiMock.mockResolvedValue(newest('a'))
    const scope = start(() => true, list)

    await tick()
    await tick()
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(list.loadNew).not.toHaveBeenCalled()
    expect(list.invalidate).not.toHaveBeenCalled()
    scope.stop()
  })

  it('reloads an empty list from the start instead of walking back to a known id', async () => {
    const list = outputList([])
    fetchApiMock.mockResolvedValue(newest('a'))
    const scope = start(() => true, list)

    await tick()
    expect(list.invalidate).toHaveBeenCalledTimes(1)
    expect(list.loadNew).not.toHaveBeenCalled()
    scope.stop()
  })

  it('ignores a failed check and tries again on the next tick', async () => {
    const list = outputList(['a'])
    fetchApiMock.mockRejectedValueOnce(new Error('offline'))
    fetchApiMock.mockResolvedValueOnce(new Response('', { status: 503 }))
    fetchApiMock.mockResolvedValueOnce(newest('b'))
    const scope = start(() => true, list)

    await tick()
    await tick()
    expect(list.loadNew).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledTimes(1)
    await tick()
    expect(list.loadNew).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('skips a tick while the previous check is still running', async () => {
    const list = outputList(['a'])
    let release!: (r: Response) => void
    fetchApiMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => (release = resolve))
    )
    const scope = start(() => true, list)

    await tick()
    await tick()
    expect(fetchApiMock).toHaveBeenCalledTimes(1)
    release(newest('a'))
    scope.stop()
  })

  it('does not check while inactive, and stops when it turns inactive', async () => {
    const active = ref(false)
    const list = outputList(['a'])
    fetchApiMock.mockResolvedValue(newest('b'))
    const scope = start(() => active.value, list)

    await tick()
    expect(fetchApiMock).not.toHaveBeenCalled()

    active.value = true
    await nextTick()
    await tick()
    expect(fetchApiMock).toHaveBeenCalledTimes(1)

    active.value = false
    await nextTick()
    await tick()
    expect(fetchApiMock).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('pauses while the page is hidden and checks once it is shown again', async () => {
    const list = outputList(['a'])
    fetchApiMock.mockResolvedValue(newest('a'))
    const scope = start(() => true, list)

    setVisibility('hidden')
    await nextTick()
    await tick()
    expect(fetchApiMock).not.toHaveBeenCalled()

    setVisibility('visible')
    await nextTick()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchApiMock).toHaveBeenCalledTimes(1)
    scope.stop()
  })
})
