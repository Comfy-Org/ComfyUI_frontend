import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { InAppPlugin } from '@customerio/cdp-analytics-browser'
import type { DetachedWindowAPI } from 'happy-dom'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { nextTick, ref, watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

import { CustomerIoTelemetryProvider } from './CustomerIoTelemetryProvider'
import { MixpanelTelemetryProvider } from './MixpanelTelemetryProvider'
import { PostHogTelemetryProvider } from './PostHogTelemetryProvider'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@customerio/cdp-analytics-browser'), { spy: true })

const UNTYPED_POSTHOG_RECORDER: string = 'posthog-js/dist/posthog-recorder.js'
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
        sent.push(...[JSON.parse(atob(data))].flat())
        this.readyState = 4
        this.onreadystatechange()
      }
    },
  )
  return sent
}

function setPageUrl(url: string) {
  const { happyDOM } = window as unknown as { happyDOM: DetachedWindowAPI }
  happyDOM.setURL(url)
}

function navigationAndAcceptInviteRequests() {
  const accept = 'https://cloud.comfy.org/api/invites'
  return [
    { entryType: 'navigation', name: window.location.href },
    {
      entryType: 'resource',
      initiatorType: 'xmlhttprequest',
      name: `${accept}/${TOKEN}/accept`,
    },
    {
      entryType: 'resource',
      initiatorType: 'xmlhttprequest',
      name: `${accept}/invite-1/resend`,
    },
  ].map((entry) => ({
    ...entry,
    startTime: 0,
    duration: 1,
    toJSON: () => entry,
  }))
}

function capturePostHogReplay() {
  const sent: unknown[] = []
  vi.stubGlobal('DOMTokenList', class {})
  vi.stubGlobal('_POSTHOG_REMOTE_CONFIG', {
    'phc-token': {
      config: {
        sessionRecording: {
          endpoint: '/s/',
          networkPayloadCapture: { capturePerformance: true },
        },
      },
    },
  })
  vi.spyOn(performance, 'getEntries').mockReturnValue(
    navigationAndAcceptInviteRequests(),
  )
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input).includes('/s/')) sent.push(JSON.parse(String(init?.body)))
    return Response.json({})
  })
  return sent
}

describe('invite token in the page URL', () => {
  const userId = ref('user-1')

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
        watch(userId, (id) => callback({ id }), { immediate: true }),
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
    await vi.advanceTimersByTimeAsync(1_000)

    const queuedEvents = localStorage.getItem('__mpq_mp-token_ev')
    const queuedProfileUpdates = localStorage.getItem('__mpq_mp-token_pp')
    expect(sent).toEqual([])
    expect(queuedEvents).toContain('$mp_web_page_view')
    expect(queuedEvents).toContain('$identify')
    expect(queuedEvents).toContain(TelemetryEvents.USER_LOGGED_IN)
    expect(queuedProfileUpdates).toContain('$initial_referrer')
    expect.soft(queuedEvents).not.toContain(TOKEN)
    expect.soft(queuedProfileUpdates).not.toContain(TOKEN)

    provider.trackSurvey('submitted', {
      sourceOther: `https://cloud.comfy.org/?invite=${TOKEN}&from=email`,
    })
    await vi.advanceTimersByTimeAsync(6_000)

    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is full', 'QuotaExceededError')
    })
    window.history.replaceState({}, '', `/cloud/survey?invite=${TOKEN}`)
    userId.value = 'user-2'
    await nextTick()
    await vi.advanceTimersByTimeAsync(1_000)

    const page = {
      $current_url: REDACTED_URL,
      $referrer: REDACTED_REFERRER,
      $initial_referrer: REDACTED_REFERRER,
    }
    expect.soft(sent).toEqual(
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
          properties: expect.objectContaining({ ...page, $user_id: 'user-1' }),
        }),
        expect.objectContaining({
          event: '$identify',
          properties: expect.objectContaining({
            ...page,
            $user_id: 'user-2',
            $current_url: `${window.location.origin}/cloud/survey?invite=[redacted]`,
          }),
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
        expect.objectContaining({
          $set: expect.objectContaining({ sourceOther: REDACTED_REFERRER }),
        }),
      ]),
    )
    expect(JSON.stringify(sent)).not.toContain(TOKEN)
  })

  it('is redacted in every PostHog session replay URL while the rest of the query stays', async () => {
    const localUrl = window.location.href
    onTestFinished(() => setPageUrl(localUrl))
    setPageUrl(
      `https://cloud.comfy.org/cloud/login?utm_source=google&invite=${TOKEN}`,
    )
    useRemoteConfigStore().acceptConfig(
      {
        posthog_project_token: 'phc-token',
        posthog_config: {
          disable_compression: true,
          opt_out_useragent_filter: true,
          session_recording: { compress_events: false },
        },
      },
      false,
    )
    const sent = capturePostHogReplay()
    await import(UNTYPED_POSTHOG_RECORDER)

    new PostHogTelemetryProvider()
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(3_000)
    window.dispatchEvent(new Event('beforeunload'))
    await vi.advanceTimersByTimeAsync(3_000)

    const replay = JSON.stringify(sent)
    const pageUrl = `https://cloud.comfy.org/cloud/login${REDACTED_SEARCH}`
    expect(replay).toContain(`"type":4,"data":{"href":"${pageUrl}"`)
    expect(replay).toContain(`"tag":"$pageview","payload":{"href":"${pageUrl}"`)
    expect(replay).toContain(`"entryType":"navigation","name":"${pageUrl}"`)
    expect(replay).toContain('/api/invites/[redacted]/accept"')
    expect(replay).toContain('/api/invites/invite-1/resend"')
    expect(replay).not.toContain(TOKEN)
  })
})
