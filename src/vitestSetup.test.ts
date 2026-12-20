import { describe, expect, it, vi } from 'vitest'

describe('registered LiteGraph type cleanup', { concurrent: false }, () => {
  it('clears registrations from a singleton created after a module reset', async ({
    onTestFinished,
  }) => {
    vi.resetModules()
    const { LGraphNode, LiteGraph } =
      await import('@/lib/litegraph/src/litegraph')
    LiteGraph.registerNodeType(
      'test/reset-module',
      class ResetModuleNode extends LGraphNode {},
    )
    expect(LiteGraph.registered_node_types['test/reset-module']).toBeDefined()

    onTestFinished(() => {
      expect(
        LiteGraph.registered_node_types['test/reset-module'],
      ).toBeUndefined()
    })
  })
})

describe('unit test network guard', () => {
  it('rejects absolute http requests instead of dialling out', async () => {
    await expect(fetch('https://example.com/thing')).rejects.toThrow(
      /Blocked a real network request/,
    )
  })

  it('rejects relative requests, which resolve against the happy-dom origin', async () => {
    await expect(fetch('/api/system_stats')).rejects.toThrow(
      /\/api\/system_stats/,
    )
  })

  it('rejects Request objects too', async () => {
    await expect(
      fetch(new Request('https://example.com/thing')),
    ).rejects.toThrow(/Blocked a real network request/)
  })

  it('rejects window.fetch, which code under test may reach for', async () => {
    await expect(window.fetch('https://example.com/thing')).rejects.toThrow(
      /Blocked a real network request/,
    )
  })

  it('delegates non-http schemes to the real fetch', async () => {
    const response = await fetch('data:text/plain,delegated')

    expect(
      await response.text(),
      'the guard blocks only http(s); a data: URL round-trips its body only through the real fetch',
    ).toBe('delegated')
  })

  it('restores the guard when the automatic reset clears a configured fetch', async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response('ok'))

    await expect(fetch('https://example.com/thing')).resolves.toBeInstanceOf(
      Response,
    )
    await expect(
      window.fetch('https://example.com/thing'),
    ).resolves.toBeInstanceOf(Response)

    vi.mocked(fetch).mockReset()
    await expect(fetch('https://example.com/thing')).rejects.toThrow(
      /Blocked a real network request/,
    )
  })

  it('errors a <script src> synchronously instead of fetching it', () => {
    const script = document.createElement('script')
    const events: string[] = []
    script.addEventListener('error', () => events.push('error'))
    script.addEventListener('load', () => events.push('load'))
    script.async = true
    script.src = 'https://example.com/external.js'
    document.head.appendChild(script)
    script.remove()

    expect(events).toEqual(['error'])
  })
})
