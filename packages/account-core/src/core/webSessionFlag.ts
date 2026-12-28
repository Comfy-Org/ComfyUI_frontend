/**
 * `unified_web_session` for a site with no sign-in of its own to ask with.
 * The anonymous `/api/features` document's global `web_session_probe` only
 * decides whether to ask; the answer is the credentialed read's
 * `unified_web_session` (cloud#10689). Every failure is `false`.
 */

const DEFAULT_TIMEOUT_MS = 5000

export interface FeaturesReadOptions {
  /** Cloud origin, e.g. `https://cloud.comfy.org`. */
  readonly cloudBaseUrl: string
  readonly fetchImpl: typeof fetch
  readonly timeoutMs?: number
}

export interface UnifiedWebSessionOptions extends FeaturesReadOptions {
  /** Settles the anonymous document's `web_session_probe`. */
  readonly probe: () => Promise<boolean>
}

function readsLiteralTrue(body: unknown, key: string): boolean {
  return (
    typeof body === 'object' && body !== null && Reflect.get(body, key) === true
  )
}

async function readFeatures(
  {
    cloudBaseUrl,
    fetchImpl,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }: FeaturesReadOptions,
  init: RequestInit,
): Promise<unknown> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(`${cloudBaseUrl}/api/features`, {
      ...init,
      signal: controller.signal,
    })
    return response.ok ? await response.json() : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * A global flag from the anonymous document, true only when it is literally
 * `true`. A plain GET with no cookie and no custom header, so no CORS
 * preflight.
 */
export async function readAnonymousFeatureFlag(
  options: FeaturesReadOptions,
  key: string,
): Promise<boolean> {
  return readsLiteralTrue(
    await readFeatures(options, { credentials: 'omit' }),
    key,
  )
}

export function readWebSessionProbe(
  options: FeaturesReadOptions,
): Promise<boolean> {
  return readAnonymousFeatureFlag(options, 'web_session_probe')
}

async function probeIsOn(probe: () => Promise<boolean>): Promise<boolean> {
  try {
    return await probe()
  } catch {
    return false
  }
}

async function loadClientHeader(): Promise<string | undefined> {
  try {
    const { COMFY_CLIENT } = await import('./requestAuth')
    return COMFY_CLIENT
  } catch {
    return undefined
  }
}

export async function resolveUnifiedWebSession({
  probe,
  ...options
}: UnifiedWebSessionOptions): Promise<boolean> {
  if (!(await probeIsOn(probe))) return false
  const client = await loadClientHeader()
  if (client === undefined) return false
  const body = await readFeatures(options, {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'X-Comfy-Client': client },
  })
  return readsLiteralTrue(body, 'unified_web_session')
}
