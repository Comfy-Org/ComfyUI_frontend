import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

function createApi() {
  return new ComfyApi({
    isCloud: true,
    featureFlagOverride: () => undefined,
    onFreeMemory: () => {},
  })
}

const BLUEPRINT_COUNT = 115

function blueprintIndex() {
  return Object.fromEntries(
    Array.from({ length: BLUEPRINT_COUNT }, (_, i) => [
      `bp-${i}`,
      { name: `Blueprint ${i}`, info: { node_pack: 'comfy-core' } },
    ]),
  )
}

describe('ComfyApi.getGlobalSubgraphs', () => {
  it('fetches blueprint contents a few at a time instead of all at once', async () => {
    const api = createApi()
    let inFlight = 0
    let maxInFlight = 0
    const pending: Array<() => void> = []

    vi.spyOn(api, 'fetchApi').mockImplementation(async (route: string) => {
      if (route === '/global_subgraphs') return Response.json(blueprintIndex())
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise<void>((resolve) => pending.push(resolve))
      inFlight--
      return Response.json({ data: `{"id":"${route}"}` })
    })

    const subgraphs = await api.getGlobalSubgraphs()
    const contents = Promise.all(
      Object.values(subgraphs).map((subgraph) => subgraph.data),
    )

    for (let answered = 0; answered < BLUEPRINT_COUNT; answered++) {
      await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0))
      pending.shift()!()
    }

    const data = await contents
    expect(data).toHaveLength(BLUEPRINT_COUNT)
    expect(data[BLUEPRINT_COUNT - 1]).toBe(
      `{"id":"/global_subgraphs/bp-${BLUEPRINT_COUNT - 1}"}`,
    )
    expect(maxInFlight).toBeGreaterThan(1)
    expect(maxInFlight).toBeLessThanOrEqual(6)
  })

  it('gives up on a stalled body so queued blueprints still load', async () => {
    vi.useFakeTimers()
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      setTimeout(
        () => controller.abort(new DOMException('timeout', 'TimeoutError')),
        ms,
      )
      return controller.signal
    })
    try {
      const api = createApi()
      vi.spyOn(api, 'fetchApi').mockImplementation(
        async (route: string, options?: RequestInit) => {
          if (route === '/global_subgraphs')
            return Response.json(blueprintIndex())
          const stalled = Number(route.split('bp-')[1]) < 6
          if (!stalled) return Response.json({ data: '{}' })
          const signal = options?.signal
          const stalledBody = new ReadableStream({
            start(controller) {
              signal?.addEventListener('abort', () =>
                controller.error(signal.reason),
              )
            },
          })
          return new Response(stalledBody, { status: 200 })
        },
      )

      const subgraphs = await api.getGlobalSubgraphs()
      const results = Promise.allSettled(
        Object.values(subgraphs).map((subgraph) => subgraph.data),
      )
      await vi.advanceTimersByTimeAsync(60_000)

      const settled = await results
      expect(settled.filter((r) => r.status === 'rejected')).toHaveLength(6)
      expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(
        BLUEPRINT_COUNT - 6,
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps loading the remaining blueprints when one fetch fails', async () => {
    const api = createApi()
    vi.spyOn(api, 'fetchApi').mockImplementation(async (route: string) => {
      if (route === '/global_subgraphs') return Response.json(blueprintIndex())
      if (route === '/global_subgraphs/bp-0')
        throw new DOMException('Fetch timeout', 'TimeoutError')
      return Response.json({ data: '{}' })
    })

    const subgraphs = await api.getGlobalSubgraphs()
    const results = await Promise.allSettled(
      Object.values(subgraphs).map((subgraph) => subgraph.data),
    )

    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(
      BLUEPRINT_COUNT - 1,
    )
  })
})
