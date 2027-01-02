import type * as childProcess from 'node:child_process'

import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))

const spawnedChild = {
  pid: undefined as number | undefined,
  exitCode: null as number | null,
  once: vi.fn(),
  unref: vi.fn(),
  kill: vi.fn(),
}

vi.mock(import('node:child_process'), () => {
  const mocked = { spawn } as unknown as typeof childProcess
  return { default: mocked, spawn: mocked.spawn }
})
vi.mock(import('../checks/devServer'), { spy: true })

import { probeDevServer } from '../checks/devServer'
import { customDistribution, resolveDistribution } from './distributions'
import { ensureDevServer } from './manager'

function thrownError(caught: unknown): Error {
  if (!(caught instanceof Error)) {
    throw new Error(`Expected a thrown Error, got ${String(caught)}`)
  }
  return caught
}

describe('ensureDevServer reuse of an already running dev server', () => {
  beforeEach(() => {
    vi.mocked(probeDevServer).mockResolvedValue({ status: 'ready' })
  })

  it('refuses to reuse a server it cannot prove is configured for --backend', async () => {
    const distribution = customDistribution('https://nightly.example.com/')

    await expect(ensureDevServer(distribution, '/checkout')).rejects.toThrow(
      /cannot\n?\s*tell which backend it proxies to/,
    )
  })

  it('names the requested backend and the Access variables in the refusal', async () => {
    const distribution = customDistribution('https://nightly.example.com/')

    const thrown = await ensureDevServer(distribution, '/checkout').then(
      () => undefined,
      (caught: unknown) => caught,
    )

    const { message } = thrownError(thrown)
    expect(message).toContain('https://nightly.example.com/')
    expect(message).toContain('DEV_SERVER_CF_ACCESS_CLIENT_ID')
    expect(message).toContain('COMFY_TEST_DEV_PORT=5174')
  })

  it('offers a port other than the one already serving', async () => {
    vi.stubEnv('COMFY_TEST_DEV_PORT', '5174')
    const distribution = customDistribution('https://nightly.example.com/')

    const thrown = await ensureDevServer(distribution, '/checkout').then(
      () => undefined,
      (caught: unknown) => caught,
    )

    const { message } = thrownError(thrown)
    expect(message).toContain('already running on :5174')
    expect(message).toContain('COMFY_TEST_DEV_PORT=5175')
    expect(message).not.toContain('COMFY_TEST_DEV_PORT=5174 pnpm comfy-test')
  })

  it('offers the alternate port without claiming it is free', async () => {
    const distribution = customDistribution('https://nightly.example.com/')

    const thrown = await ensureDevServer(distribution, '/checkout').then(
      () => undefined,
      (caught: unknown) => caught,
    )

    const { message } = thrownError(thrown)
    expect(message).not.toMatch(/free port/)
    expect(message).toContain('alternate port')
    expect(message).toContain('pick one you know is unused')
  })

  it('still reuses a running server for a named distribution', async () => {
    const distribution = resolveDistribution('cloud')
    assert.exists(distribution, 'cloud distribution is missing')

    await expect(
      ensureDevServer(distribution, '/checkout'),
    ).resolves.toMatchObject({ reused: true, ownedByUs: false })
  })
})

describe('the dev server the recorder starts for itself', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    spawn.mockReturnValue(spawnedChild)
    spawnedChild.exitCode = null
    vi.mocked(probeDevServer)
      .mockResolvedValueOnce({ status: 'not-running' })
      .mockResolvedValue({ status: 'ready' })
  })

  async function startDevServer(...args: Parameters<typeof ensureDevServer>) {
    const pending = ensureDevServer(...args)
    await vi.advanceTimersByTimeAsync(1_000)
    const server = await pending
    onTestFinished(() => server.stop())
    return server
  }

  it('spawns the distribution script on the probed port, in the checkout', async () => {
    vi.stubEnv('COMFY_TEST_DEV_PORT', '5174')
    vi.stubEnv('DEV_SERVER_CF_ACCESS_CLIENT_ID', 'client-id.access')
    const distribution = customDistribution('https://nightly.example.com/')

    const server = await startDevServer(distribution, '/checkout')

    expect(server).toMatchObject({ ownedByUs: true, reused: false })
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn).toHaveBeenCalledWith(
      'pnpm',
      ['run', 'dev', '--port', '5174', '--strictPort'],
      expect.objectContaining({ cwd: '/checkout', detached: true }),
    )
  })

  it('starts it against the requested backend, carrying the Access token', async () => {
    vi.stubEnv('DEV_SERVER_CF_ACCESS_CLIENT_ID', 'client-id.access')
    vi.stubEnv('DEV_SERVER_CF_ACCESS_CLIENT_SECRET', 'client-secret')
    const distribution = customDistribution('https://nightly.example.com/')

    await startDevServer(distribution, '/checkout')

    expect(spawn).toHaveBeenCalledWith(
      'pnpm',
      expect.anything(),
      expect.objectContaining({
        env: expect.objectContaining({
          DEV_SERVER_COMFYUI_URL: 'https://nightly.example.com/',
          DEV_SERVER_CF_ACCESS_CLIENT_ID: 'client-id.access',
          DEV_SERVER_CF_ACCESS_CLIENT_SECRET: 'client-secret',
        }),
      }),
    )
  })

  it('pins the default port and the named script for a named distribution', async () => {
    const distribution = resolveDistribution('cloud')
    assert.exists(distribution, 'cloud distribution is missing')

    await startDevServer(distribution, '/checkout')

    expect(spawn).toHaveBeenCalledWith(
      'pnpm',
      ['run', 'dev:cloud', '--port', '5173', '--strictPort'],
      expect.anything(),
    )
  })
})
