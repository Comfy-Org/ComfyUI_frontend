import { gunzipSync } from 'node:zlib'

import type { Page } from '@playwright/test'

import type { MockCloud } from './fixtures/cloud'
import { E2E_FIREBASE_CONFIG, E2E_USER } from './fixtures/env'
import { entryPath, expect, test } from './fixtures/test'

const POSTHOG_HOST = 'https://posthog.e2e.test'

function serveTelemetryConfig(cloud: MockCloud): void {
  cloud.reply('GET', '/features', () => ({
    body: {
      firebase_config: E2E_FIREBASE_CONFIG,
      posthog_project_token: 'phc_e2e',
      posthog_api_host: POSTHOG_HOST,
    },
  }))
}

function recordPostHogRequests(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    if (request.url().startsWith(POSTHOG_HOST)) seen.push(request.url())
  })
  return seen
}

test('a signed-in tab loads PostHog from the telemetry config', async ({
  page,
  cloud,
  signIn,
}) => {
  serveTelemetryConfig(cloud)
  const posthog = recordPostHogRequests(page)

  await signIn(entryPath('subscription'))

  await expect.poll(() => posthog.length).toBeGreaterThan(0)
})

const POSTHOG_STORE = 'ph_phc_e2e_posthog'
const BROWSER_ACCOUNT = JSON.stringify({
  distinct_id: 'browser-account',
  $device_id: 'browser-device',
  $user_state: 'identified',
})
const LINK =
  '/handoff?intent=subscription&utm_source=comfyui&utm_content=manage_plan&correlation_id=journey-1&gclid=link-click'

interface SentEvent {
  readonly event: string
  readonly properties: Readonly<Record<string, unknown>>
}

function eventsIn(body: string): SentEvent[] {
  const parsed: SentEvent | SentEvent[] | { batch: SentEvent[] } =
    JSON.parse(body)
  if (Array.isArray(parsed)) return parsed
  return 'batch' in parsed ? parsed.batch : [parsed]
}

async function recordPostHogInAnotherAccountsBrowser(page: Page) {
  const sent: SentEvent[] = []
  const requests: { path: string; body: string }[] = []
  await page.addInitScript(
    ({ store, account }) => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false })
      Object.defineProperty(navigator, 'userAgentData', {
        get: () => undefined,
      })
      if (localStorage.getItem(store) !== null) return
      localStorage.setItem(store, account)
      document.cookie = `${store}=${encodeURIComponent(account)};path=/`
      document.cookie = 'li_fat_id=browser-click;path=/'
    },
    { store: POSTHOG_STORE, account: BROWSER_ACCOUNT },
  )
  await page.route(`${POSTHOG_HOST}/**`, (route) =>
    route.fulfill({
      json: {},
      headers: { 'access-control-allow-origin': '*' },
    }),
  )
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin !== POSTHOG_HOST) return
    const raw = request.postDataBuffer() ?? Buffer.alloc(0)
    const body = (raw[0] === 0x1f ? gunzipSync(raw) : raw).toString()
    requests.push({ path: url.pathname, body })
    if (url.pathname === '/e/' && body) sent.push(...eventsIn(body))
  })
  return { sent, requests }
}

function browserPostHogIdentity(page: Page) {
  return page.evaluate(
    (store) => ({
      stored: localStorage.getItem(store),
      cookie: document.cookie
        .split('; ')
        .filter((pair) => pair.startsWith(`${store}=`))
        .map((pair) => decodeURIComponent(pair.slice(store.length + 1))),
    }),
    POSTHOG_STORE,
  )
}

const UNTOUCHED = { stored: BROWSER_ACCOUNT, cookie: [BROWSER_ACCOUNT] }

function serveExchange(cloud: MockCloud): void {
  cloud.reply('POST', '/auth/handoffs/exchange', () => ({
    body: {
      session_token: 'handoff-scoped-session',
      expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      user: { id: E2E_USER.uid, email: E2E_USER.email },
      workspace: { id: E2E_USER.workspaceId, name: 'Acme', type: 'team' },
      role: 'owner',
    },
  }))
}

function refuseExchange(cloud: MockCloud): void {
  cloud.reply('POST', '/auth/handoffs/exchange', () => ({
    status: 410,
    body: { code: 'HANDOFF_UNAVAILABLE', message: 'gone' },
  }))
}

test.describe('a handoff tab', () => {
  test("links the visit to the tab's account and leaves the browser's own identity alone", async ({
    page,
    cloud,
  }) => {
    serveTelemetryConfig(cloud)
    serveExchange(cloud)
    const { sent, requests } = await recordPostHogInAnotherAccountsBrowser(page)

    await page.goto(`${LINK}#token=one-time-token`)
    await expect(page).toHaveURL(/\/v1\/subscription/)

    await expect
      .poll(() => sent.map(({ event }) => event))
      .toEqual(
        expect.arrayContaining([
          '$identify',
          '$pageview',
          'billing.web_entry.received',
        ]),
      )
    const arrival = {
      entry_path: '/handoff',
      utm_source: 'comfyui',
      utm_content: 'manage_plan',
      correlation_id: 'journey-1',
    }
    expect(
      sent
        .filter(({ event }) =>
          ['$pageview', 'billing.web_entry.received'].includes(event),
        )
        .toSorted((a, b) => a.event.localeCompare(b.event)),
      "each is sent once, with the link's own tags",
    ).toEqual(
      ['$pageview', 'billing.web_entry.received'].map((event) =>
        expect.objectContaining({
          event,
          properties: expect.objectContaining(arrival),
        }),
      ),
    )
    const identify = sent.find(({ event }) => event === '$identify')
    expect(identify?.properties.distinct_id).toBe(E2E_USER.uid)
    expect(new Set(requests.map(({ path }) => path))).toEqual(new Set(['/e/']))
    const bodies = requests.map(({ body }) => body).join('\n')
    expect(bodies).not.toMatch(
      /one-time-token|handoff-scoped-session|link-click|browser-click|browser-account/,
    )
    expect(bodies).not.toContain(E2E_USER.email)
    expect(await browserPostHogIdentity(page)).toEqual(UNTOUCHED)
  })

  test('counts a used link as an anonymous visit', async ({ page, cloud }) => {
    serveTelemetryConfig(cloud)
    refuseExchange(cloud)
    const { sent, requests } = await recordPostHogInAnotherAccountsBrowser(page)

    await page.goto(`${LINK}#token=used-token`)

    await expect(
      page.getByText('This checkout link no longer works'),
    ).toBeVisible()
    await expect
      .poll(() => sent.find(({ event }) => event === '$pageview'))
      .toMatchObject({
        properties: { utm_source: 'comfyui', entry_path: '/handoff' },
      })
    expect(sent.map(({ event }) => event)).not.toContain('$identify')
    expect(requests.map(({ body }) => body).join('\n')).not.toMatch(
      /used-token|link-click|browser-click|browser-account/,
    )
    expect(await browserPostHogIdentity(page)).toEqual(UNTOUCHED)
  })

  test('sends no token when a new link lands in the open tab', async ({
    page,
    cloud,
  }) => {
    serveTelemetryConfig(cloud)
    refuseExchange(cloud)
    const { sent, requests } = await recordPostHogInAnotherAccountsBrowser(page)
    await page.goto(`${LINK}#token=used-token`)
    await expect.poll(() => sent.length).toBeGreaterThan(0)
    const before = sent.length

    await page.evaluate(() => {
      window.location.hash = 'token=second-token'
    })

    await expect.poll(() => sent.length).toBeGreaterThan(before)
    expect(requests.map(({ body }) => body).join('\n')).not.toContain(
      'second-token',
    )
  })

  test('opens billing when PostHog is blocked', async ({ page, cloud }) => {
    serveTelemetryConfig(cloud)
    serveExchange(cloud)
    const { requests } = await recordPostHogInAnotherAccountsBrowser(page)
    await page.route(`${POSTHOG_HOST}/**`, (route) => route.abort())

    await page.goto(`${LINK}#token=one-time-token`)

    await expect(page).toHaveURL(/\/v1\/subscription/)
    await expect.poll(() => requests.length).toBeGreaterThan(0)
    await expect(page.getByRole('heading').first()).toBeVisible()
  })
})
