const GITHUB_LOGIN = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/
// Frontend Team – Oncall Schedule in Datadog US5.
const FRONTEND_SCHEDULE_ID = 'f3258942-c040-4c33-8228-63a03e9092d6'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function isGitHubLogin(value: unknown): value is string {
  return typeof value === 'string' && GITHUB_LOGIN.test(value)
}

function normalizeEmail(value: unknown) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function parseDirectory(raw: string | undefined) {
  if (!raw) throw new Error('RELEASE_SHERIFF_DIRECTORY is missing.')
  let entries: unknown
  try {
    entries = JSON.parse(raw)
  } catch {
    throw new Error('RELEASE_SHERIFF_DIRECTORY is invalid JSON.')
  }
  if (!Array.isArray(entries)) {
    throw new Error('RELEASE_SHERIFF_DIRECTORY must be a list of users.')
  }

  const directory = new Map<string, string>()
  for (const entry of entries) {
    const { datadog_email, github_login } = isRecord(entry) ? entry : {}
    const email = normalizeEmail(datadog_email)
    if (!email || !isGitHubLogin(github_login)) {
      throw new Error('RELEASE_SHERIFF_DIRECTORY has an invalid user mapping.')
    }
    const existing = directory.get(email)
    if (existing && existing.toLowerCase() !== github_login.toLowerCase()) {
      throw new Error(
        'RELEASE_SHERIFF_DIRECTORY has conflicting user mappings.'
      )
    }
    directory.set(email, github_login)
  }
  return directory
}

function relationship(resource: Record<string, unknown>, name: string) {
  const relationships = resource.relationships
  const relation = isRecord(relationships) ? relationships[name] : undefined
  return isRecord(relation) ? relation.data : undefined
}

function responderEmails(payload: unknown, position: 'current' | 'next') {
  if (!isRecord(payload) || !Array.isArray(payload.included)) return []
  const resources = payload.included.filter(isRecord)
  const group = resources.find(
    (resource) =>
      resource.type === 'schedule_oncall_responder' &&
      isRecord(resource.attributes) &&
      resource.attributes.position === position
  )
  const refs = group && relationship(group, 'shifts')
  if (!Array.isArray(refs)) return []

  return refs.map((ref) => {
    if (!isRecord(ref) || typeof ref.id !== 'string') return ''
    const shift = resources.find((r) => r.type === 'shifts' && r.id === ref.id)
    const userRef = shift && relationship(shift, 'user')
    if (!isRecord(userRef) || typeof userRef.id !== 'string') return ''
    const user = resources.find(
      (r) => r.type === 'users' && r.id === userRef.id
    )
    return isRecord(user?.attributes)
      ? normalizeEmail(user.attributes.email)
      : ''
  })
}

export async function resolveReleaseSheriff(env: NodeJS.ProcessEnv) {
  const {
    DATADOG_API_KEY: apiKey,
    DATADOG_APP_KEY: appKey,
    RELEASE_SHERIFF_DIRECTORY: rawDirectory
  } = env
  if (!apiKey || !appKey) {
    throw new Error('DATADOG_API_KEY or DATADOG_APP_KEY is missing.')
  }
  const directory = parseDirectory(rawDirectory)
  const url = new URL(
    `https://api.us5.datadoghq.com/api/v2/on-call/schedules/${FRONTEND_SCHEDULE_ID}/responders`
  )
  url.searchParams.set('include', 'responders.shifts.user')
  url.searchParams.set('filter[position]', 'current,next')

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'DD-API-KEY': apiKey,
      'DD-APPLICATION-KEY': appKey
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000)
  }).catch(() => {
    throw new Error(
      'Could not reach Datadog to read the Release Sheriff schedule.'
    )
  })
  if (!response.ok) {
    throw new Error(
      `Datadog Release Sheriff lookup returned HTTP ${response.status}.`
    )
  }
  const payload: unknown = await response.json().catch(() => {
    throw new Error('Datadog returned invalid Release Sheriff JSON.')
  })

  const current = [...new Set(responderEmails(payload, 'current'))]
  if (current.length !== 1 || !current[0]) {
    throw new Error(
      'The Datadog Release Sheriff schedule must have one current responder.'
    )
  }
  const sheriff = directory.get(current[0])
  if (!sheriff) {
    throw new Error(
      'The current Datadog release sheriff has no GitHub login in RELEASE_SHERIFF_DIRECTORY.'
    )
  }
  const next = [...new Set(responderEmails(payload, 'next'))]
  return {
    sheriff,
    nextSheriff: next.length === 1 ? directory.get(next[0]) : undefined
  }
}
