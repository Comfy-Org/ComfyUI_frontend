import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import {
  PROJECT_OUTPUTS_REFRESH_MS,
  useProjectOutputsRefresh,
} from '@/platform/assets/composables/useProjectOutputsRefresh'
import { api } from '@/scripts/api'
import type { PagedList } from '@/utils/pagedList'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const fetchApiMock = vi.mocked(api.fetchApi)

function asset(id: string, name = `${id}.png`, tags = ['output']): AssetItem {
  return {
    id,
    name,
    loader_path: name,
    tags,
    created_at: '2026-12-15T00:00:00Z',
    updated_at: '2026-12-15T00:00:00Z',
  }
}

function newest(...assets: (string | AssetItem)[]): Response {
  const body: AssetResponse = {
    assets: assets.map((a) => (typeof a === 'string' ? asset(a) : a)),
    total: assets.length,
    has_more: false,
  }
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  })
}

function outputList(ids: string[]) {
  return {
    hasMore: ref(false),
    isLoading: ref(false),
    items: ref(ids.map((id) => asset(id))),
    invalidate: vi.fn(async () => undefined),
    loadMore: vi.fn(async () => false),
    loadNew: vi.fn(async () => undefined),
  } satisfies PagedList<AssetItem>
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useProjectOutputsRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    fetchApiMock.mockReset()
    vi.mocked(reportError).mockReset()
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
    fetchApiMock.mockImplementation(async () => newest('b'))
    const scope = start(() => true, list)

    await tick()
    expect(fetchApiMock).toHaveBeenCalledTimes(1)
    expect(fetchApiMock.mock.calls[0][0]).toContain('limit=10')
    expect(list.loadNew).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('leaves the list alone while the newest output is already listed', async () => {
    const list = outputList(['a'])
    fetchApiMock.mockImplementation(async () => newest('a'))
    const scope = start(() => true, list)

    await tick()
    await tick()
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(list.loadNew).not.toHaveBeenCalled()
    expect(list.invalidate).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    scope.stop()
  })

  it('reloads an empty list from the start instead of walking back to a known id', async () => {
    const list = outputList([])
    fetchApiMock.mockImplementation(async () => newest('a'))
    const scope = start(() => true, list)

    await tick()
    expect(list.invalidate).toHaveBeenCalledTimes(1)
    expect(list.loadNew).not.toHaveBeenCalled()
    scope.stop()
  })

  it('compares against the newest output the list would show, skipping compare copies', async () => {
    const list = outputList(['a'])
    fetchApiMock.mockImplementation(async () =>
      newest(asset('c', 'comfy.compare.c.png', ['temp']), 'a'),
    )
    const scope = start(() => true, list)

    await tick()
    await tick()
    expect(list.loadNew).not.toHaveBeenCalled()
    scope.stop()
  })

  it('reports a failed check and tries again on the next tick', async () => {
    const list = outputList(['a'])
    fetchApiMock.mockRejectedValueOnce(new Error('offline'))
    fetchApiMock.mockResolvedValueOnce(new Response('', { status: 503 }))
    fetchApiMock.mockImplementation(async () => newest('b'))
    const scope = start(() => true, list)

    await tick()
    await tick()
    expect(list.loadNew).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledTimes(2)
    await tick()
    expect(list.loadNew).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('skips a tick while the previous check is still running', async () => {
    const list = outputList(['a'])
    let release!: (r: Response) => void
    fetchApiMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => (release = resolve)),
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
    fetchApiMock.mockImplementation(async () => newest('b'))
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
    fetchApiMock.mockImplementation(async () => newest('a'))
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
