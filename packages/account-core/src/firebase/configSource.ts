export interface RuntimeFirebaseOptions {
  readonly apiKey: string
  readonly authDomain: string
  readonly projectId: string
  readonly appId: string
  readonly databaseURL?: string
  readonly storageBucket?: string
  readonly messagingSenderId?: string
  readonly measurementId?: string
}

export interface CloudFeatures {
  readonly firebaseConfig?: RuntimeFirebaseOptions
  readonly stripePublishableKey?: string
  readonly webSessionProbe?: true
  readonly ssoEnabled?: true
  readonly posthogProjectToken?: string
  readonly posthogApiHost?: string
  readonly telemetryDisabledEvents?: readonly string[]
}

export interface FetchFirebaseConfigOptions {
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 5000

function readString(
  source: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = source[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function parseFirebaseConfig(
  value: unknown,
): RuntimeFirebaseOptions | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  const apiKey = readString(source, 'apiKey')
  const authDomain = readString(source, 'authDomain')
  const projectId = readString(source, 'projectId')
  const appId = readString(source, 'appId')
  if (!apiKey || !authDomain || !projectId || !appId) return undefined
  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    databaseURL: readString(source, 'databaseURL'),
    storageBucket: readString(source, 'storageBucket'),
    messagingSenderId: readString(source, 'messagingSenderId'),
    measurementId: readString(source, 'measurementId'),
  }
}

function parseStripePublishableKey(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function parseStringList(value: unknown): readonly string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined
}

async function fetchFeaturesDocument(
  cloudBaseUrl: string,
  options: FetchFirebaseConfigOptions,
): Promise<Record<string, unknown> | undefined> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(`${cloudBaseUrl}/api/features`, {
      signal: controller.signal,
    })
    if (!response.ok) return undefined
    const body: unknown = await response.json()
    return typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timeout)
  }
}

export async function fetchCloudFeatures(
  cloudBaseUrl: string,
  options: FetchFirebaseConfigOptions = {},
): Promise<CloudFeatures> {
  const body = await fetchFeaturesDocument(cloudBaseUrl, options)
  if (!body) return {}
  return {
    firebaseConfig: parseFirebaseConfig(body.firebase_config),
    stripePublishableKey: parseStripePublishableKey(
      body.stripe_publishable_key,
    ),
    posthogProjectToken: readString(body, 'posthog_project_token'),
    posthogApiHost: readString(body, 'posthog_api_host'),
    telemetryDisabledEvents: parseStringList(body.telemetry_disabled_events),
    ...(body.web_session_probe === true ? { webSessionProbe: true } : {}),
    ...(body.sso_enabled === true ? { ssoEnabled: true } : {}),
  }
}

export async function fetchFirebaseConfig(
  cloudBaseUrl: string,
  options: FetchFirebaseConfigOptions = {},
): Promise<RuntimeFirebaseOptions | undefined> {
  const features = await fetchCloudFeatures(cloudBaseUrl, options)
  return features.firebaseConfig
}

export async function fetchStripePublishableKey(
  cloudBaseUrl: string,
  options: FetchFirebaseConfigOptions = {},
): Promise<string | undefined> {
  const features = await fetchCloudFeatures(cloudBaseUrl, options)
  return features.stripePublishableKey
}
