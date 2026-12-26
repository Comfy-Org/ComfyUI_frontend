import { setTimeout as delay } from 'node:timers/promises'

import type {
  APIResponse,
  Browser,
  BrowserType,
  BrowserContext,
  Locator,
  Page,
} from '@playwright/test'
import { chromium, expect, firefox } from '@playwright/test'

type Identity = { email: string; password: string }
type Site = ReturnType<typeof sites>[number]
type ExtensionRequestState = {
  failures: Map<string, string>
  successes: Set<string>
}

const { PR_NUMBER = '', HEAD_SHA = '', REPETITIONS = '1' } = process.env
if (
  !/^[1-9]\d*$/.test(PR_NUMBER) ||
  !/^[a-f0-9]{40}$/.test(HEAD_SHA) ||
  !['1', '5'].includes(REPETITIONS)
)
  throw new Error('Missing PR number, revision or invalid repetitions')

function log(...fields: (string | number)[]) {
  process.stdout.write(fields.join(' ') + '\n')
}

function account(): Identity {
  const email = process.env.SMOKE_UNIFIED_AUTH_TEST_EMAIL
  const password = process.env.SMOKE_UNIFIED_AUTH_TEST_PASSWORD
  delete process.env.SMOKE_UNIFIED_AUTH_TEST_EMAIL
  delete process.env.SMOKE_UNIFIED_AUTH_TEST_PASSWORD
  if (!email || !password)
    throw new Error(
      'Configure the site email variable and password secret in repository Actions settings',
    )
  return { email, password }
}

async function current(context: BrowserContext, site: Site) {
  const response = await context.request.get(site.origin + site.path, {
    maxRedirects: 0,
    timeout: 15000,
  })
  if (!response.ok())
    throw new Error(site.origin + ' returned HTTP ' + response.status())
  if (!(await matches(response)))
    throw new Error(site.origin + ' does not serve ' + HEAD_SHA)
}

const previewWait = Number(process.env.PREVIEW_WAIT_MS ?? 300000)
async function ready(context: BrowserContext, site: Site) {
  const end = Date.now() + previewWait
  for (;;) {
    try {
      await current(context, site)
      return
    } catch (error) {
      if (Date.now() >= end) throw error
      await delay(15000)
    }
  }
}

async function session(page: Page, api: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    })
    const data: unknown = await response.json()
    if (!data || typeof data !== 'object')
      throw new Error('Invalid session response')
    const user = 'user' in data ? data.user : undefined
    const email =
      user &&
      typeof user === 'object' &&
      'email' in user &&
      typeof user.email === 'string'
        ? user.email
        : undefined
    const code =
      'code' in data && typeof data.code === 'string' ? data.code : undefined
    return { status: response.status, email, code }
  }, api)
}

export async function run(browser: Browser, site: Site, identity: Identity) {
  const first = await browser.newContext()
  const restored = await browser.newContext()
  try {
    for (const context of [first, restored]) {
      context.setDefaultTimeout(45000)

      await current(context, site)
    }
    const page = await first.newPage()
    const url = site.origin + site.path
    const api = site.cloud + '/api/auth/session'
    await openLogin(page, site, api, url)
    await signIn(page, api, identity)
    let other: Page | undefined
    let journeyError: unknown
    try {
      const restoredSession = await restore(first, restored, api, url, identity)
      other = restoredSession.other
      await verifyExtensions(other, restoredSession.requests, identity.email)
    } catch (error) {
      journeyError = error
    }
    try {
      if (other) await signOut(other, page, api)
      else await signOutPrimary(page, api)
    } catch (cleanupError) {
      if (journeyError)
        throw new AggregateError(
          [journeyError, cleanupError],
          'Preview validation and session cleanup both failed',
          { cause: cleanupError },
        )
      throw cleanupError
    }
    if (journeyError) throw journeyError
    await current(first, site)
  } finally {
    await Promise.all([first.close(), restored.close()])
  }
}

async function openLogin(page: Page, site: Site, api: string, url: string) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  log('Guest', new URL(page.url()).pathname)
  await guest(page)
  const before = await session(page, api)
  if (before.status !== 401 || before.code !== 'no_session')
    throw new Error('Expected an empty session on the PR preview')
  await form(page)
  if (new URL(page.url()).origin !== site.origin)
    throw new Error('Login left the verified preview')
}
async function signIn(page: Page, api: string, identity: Identity) {
  const observed = new Set<string>()
  page.on('response', (r) => {
    if (r.url() === api && r.ok()) observed.add(r.request().method())
  })
  log('Signing in')
  if (process.env.GITHUB_ACTIONS) releaseAfter = Date.now() + 125000
  await submit(page, identity)
  await expect
    .poll(() => observed.has('POST'), {
      timeout: 45000,
      message: 'Shared session creation',
    })
    .toBe(true)
  const signed = await session(page, api)
  if (signed.status !== 200 || signed.email !== identity.email)
    throw new Error('Shared session identity mismatch')
}
async function restore(
  first: BrowserContext,
  restored: BrowserContext,
  api: string,
  url: string,
  identity: Identity,
) {
  const cookies = (await first.cookies(api)).filter(
    (c) => c.httpOnly && c.secure && c.name === '__Host-comfy_session',
  )
  if (cookies.length !== 1)
    throw new Error('Missing secure Cloud session cookie')
  await restored.addCookies(cookies)
  await restored.addInitScript(() => {
    const target = window as Window & {
      __extensionResourceTimings?: Array<{
        name: string
        transferSize: number
      }>
    }
    target.__extensionResourceTimings = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.entryType !== 'resource') continue
        const resource = entry as PerformanceResourceTiming
        target.__extensionResourceTimings?.push({
          name: resource.name,
          transferSize: resource.transferSize,
        })
      }
    }).observe({ type: 'resource', buffered: true })
  })
  const other = await restored.newPage()
  const requests: ExtensionRequestState = {
    failures: new Map(),
    successes: new Set(),
  }
  const origin = new URL(url).origin
  other.on('response', (response) => {
    const pathname = extensionPathname(response.url(), origin)
    if (!pathname) return
    if (!response.ok()) {
      requests.failures.set(pathname, `${response.status()} ${response.url()}`)
    }
  })
  other.on('requestfinished', async (request) => {
    const pathname = extensionPathname(request.url(), origin)
    if (!pathname) return
    try {
      const response = await request.response()
      if (response?.ok()) {
        requests.successes.add(pathname)
        requests.failures.delete(pathname)
      }
    } catch (error) {
      requests.failures.set(
        pathname,
        `${error instanceof Error ? error.message : 'response failed'} ${request.url()}`,
      )
    }
  })
  other.on('requestfailed', (request) => {
    const pathname = extensionPathname(request.url(), origin)
    if (pathname && !requests.successes.has(pathname))
      requests.failures.set(
        pathname,
        `${request.failure()?.errorText ?? 'request failed'} ${request.url()}`,
      )
  })
  await other.goto(url, { waitUntil: 'domcontentloaded' })
  log('Restoring session')
  await signedIn(other, identity.email)
  return { other, requests }
}

async function verifyExtensions(
  other: Page,
  requests: ExtensionRequestState,
  email: string,
) {
  const expected = await expectedExtensionPaths(other)
  const cold = await extensionSnapshot(other, expected, requests)
  requests.failures.clear()
  requests.successes.clear()
  await other.reload({ waitUntil: 'domcontentloaded' })
  await signedIn(other, email)
  const warm = await extensionSnapshot(other, expected, requests)
  log(
    'Extensions',
    'manifest-scoped entries',
    cold.manifestEntries,
    'cold resources/bytes',
    cold.resourceEntries,
    cold.transferBytes,
    'warm resources/bytes',
    warm.resourceEntries,
    warm.transferBytes,
  )
}

function extensionPathname(value: string, origin: string) {
  try {
    const url = new URL(value)
    return url.origin === origin && url.pathname.startsWith('/extensions/')
      ? url.pathname
      : undefined
  } catch {
    return undefined
  }
}

async function expectedExtensionPaths(page: Page) {
  const manifest = await page.evaluate(async () => {
    const response = await fetch('/api/extensions', {
      credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok)
      throw new Error(`Extension manifest returned HTTP ${response.status}`)
    const value: unknown = await response.json()
    return Array.isArray(value)
      ? value.filter(
          (entry): entry is string =>
            typeof entry === 'string' && entry.startsWith('/extensions/'),
        )
      : []
  })
  const disabled = await page.evaluate(() => {
    const app = (
      window as Window & {
        app?: {
          extensionManager?: {
            setting?: { get?: (key: string) => unknown }
          }
        }
      }
    ).app
    const value = app?.extensionManager?.setting?.get?.(
      'Comfy.Extension.DisabledPacks',
    )
    return Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string')
      : []
  })
  const disabledPacks = new Set(
    disabled.map(extensionPackIdentity).filter((value) => value !== undefined),
  )
  const expected = manifest.filter((pathname) => {
    const identity = extensionPackIdentity(pathname)
    if (!identity || identity === 'core') return false
    if (
      identity === 'cloud' &&
      (pathname.endsWith('/rum.js') || pathname.endsWith('/sentry.js'))
    )
      return false
    return !disabledPacks.has(identity)
  })
  if (!expected.length)
    throw new Error('Extension manifest contained no enabled custom extensions')
  return new Set(expected)
}

function extensionPackIdentity(pathname: string) {
  return pathname
    .match(/^\/extensions\/([^/]+)\//)?.[1]
    ?.replace(/@(?:v1-[a-f0-9]{32}|[^/]+@[^/]+)$/, '')
}

async function extensionSnapshot(
  page: Page,
  expected: Set<string>,
  requests: ExtensionRequestState,
) {
  try {
    await expect
      .poll(
        () => [...expected].filter((path) => !requests.successes.has(path)),
        {
          timeout: 90000,
          message: 'Every enabled custom extension loaded successfully',
        },
      )
      .toEqual([])
  } catch (error) {
    const failure = [...requests.failures.entries()].find(([path]) =>
      expected.has(path),
    )?.[1]
    if (failure)
      throw new Error(`Extension request failed: ${failure}`, { cause: error })
    throw error
  }
  const failure = [...requests.failures.entries()].find(([path]) =>
    expected.has(path),
  )?.[1]
  if (failure) throw new Error(`Extension request failed: ${failure}`)

  const resources = await page.evaluate(
    (paths) => {
      const expectedPaths = new Set(paths)
      const timings = (
        window as Window & {
          __extensionResourceTimings?: Array<{
            name: string
            transferSize: number
          }>
        }
      ).__extensionResourceTimings
      return (timings ?? []).filter((entry) => {
        try {
          const url = new URL(entry.name)
          return (
            url.origin === location.origin && expectedPaths.has(url.pathname)
          )
        } catch {
          return false
        }
      })
    },
    [...expected],
  )
  const snapshot = {
    manifestEntries: expected.size,
    resourceEntries: resources.length,
    transferBytes: resources.reduce(
      (total, resource) => total + resource.transferSize,
      0,
    ),
  }
  if (!snapshot.resourceEntries)
    throw new Error('No custom extension resource was loaded by the editor')
  return snapshot
}
async function signOut(other: Page, page: Page, api: string) {
  const ended = new Set<string>()
  other.on('response', (r) => {
    if (r.url() === api && r.ok()) ended.add(r.request().method())
  })
  log('Signing out')
  await logout(other)
  await expect
    .poll(() => ended.has('DELETE'), {
      timeout: 30000,
      message: 'Shared logout',
    })
    .toBe(true)
  await guest(other)
  const after = await session(page, api)
  if (after.status !== 401 || after.code !== 'session_revoked')
    throw new Error('Expected the original session to be revoked after logout')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await guest(page)
}
async function signOutPrimary(page: Page, api: string) {
  log('Signing out after restore failure')
  await logout(page)
  await guest(page)
  const after = await session(page, api)
  if (after.status !== 401)
    throw new Error('Expected the primary session to be cleared after logout')
}
async function password(field: Locator, identity: Identity) {
  try {
    await field.fill(identity.password)
  } catch {
    throw new Error('Unable to fill the preview login form')
  }
}

let releaseAfter = 0
if (import.meta.main) await main()

async function main() {
  const identity = account()
  try {
    for (const [index, [name, browserType]] of browserTypes().entries()) {
      if (index > 0 && releaseAfter > Date.now())
        await delay(releaseAfter - Date.now())
      log('Browser', name)
      const browser = await launchBrowser(browserType)
      try {
        const probe = await browser.newContext()
        try {
          for (const site of sites()) {
            await ready(probe, site)
          }
        } finally {
          await probe.close()
        }
        await checkSites(browser, identity)
      } finally {
        await browser.close()
      }
      if (process.exitCode) return
    }
  } finally {
    if (releaseAfter > Date.now()) await delay(releaseAfter - Date.now())
  }
}

function browserTypes(): Array<[string, BrowserType]> {
  const requested = (process.env.BROWSERS?.trim() || 'chromium')
    .split(',')
    .map((name) => name.trim())
  const known = { chromium, firefox } as const
  return requested.map((name) => {
    if (!Object.hasOwn(known, name))
      throw new Error(`Unsupported browser: ${name}`)
    return [name, known[name as keyof typeof known]]
  })
}

function launchBrowser(browserType: BrowserType) {
  return browserType.launch({
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      TMPDIR: process.env.TMPDIR || '/tmp',
    },
  })
}

async function checkSites(browser: Browser, identity: Identity) {
  for (let pass = 1; pass <= Number(REPETITIONS); pass++) {
    for (const site of sites()) {
      log('Checking', site.origin, HEAD_SHA, 'run', pass)
      try {
        await run(browser, site, identity)
      } catch (error) {
        reportFailure(error, identity)
        process.exitCode = 1
        return
      }
      log('Passed', site.origin, 'run', pass)
    }
  }
}

function reportFailure(error: unknown, identity: Identity) {
  const diagnostic = (
    error instanceof Error ? error.message : 'Preview check failed'
  ).split('\n')[0]
  console.error(
    diagnostic
      .replaceAll(identity.email, '[account]')
      .replaceAll(identity.password, '[redacted]'),
  )
}

function sites() {
  const origin = 'https://fe-pr-' + PR_NUMBER + '.testenvs.comfy.org'
  return [{ origin, path: '/', cloud: origin }]
}
async function matches(response: APIResponse) {
  const version = response.headers()['x-frontend-version']
  const key = ['frontend-preview', HEAD_SHA, PR_NUMBER, '', ''].join('\n')
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key),
  )
  return (
    version === HEAD_SHA ||
    version === Buffer.from(hash).toString('hex').slice(0, 40)
  )
}
async function guest(page: Page) {
  await expect(
    page.getByTestId('cloud-login-title').or(
      page.getByRole('heading', {
        name: 'Log in to your account',
        exact: true,
      }),
    ),
  ).toBeVisible({
    timeout: 60000,
  })
}
async function form(page: Page) {
  await page
    .getByTestId('cloud-login-email')
    .or(page.getByRole('button', { name: 'Use email instead', exact: true }))
    .click()
}
async function submit(page: Page, identity: Identity) {
  const login = page
    .locator('form')
    .filter({ has: page.locator('input[autocomplete="current-password"]') })
  await login.locator('input[autocomplete="email"]').fill(identity.email)
  await password(
    login.locator('input[autocomplete="current-password"]'),
    identity,
  )
  await login.locator('button[type="submit"]').click()
  await expect(
    page.getByTestId('current-user-button').filter({ visible: true }),
  ).toBeVisible({ timeout: 60000 })
}
async function signedIn(page: Page, email: string) {
  const button = page
    .getByTestId('current-user-button')
    .filter({ visible: true })
  await button.waitFor({ timeout: 60000 })
  for (const name of [
    'Start with a blank canvas',
    'Skip for now',
    'Close dialog',
  ]) {
    const action = page
      .getByRole('button', { name, exact: true })
      .filter({ visible: true })
      .first()
    await page.addLocatorHandler(
      action,
      async () => {
        log('Dismiss', name)
        await action.click()
      },
      { times: 1 },
    )
  }
  await page.waitForFunction(() => {
    const app = (window as Window & { app?: { extensionManager?: unknown } })
      .app
    return Boolean(app?.extensionManager)
  })
  const overlay = page.getByTestId('app-loading-overlay')
  await overlay.waitFor({ state: 'attached' })
  await overlay.waitFor({ state: 'hidden' })
  await button.click({ trial: true })
  await page.waitForLoadState('networkidle', { timeout: 45000 })
  await button.click({ trial: true })
  await button.click()
  await expect(
    page.getByTestId('current-user-popover').getByText(email, { exact: true }),
  ).toBeVisible({ timeout: 20000 })
}
async function logout(page: Page) {
  const logoutItem = page.getByTestId('logout-menu-item')
  if (!(await logoutItem.isVisible())) {
    await page
      .getByTestId('current-user-button')
      .filter({ visible: true })
      .click()
  }
  await logoutItem.click()
}
