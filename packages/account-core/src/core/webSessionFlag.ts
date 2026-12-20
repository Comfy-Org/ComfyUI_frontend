const DEFAULT_TIMEOUT_MS = 5000

export interface FeaturesReadOptions {
  readonly cloudBaseUrl: string
  readonly fetchImpl: typeof fetch
  readonly timeoutMs?: number
}

export interface UnifiedWebSessionOptions extends FeaturesReadOptions {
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
