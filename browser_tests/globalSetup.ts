import { request } from 'node:http'

import { backupPath } from '@e2e/utils/backupUtils'
import { resolveLocalSetupApiUrl } from '@e2e/utils/e2eConfig'
import { config as dotenvConfig } from 'dotenv'

dotenvConfig()

type GlobalSetupDependencies = {
  env: NodeJS.ProcessEnv
  fetch: typeof fetch
  backup: typeof backupPath
  /** Resolves the HTTP status of a WebSocket upgrade, or null if inconclusive. */
  probeSocket?: typeof probeSocketUpgrade
  warn?: (message: string) => void
}

/**
 * Asks for a `/ws` upgrade at `socketUrl` with the given Origin, the way the
 * app's page does.
 */
function probeSocketUpgrade(
  socketUrl: string,
  origin: string,
): Promise<number | null> {
  return new Promise((resolve) => {
    // Only plain-HTTP pages are probed; request() throws on any other scheme.
    if (new URL(socketUrl).protocol !== 'http:') return resolve(null)
    const upgrade = request(socketUrl, {
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        Origin: origin,
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
      },
      timeout: 5_000,
    })
    upgrade.on('upgrade', (_response, socket) => {
      socket.destroy()
      resolve(101)
    })
    upgrade.on('response', (response) => {
      response.resume()
      resolve(response.statusCode ?? null)
    })
    upgrade.on('timeout', () => {
      upgrade.destroy()
      resolve(null)
    })
    upgrade.on('error', () => resolve(null))
    upgrade.end()
  })
}

/**
 * ComfyUI refuses a socket whose Origin is not its own host with a 403. The
 * app then never receives `feature_flags`, so a test that switches accounts
 * (which replaces the socket) loses its server-flag overrides and fails far
 * from the cause, e.g. a missing Agent button.
 */
async function warnIfSocketOriginRefused(
  env: NodeJS.ProcessEnv,
  probe: typeof probeSocketUpgrade,
  warn: (message: string) => void,
): Promise<void> {
  const apiUrl = resolveLocalSetupApiUrl(env)
  const testUrl = env.PLAYWRIGHT_TEST_URL
  if (!apiUrl || !testUrl) return
  let page: URL
  try {
    page = new URL(testUrl)
  } catch {
    return
  }
  // The app opens `/ws` on its own page host (see ComfyApi), so a dev proxy in
  // front of the backend is part of the route the browser takes.
  const base = page.pathname.split('/').slice(0, -1).join('/')
  const socketUrl = `${page.origin}${base}/ws`

  let status: number | null
  try {
    status = await probe(socketUrl, page.origin)
  } catch {
    return
  }
  if (status !== 403) return

  warn(
    [
      `${socketUrl} refused a WebSocket from origin ${page.origin} (HTTP 403); backend ${apiUrl}.`,
      'The app will not receive feature_flags after its socket is replaced, so',
      'tests that switch accounts lose their server-flag overrides and fail',
      'with a missing Agent panel. Start the backend with',
      '`--enable-cors-header "*"`, or open the app from the backend directly.',
    ].join('\n'),
  )
}

async function missingDevtoolsStatus(
  endpoint: string,
  fetchRequest: typeof fetch,
): Promise<number | null> {
  try {
    const { status } = await fetchRequest(endpoint, {
      method: 'GET',
      signal: AbortSignal.timeout(5_000),
    })
    return status === 404 || status === 405 ? status : null
  } catch {
    return null
  }
}

async function assertLocalDevtoolsInstalled(
  env: NodeJS.ProcessEnv,
  fetchRequest: typeof fetch,
): Promise<void> {
  const apiUrl = resolveLocalSetupApiUrl(env)
  if (!apiUrl) return

  const endpoint = `${apiUrl}/api/devtools/fake_model.safetensors`

  const status = await missingDevtoolsStatus(endpoint, fetchRequest)
  if (status === null) return

  throw new Error(
    [
      `ComfyUI at ${apiUrl} is serving, but ${endpoint} returned ${status}.`,
      '',
      'The expected ComfyUI_devtools GET endpoint is unavailable, so every',
      'test using the ComfyPage fixture would fail with an HTTP error that names',
      'neither devtools nor the real cause. Check the backend log for',
      '"IMPORT FAILED" or a conflicting route.',
      '',
      'The devtools import may have failed because its directory is unreadable',
      'inside the container:',
      'the image runs as pwuser (uid 1001) and a checkout made under a 0007',
      'umask lacks world read/traverse permissions.',
      'scripts/start-comfyui-e2e.sh stages a world-readable copy for this',
      'reason; a hand-rolled `docker run` that bind-mounts tools/devtools',
      'directly will hit it.',
    ].join('\n'),
  )
}

export async function runGlobalSetup({
  env,
  fetch: fetchRequest,
  backup,
  probeSocket = probeSocketUpgrade,
  warn = console.warn,
}: GlobalSetupDependencies): Promise<void> {
  await assertLocalDevtoolsInstalled(env, fetchRequest)
  await warnIfSocketOriginRefused(env, probeSocket, warn)

  if (!env.CI) {
    if (env.TEST_COMFYUI_DIR) {
      backup([env.TEST_COMFYUI_DIR, 'user'])
      backup([env.TEST_COMFYUI_DIR, 'models'], {
        renameAndReplaceWithScaffolding: true,
      })
    } else {
      console.warn(
        'Set TEST_COMFYUI_DIR in .env to prevent user data (settings, workflows, etc.) from being overwritten',
      )
    }
  }
}

export default async function globalSetup() {
  await runGlobalSetup({ env: process.env, fetch, backup: backupPath })
}
