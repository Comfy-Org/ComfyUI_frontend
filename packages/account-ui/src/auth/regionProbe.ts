const CLIENT_COUNTRY_URL = 'https://cloud.comfy.org/cdn-cgi/trace'

const PROBE_TIMEOUT_MS = 2000

const CHINA_LATENCY_MS = 150

const UNKNOWN_COUNTRY = 'XX'
const TOR_EXIT_COUNTRY = 'T1'
const UNRESOLVED_COUNTRIES = new Set([UNKNOWN_COUNTRY, TOR_EXIT_COUNTRY])

const parseTraceCountry = (body: string): string | undefined => {
  const country =
    body
      .split('\n')
      .find((line) => line.startsWith('loc='))
      ?.slice('loc='.length)
      .trim()
      .toUpperCase() || undefined

  return country && UNRESOLVED_COUNTRIES.has(country) ? undefined : country
}

async function fetchWithin<T>(
  url: string,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  let expire: ReturnType<typeof setTimeout> | undefined

  const deadline = new Promise<never>((_, reject) => {
    expire = setTimeout(() => {
      controller.abort()
      reject(new Error(`Timed out after ${PROBE_TIMEOUT_MS}ms: ${url}`))
    }, PROBE_TIMEOUT_MS)
  })

  try {
    return await Promise.race([
      fetch(url, { ...init, signal: controller.signal }).then(read),
      deadline,
    ])
  } finally {
    clearTimeout(expire)
  }
}

export async function getClientCountry(): Promise<string | undefined> {
  try {
    const body = await fetchWithin(
      CLIENT_COUNTRY_URL,
      { cache: 'no-store' },
      async (response) => (response.ok ? response.text() : undefined),
    )
    return body === undefined ? undefined : parseTraceCountry(body)
  } catch {
    return undefined
  }
}

const probe = (url: string) =>
  fetchWithin(url, { mode: 'no-cors', cache: 'no-cache' }, async () => {})

async function isInChinaByProbe(): Promise<boolean> {
  const isChineseLocale = navigator.language.toLowerCase().startsWith('zh-cn')

  try {
    await probe('https://www.google.com')
    return false
  } catch {
    if (isChineseLocale) return true

    try {
      const start = performance.now()
      await probe('https://www.baidu.com')
      return performance.now() - start < CHINA_LATENCY_MS
    } catch {
      return isChineseLocale
    }
  }
}

export async function isInChina(): Promise<boolean> {
  const country = await getClientCountry()
  if (country !== undefined) return country === 'CN'

  return isInChinaByProbe()
}
