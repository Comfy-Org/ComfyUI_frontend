import { spawn } from 'node:child_process'

import {
  differentCheckoutInstructions,
  probeDevServer,
} from '../checks/devServer'
import { devServerPort, devServerUrl } from '../checks/devServerUrl'
import type { Distribution } from './distributions'

export interface ManagedDevServer {
  url: string
  ownedByUs: boolean
  reused: boolean
  stop: () => void
}

const START_TIMEOUT_MS = 60_000
const POLL_INTERVAL_MS = 500

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function devServerArgs(script: string): string[] {
  return ['run', script, '--port', String(devServerPort()), '--strictPort']
}

function unverifiableReuseInstructions(
  port: number,
  backendUrl: string | undefined,
): string[] {
  const backend = backendUrl ?? 'the selected backend'
  const unprobedAlternatePort = port === 5174 ? 5175 : 5174
  return [
    `A Vite dev server is already running on :${port}, but the recorder cannot`,
    'tell which backend it proxies to, or whether it carries a Cloudflare',
    'Access service token. Both come from the environment of whoever started',
    'it, so reusing it could record against the wrong backend or leave the app',
    'on the Access login page.',
    '',
    `Requested backend: ${backend}`,
    '',
    'Stop that server and run this command again so the recorder starts one',
    'with the right configuration, or leave it running and give the recorder an',
    'alternate port of its own, which it starts and configures itself. Nothing',
    'here probes that port, so pick one you know is unused; under --strictPort',
    'a taken port fails the start immediately rather than moving elsewhere:',
    '',
    `  COMFY_TEST_DEV_PORT=${unprobedAlternatePort} pnpm comfy-test record --backend ${backend}`,
    '',
    'Export DEV_SERVER_CF_ACCESS_CLIENT_ID and',
    'DEV_SERVER_CF_ACCESS_CLIENT_SECRET in that terminal if the backend is',
    'behind Cloudflare Access.',
  ]
}

export async function ensureDevServer(
  distribution: Distribution,
  projectRoot: string,
): Promise<ManagedDevServer> {
  const url = devServerUrl()
  const initial = await probeDevServer(url, projectRoot)
  if (initial.status === 'ready') {
    if (distribution.id === 'custom') {
      throw new Error(
        unverifiableReuseInstructions(
          devServerPort(),
          distribution.backendUrl,
        ).join('\n'),
      )
    }
    return { url, ownedByUs: false, reused: true, stop: () => {} }
  }
  if (initial.status === 'different-checkout') {
    throw new Error(
      differentCheckoutInstructions(devServerPort(), projectRoot).join('\n'),
    )
  }
  if (initial.status === 'not-vite') {
    throw new Error(
      `Something is listening on ${url}, but it is not a Vite dev server.`,
    )
  }

  const child = spawn('pnpm', devServerArgs(distribution.script), {
    cwd: projectRoot,
    stdio: 'ignore',
    detached: true,
    env: distribution.backendUrl
      ? { ...process.env, DEV_SERVER_COMFYUI_URL: distribution.backendUrl }
      : process.env,
  })
  let spawnError: Error | undefined
  child.once('error', (error) => {
    spawnError = error
  })
  child.unref()

  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    if (child.pid === undefined) return
    const processGroupLedByDetachedChildIncludingVite = -child.pid
    try {
      process.kill(processGroupLedByDetachedChildIncludingVite, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
  const onSignal = () => {
    stop()
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    await wait(POLL_INTERVAL_MS)
    if (spawnError) {
      stop()
      throw new Error(`Could not start dev server: ${spawnError.message}`)
    }
    const probe = await probeDevServer(url, projectRoot)
    if (probe.status === 'ready') {
      return { url, ownedByUs: true, reused: false, stop }
    }
    if (child.exitCode !== null) {
      stop()
      throw new Error(
        `Dev server (${distribution.script}) exited before becoming ready.`,
      )
    }
  }

  stop()
  throw new Error(
    `Dev server (${distribution.script}) did not become ready at ${url} within 60 seconds.`,
  )
}
