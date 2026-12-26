import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { InAppPlugin } from '@customerio/cdp-analytics-browser'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'

import { CustomerIoTelemetryProvider } from './CustomerIoTelemetryProvider'
import { MixpanelTelemetryProvider } from './MixpanelTelemetryProvider'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@customerio/cdp-analytics-browser'), { spy: true })

const TOKEN = 'ab%2Fcd'
const REDACTED_SEARCH = '?utm_source=google&invite=[redacted]'
const REDACTED_URL = `${window.location.origin}/cloud/login${REDACTED_SEARCH}`
const REDACTED_REFERRER =
  'https://cloud.comfy.org/?invite=[redacted]&from=email'

function captureCustomerIoRequests() {
  const sent: unknown[] = []
  vi.mocked(fetch).mockImplementation(async (_input, init) => {
    if (typeof init?.body === 'string') sent.push(JSON.parse(init.body))
    return Response.json({
      integrations: { 'Customer.io Data Pipelines': { apiKey: 'key' } },
    })
  })
  return sent
}

function captureMixpanelRequests() {
  const sent: unknown[] = []
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      withCredentials = false
      readyState = 0
      status = 200
      responseText = '1'
      onreadystatechange = () => {}
      open() {}
      setRequestHeader() {}
      send(body: string) {
        const data = new URLSearchParams(body).get('data') ?? '[]'
        sent.push(...JSON.parse(atob(data)))
        this.readyState = 4
        this.onreadystatechange()
      }
    },
  )
  return sent
}

describe('invite token in the page URL', () => {
  beforeEach(() => {
    window.history.replaceState(
      {},
      '',
      `/cloud/login?utm_source=google&invite=${TOKEN}`,
    )
    vi.spyOn(document, 'referrer', 'get').mockReturnValue(
      `https://cloud.comfy.org/?invite=${TOKEN}&from=email`,
    )
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      customer_io: { write_key: 'write-key', site_id: 'site-id' },
      mixpanel_token: 'mp-token',
    }
    vi.mocked(useCurrentUser).mockReturnValue({
      ...useCurrentUser(),
      onUserResolved: (callback) =>
        watch(
          () => 'user-1',
          (id) => callback({ id }),
          { immediate: true },
        ),
    })
  })

  afterEach(() => {
    window.history.replaceState({}, '', '/')
  })

  it('is redacted in every Customer.io request while the rest of the query stays', async () => {
    const routeChanged = vi.fn()
    vi.mocked(InAppPlugin).mockReturnValue({
      name: 'Customer.io In-App Plugin',
      type: 'before',
      version: '0.0.0',
      isLoaded: () => true,
      load: () => Promise.resolve(),
      page: (ctx) => {
        routeChanged(ctx.event.properties?.url)
        return ctx
      },
    })
    const sent = captureCustomerIoRequests()

    const provider = new CustomerIoTelemetryProvider()
    provider.trackPageView('login')
    provider.trackWorkflowExecution()
    await vi.waitFor(() => expect(sent).toHaveLength(3))

    const page = expect.objectContaining({
      path: '/cloud/login',
      search: REDACTED_SEARCH,
      url: REDACTED_URL,
      referrer: REDACTED_REFERRER,
    })
    const context = expect.objectContaining({ page })
    expect(sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'page', context, properties: page }),
        expect.objectContaining({ type: 'track', context }),
        expect.objectContaining({ type: 'identify', context }),
      ]),
    )
    expect(routeChanged).toHaveBeenCalledExactlyOnceWith(REDACTED_URL)
    expect(JSON.stringify(sent)).not.toContain(TOKEN)
  })

  it('is redacted in every Mixpanel request while the rest of the query stays', async () => {
    vi.useFakeTimers()
    const sent = captureMixpanelRequests()

    const provider = new MixpanelTelemetryProvider()
    provider.trackUserLoggedIn()
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(6_000)

    const page = {
      $current_url: REDACTED_URL,
      $referrer: REDACTED_REFERRER,
      $initial_referrer: REDACTED_REFERRER,
    }
    expect(sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: '$mp_web_page_view',
          properties: expect.objectContaining({
            ...page,
            current_url_search: REDACTED_SEARCH,
          }),
        }),
        expect.objectContaining({
          event: '$identify',
          properties: expect.objectContaining(page),
        }),
        expect.objectContaining({
          event: TelemetryEvents.USER_LOGGED_IN,
          properties: expect.objectContaining(page),
        }),
        expect.objectContaining({
          $set_once: expect.objectContaining({
            $initial_referrer: REDACTED_REFERRER,
          }),
        }),
      ]),
    )
    expect(JSON.stringify(sent)).not.toContain(TOKEN)
  })
})
