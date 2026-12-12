import { chromium, expect } from '@playwright/test'
import { setTimeout as delay } from 'node:timers/promises'

const { PR_NUMBER, HEAD_SHA, AUTH_SLOT, REPETITIONS = '1' } = process.env
if (
  !/^[1-9]\d*$/.test(PR_NUMBER) ||
  !/^[a-f0-9]{40}$/.test(HEAD_SHA) ||
  !['1', '5'].includes(REPETITIONS)
)
  throw new Error('Missing PR number, revision or invalid repetitions')

function log(...fields) {
  process.stdout.write(fields.join(' ') + '\n')
}

function readAccounts() {
  let accounts
  try {
    accounts = JSON.parse(process.env.PREVIEW_AUTH_ACCOUNTS)
  } catch {
    throw new Error('Configure PREVIEW_AUTH_ACCOUNTS in preview-auth')
  }
  if (!Array.isArray(accounts)) throw new Error('Invalid preview identities')
  return accounts
}

function account() {
  const accounts = readAccounts()
  const selected = accounts[Number(AUTH_SLOT)] ?? {}
  if (!selected.email || !selected.password)
    throw new Error('Missing preview account for this slot')
  if (
    process.env.GITHUB_ACTIONS &&
    new Set(accounts.slice(0, 4).map((entry) => entry.email.toLowerCase()))
      .size !== 4
  )
    throw new Error('Four distinct preview identities are required')
  return selected
}

async function current(context, site) {
  const response = await context.request.get(site.origin + site.path, {
    maxRedirects: 0,
    timeout: 15000
  })
  if (!response.ok())
    throw new Error(site.origin + ' returned HTTP ' + response.status())
  if (!(await matches(response)))
    throw new Error(site.origin + ' does not serve ' + HEAD_SHA)
}

const previewWait = Number(process.env.PREVIEW_WAIT_MS ?? 300000)
async function ready(context, site) {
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

async function session(page, api) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store'
    })
    const data = await response.json()
    return { status: response.status, email: data.user?.email, code: data.code }
  }, api)
}

async function run(browser, site, identity) {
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
    const other = await restore(first, restored, api, site, url, identity)
    await signOut(other, page, api, site)
    await current(first, site)
  } finally {
    await Promise.all([first.close(), restored.close()])
  }
}

async function openLogin(page, site, api, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  log('Guest', new URL(page.url()).pathname)
  await guest(page, site)
  const before = await session(page, api)
  if (before.status !== 401 || before.code !== 'no_session')
    throw new Error('Expected an empty session on the PR preview')
  await form(page, site)
  if (new URL(page.url()).origin !== site.origin)
    throw new Error('Login left the verified preview')
}
async function signIn(page, api, identity) {
  const observed = new Set()
  page.on('response', (r) => {
    if (r.url() === api && r.ok()) observed.add(r.request().method())
  })
  log('Signing in')
  if (process.env.GITHUB_ACTIONS)
    releaseAfter = Date.now() + 125000 * sites().length
  await submit(page, identity)
  await expect
    .poll(() => observed.has('POST'), {
      timeout: 45000,
      message: 'Shared session creation'
    })
    .toBe(true)
  const signed = await session(page, api)
  if (signed.status !== 200 || signed.email !== identity.email)
    throw new Error('Shared session identity mismatch')
}
async function restore(first, restored, api, site, url, identity) {
  const cookies = (await first.cookies(api)).filter(
    (c) => c.httpOnly && c.secure && c.name === '__Host-comfy_session'
  )
  if (cookies.length !== 1)
    throw new Error('Missing secure Cloud session cookie')
  await restored.addCookies(cookies)
  const other = await restored.newPage()
  await other.goto(url, { waitUntil: 'domcontentloaded' })
  log('Restoring session')
  await signedIn(other, site, identity.email)
  return other
}
async function signOut(other, page, api, site) {
  const ended = new Set()
  other.on('response', (r) => {
    if (r.url() === api && r.ok()) ended.add(r.request().method())
  })
  log('Signing out')
  await logout(other, site)
  await expect
    .poll(() => ended.has('DELETE'), {
      timeout: 30000,
      message: 'Shared logout'
    })
    .toBe(true)
  await guest(other, site)
  const after = await session(page, api)
  if (
    after.status !== 401 ||
    !['no_session', 'session_revoked'].includes(after.code)
  )
    throw new Error('Original session is still valid after logout')
}
async function password(field, identity) {
  try {
    await field.fill(identity.password)
  } catch {
    throw new Error('Unable to fill the preview login form')
  }
}

let releaseAfter = 0
const identity = account()
delete process.env.PREVIEW_AUTH_ACCOUNTS
const browser = await chromium.launch({
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR || '/tmp'
  }
})
try {
  const probe = await browser.newContext()
  for (const site of sites()) {
    await ready(probe, site)
  }
  await probe.close()
  checks: for (let pass = 1; pass <= Number(REPETITIONS); pass++) {
    for (const site of sites()) {
      log('Checking', site.origin, HEAD_SHA, 'run', pass)
      try {
        await run(browser, site, identity)
      } catch (error) {
        const diagnostic = String(error.message).split('\n')[0]
        console.error(
          diagnostic
            .replaceAll(identity.email, '[account]')
            .replaceAll(identity.password, '[redacted]')
        )
        process.exitCode = 1
        break checks
      }
      log('Passed', site.origin, 'run', pass)
    }
  }
} finally {
  await browser.close()
  if (releaseAfter > Date.now()) await delay(releaseAfter - Date.now())
}
function sites() {
  const origin = 'https://fe-pr-' + PR_NUMBER + '.testenvs.comfy.org'
  return [{ origin, path: '/', cloud: origin }]
}
async function matches(response) {
  const version = response.headers()['x-frontend-version']
  const key = ['frontend-preview', HEAD_SHA, PR_NUMBER, '', ''].join('\n')
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key)
  )
  return (
    version === HEAD_SHA ||
    version === Buffer.from(hash).toString('hex').slice(0, 40)
  )
}
async function guest(page) {
  await expect(
    page.getByRole('heading', { name: 'Log in to your account' })
  ).toBeVisible({ timeout: 60000 })
}
async function form(page) {
  await page.getByRole('button', { name: 'Use email instead' }).click()
}
async function submit(page, identity) {
  await page
    .getByRole('textbox', { name: 'Email', exact: true })
    .fill(identity.email)
  await password(page.getByLabel('Password', { exact: true }), identity)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(
    page.getByTestId('current-user-button').filter({ visible: true })
  ).toBeVisible({ timeout: 60000 })
}
async function signedIn(page, _site, email) {
  const button = page
    .getByTestId('current-user-button')
    .filter({ visible: true })
  await button.waitFor({ timeout: 60000 })
  for (const name of [
    'Start with a blank canvas',
    'Skip for now',
    'Close dialog'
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
      { times: 1 }
    )
  }
  await page.waitForFunction(() => Boolean(window.app?.extensionManager))
  const overlay = page.getByTestId('app-loading-overlay')
  await overlay.waitFor({ state: 'attached' })
  await overlay.waitFor({ state: 'hidden' })
  await button.click({ trial: true })
  await page.waitForLoadState('networkidle', { timeout: 45000 })
  await button.click({ trial: true })
  await button.click()
  await expect(
    page.getByTestId('current-user-popover').getByText(email, { exact: true })
  ).toBeVisible({ timeout: 20000 })
}
async function logout(page) {
  await page.getByTestId('logout-menu-item').click()
}
