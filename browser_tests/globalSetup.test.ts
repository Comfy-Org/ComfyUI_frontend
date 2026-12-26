import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { runGlobalSetup as runSetup } from '@e2e/globalSetup'
import { describe, expect, it, vi } from 'vitest'

/** Never reaches the network: a test opts in to a socket probe explicitly. */
function runGlobalSetup(
  dependencies: Parameters<typeof runSetup>[0],
): ReturnType<typeof runSetup> {
  return runSetup({
    probeSocket: () => Promise.resolve(null),
    ...dependencies,
  })
}

function response(status: number): Response {
  return new Response(null, { status })
}

describe('browser test global setup', () => {
  it.for([
    { name: 'missing route', status: 404 },
    { name: 'method mismatch', status: 405 },
  ])('rejects a $name response (HTTP $status)', async ({ status }) => {
    const fetchRequest = vi.fn<typeof fetch>(() =>
      Promise.resolve(response(status)),
    )

    await expect(
      runGlobalSetup({
        env: { CI: '1' },
        fetch: fetchRequest,
        backup: vi.fn(),
      }),
    ).rejects.toThrow('expected ComfyUI_devtools GET endpoint is unavailable')
    expect(fetchRequest).toHaveBeenCalledWith(
      'http://localhost:8188/api/devtools/fake_model.safetensors',
      expect.objectContaining({
        method: 'GET',
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it.for([
    { name: 'healthy route', result: () => Promise.resolve(response(200)) },
    {
      name: 'inconclusive response',
      result: () => Promise.resolve(response(503)),
    },
    {
      name: 'network failure',
      result: () => Promise.reject(new TypeError('network unavailable')),
    },
  ])('leaves a $name to its owning fixture', async ({ result }) => {
    const fetchRequest = vi.fn<typeof fetch>(result)

    await expect(
      runGlobalSetup({
        env: { CI: '1' },
        fetch: fetchRequest,
        backup: vi.fn(),
      }),
    ).resolves.toBeUndefined()
  })

  it('bounds an unresponsive probe and leaves the failure to the fixture', async () => {
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) => {
        const controller = new AbortController()
        setTimeout(() => controller.abort(), ms)
        return controller.signal
      })
    const fetchRequest = vi.fn<typeof fetch>((_, init) => {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason),
          { once: true },
        )
      })
    })

    const setup = runGlobalSetup({
      env: { CI: '1' },
      fetch: fetchRequest,
      backup: vi.fn(),
    })
    await vi.advanceTimersByTimeAsync(5_000)

    await expect(setup).resolves.toBeUndefined()
    expect(timeout).toHaveBeenCalledWith(5_000)
  })

  it.for([
    {
      name: 'remote browser URL',
      env: { CI: '1', PLAYWRIGHT_TEST_URL: 'https://testcloud.comfy.org' },
    },
    {
      name: 'local Vite proxy with an explicit remote setup API',
      env: {
        CI: '1',
        PLAYWRIGHT_TEST_URL: 'http://localhost:5173',
        PLAYWRIGHT_SETUP_API_URL: 'https://testcloud.comfy.org',
      },
    },
  ])('skips the probe for $name', async ({ env }) => {
    const fetchRequest = vi.fn<typeof fetch>()

    await runGlobalSetup({ env, fetch: fetchRequest, backup: vi.fn() })

    expect(fetchRequest).not.toHaveBeenCalled()
  })

  it('probes a direct local backend despite a stale remote dev-server URL', async () => {
    const fetchRequest = vi.fn<typeof fetch>(() =>
      Promise.resolve(response(200)),
    )

    await runGlobalSetup({
      env: {
        CI: '1',
        PLAYWRIGHT_TEST_URL: 'http://localhost:8188',
        DEV_SERVER_COMFYUI_URL: 'https://testcloud.comfy.org',
      },
      fetch: fetchRequest,
      backup: vi.fn(),
    })

    expect(fetchRequest).toHaveBeenCalledWith(
      'http://localhost:8188/api/devtools/fake_model.safetensors',
      expect.any(Object),
    )
  })

  it.for([
    {
      name: 'a trailing slash',
      apiUrl: 'http://localhost:8188/',
      endpoint: 'http://localhost:8188/api/devtools/fake_model.safetensors',
    },
    {
      name: 'a path prefix',
      apiUrl: 'http://localhost:8188/comfy',
      endpoint:
        'http://localhost:8188/comfy/api/devtools/fake_model.safetensors',
    },
  ])('preserves $name in the setup API URL', async ({ apiUrl, endpoint }) => {
    const fetchRequest = vi.fn<typeof fetch>(() =>
      Promise.resolve(response(200)),
    )

    await runGlobalSetup({
      env: {
        CI: '1',
        PLAYWRIGHT_SETUP_API_URL: apiUrl,
      },
      fetch: fetchRequest,
      backup: vi.fn(),
    })

    expect(fetchRequest).toHaveBeenCalledWith(endpoint, expect.any(Object))
  })

  it('honors an explicit local setup API despite a remote Vite backend', async () => {
    const fetchRequest = vi.fn<typeof fetch>(() =>
      Promise.resolve(response(200)),
    )

    await runGlobalSetup({
      env: {
        CI: '1',
        PLAYWRIGHT_SETUP_API_URL: 'http://127.0.0.1:8188',
        PLAYWRIGHT_TEST_URL: 'http://localhost:5173',
        DEV_SERVER_COMFYUI_URL: 'https://testcloud.comfy.org',
      },
      fetch: fetchRequest,
      backup: vi.fn(),
    })

    expect(fetchRequest).toHaveBeenCalledWith(
      'http://127.0.0.1:8188/api/devtools/fake_model.safetensors',
      expect.any(Object),
    )
  })

  it('does not mutate backups when the preflight fails', async () => {
    const backup = vi.fn()

    await expect(
      runGlobalSetup({
        env: { TEST_COMFYUI_DIR: '/tmp/comfyui' },
        fetch: vi.fn<typeof fetch>(() => Promise.resolve(response(404))),
        backup,
      }),
    ).rejects.toThrow('expected ComfyUI_devtools GET endpoint is unavailable')
    expect(backup).not.toHaveBeenCalled()
  })

  describe('WebSocket origin probe', () => {
    const env = {
      CI: '1',
      PLAYWRIGHT_SETUP_API_URL: 'http://localhost:8199',
      PLAYWRIGHT_TEST_URL: 'http://127.0.0.1:6200',
    }
    const run = (
      overrides: Partial<Parameters<typeof runGlobalSetup>[0]>,
    ): Promise<void> =>
      runGlobalSetup({
        env,
        fetch: vi.fn<typeof fetch>(() => Promise.resolve(response(200))),
        backup: vi.fn(),
        ...overrides,
      })

    it('warns with the remedy when the backend refuses the app origin', async () => {
      const probeSocket = vi.fn(() => Promise.resolve(403))
      const warn = vi.fn()

      await run({ probeSocket, warn })

      expect(probeSocket).toHaveBeenCalledWith(
        'http://127.0.0.1:6200/ws',
        'http://127.0.0.1:6200',
      )
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('--enable-cors-header'),
      )
    })

    it.for([101, 404, null])(
      'stays quiet for probe result %s',
      async (code) => {
        const warn = vi.fn()

        await run({ probeSocket: () => Promise.resolve(code), warn })

        expect(warn).not.toHaveBeenCalled()
      },
    )

    // With only PLAYWRIGHT_TEST_URL set the setup URL falls back to it, and
    // a proxy that rewrites Host can still refuse the socket.
    it('probes the app origin when the setup URL falls back to it', async () => {
      const probeSocket = vi.fn(() => Promise.resolve(403))
      const warn = vi.fn()

      await run({
        env: { CI: '1', PLAYWRIGHT_TEST_URL: 'http://localhost:5173' },
        probeSocket,
        warn,
      })

      expect(probeSocket).toHaveBeenCalledWith(
        'http://localhost:5173/ws',
        'http://localhost:5173',
      )
      expect(warn).toHaveBeenCalledOnce()
    })

    it('keeps the page path prefix in the socket URL', async () => {
      const probeSocket = vi.fn(() => Promise.resolve(101))

      await run({
        env: { ...env, PLAYWRIGHT_TEST_URL: 'http://127.0.0.1:6200/comfy/' },
        probeSocket,
      })

      expect(probeSocket).toHaveBeenCalledWith(
        'http://127.0.0.1:6200/comfy/ws',
        'http://127.0.0.1:6200',
      )
    })

    it.for([
      { name: 'malformed browser URL', url: 'not a url' },
      { name: 'rejecting probe', url: 'http://localhost:5173' },
    ])('keeps a $name from aborting setup', async ({ url }) => {
      const probeSocket = vi.fn(() => Promise.reject(new Error('probe broke')))

      await expect(
        run({ env: { ...env, PLAYWRIGHT_TEST_URL: url }, probeSocket }),
      ).resolves.toBeUndefined()
    })

    it('leaves an https app page to the real probe without aborting', async () => {
      const warn = vi.fn()

      await expect(
        runSetup({
          env: {
            CI: '1',
            PLAYWRIGHT_SETUP_API_URL: 'http://localhost:8188',
            PLAYWRIGHT_TEST_URL: 'https://localhost:5173',
          },
          fetch: vi.fn<typeof fetch>(() => Promise.resolve(response(200))),
          backup: vi.fn(),
          warn,
        }),
      ).resolves.toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
    })

    describe('against a real upgrade server', () => {
      const answers = {
        101: [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=',
        ],
        403: [
          'HTTP/1.1 403 Forbidden',
          'Content-Length: 0',
          'Connection: close',
        ],
      }

      it.for([
        { status: 101 as const, warnings: 0 },
        { status: 403 as const, warnings: 1 },
      ])(
        'sends the page Host and Origin to /ws and warns only on $status',
        async ({ status, warnings }) => {
          const seen: { url?: string; host?: string; origin?: string } = {}
          const server = createServer()
          server.on('upgrade', (request, socket) => {
            seen.url = request.url
            seen.host = request.headers.host
            seen.origin = request.headers.origin
            socket.on('error', () => {})
            socket.end(`${answers[status].join('\r\n')}\r\n\r\n`)
          })
          await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve),
          )
          const { port } = server.address() as AddressInfo
          const page = `http://127.0.0.1:${port}`
          const warn = vi.fn()
          try {
            await runSetup({
              env: {
                CI: '1',
                PLAYWRIGHT_SETUP_API_URL: 'http://localhost:8188',
                PLAYWRIGHT_TEST_URL: page,
              },
              fetch: vi.fn<typeof fetch>(() => Promise.resolve(response(200))),
              backup: vi.fn(),
              warn,
            })
          } finally {
            server.closeAllConnections()
            await new Promise((resolve) => server.close(resolve))
          }

          expect(seen).toEqual({
            url: '/ws',
            host: `127.0.0.1:${port}`,
            origin: page,
          })
          expect(warn).toHaveBeenCalledTimes(warnings)
        },
      )
    })

    it('does not probe a remote backend', async () => {
      const probeSocket = vi.fn(() => Promise.resolve(403))

      await run({
        env: {
          CI: '1',
          PLAYWRIGHT_TEST_URL: 'http://localhost:5173',
          PLAYWRIGHT_SETUP_API_URL: 'https://testcloud.comfy.org',
        },
        probeSocket,
      })

      expect(probeSocket).not.toHaveBeenCalled()
    })
  })
})
