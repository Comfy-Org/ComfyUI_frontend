// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://cloud.comfy.org/"}
import { createRequire } from 'node:module'

import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { InAppPlugin } from '@customerio/cdp-analytics-browser'
import type { OverridedMixpanel } from 'mixpanel-browser'
import type { PostHog } from 'posthog-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

import { CustomerIoTelemetryProvider } from './CustomerIoTelemetryProvider'
import { MixpanelTelemetryProvider } from './MixpanelTelemetryProvider'
import { PostHogTelemetryProvider } from './PostHogTelemetryProvider'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@customerio/cdp-analytics-browser'), { spy: true })
vi.mock(import('mixpanel-browser'), () => ({
  get default() {
    return loadFreshMixpanel()
  },
}))
vi.mock(import('posthog-js'), () => ({
  get default() {
    return loadFreshPostHog()
  },
}))

const UNTYPED_POSTHOG_RECORDER: string = 'posthog-js/dist/posthog-recorder.js'
const TOKEN = 'ab%2Fcd'
const TOKEN_IN_ANY_ENCODING = /ab(?:\/|%(?:25)*2F)cd/i
const REDACTED_SEARCH = '?utm_source=google&invite=[redacted]'
const REDACTED_URL =
  'https://cloud.comfy.org/cloud/login?utm_source=google&invite=[redacted]'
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

function loadFreshMixpanel(): OverridedMixpanel {
  const require = createRequire(import.meta.url)
  delete require.cache[require.resolve('mixpanel-browser')]
  return require('mixpanel-browser')
}

function loadFreshPostHog(): PostHog {
  const require = createRequire(import.meta.url)
  delete require.cache[require.resolve('posthog-js')]
  return require('posthog-js').default
}

async function startMixpanel(token: string) {
  window.__CONFIG__ = { ...window.__CONFIG__, mixpanel_token: token }
  const sent = captureMixpanelRequests()
  const provider = new MixpanelTelemetryProvider()
  provider.trackUserLoggedIn()
  await vi.dynamicImportSettled()
  await vi.advanceTimersByTimeAsync(1_000)
  return { provider, sent }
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

async function startPostHog(token: string) {
  const reports = new Map<string, (metric: object) => void>()
  const onMetric = (name: string) => (report: (metric: object) => void) =>
    reports.set(name, report)
  const reportWebVitals = (metric: object) =>
    reports.forEach((report, name) => report({ name, ...metric }))
  vi.stubGlobal('__PosthogExtensions__', {
    postHogWebVitalsCallbacks: {
      onCLS: onMetric('CLS'),
      onFCP: onMetric('FCP'),
      onINP: onMetric('INP'),
      onLCP: onMetric('LCP'),
    },
  })
  vi.stubGlobal('_POSTHOG_REMOTE_CONFIG', {
    [token]: {
      config: { capturePerformance: { web_vitals: true }, heatmaps: true },
    },
  })
  const sent: { event: string }[] = []
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input).includes('/e/'))
      sent.push(...[JSON.parse(String(init?.body))].flat())
    return Response.json({})
  })
  useRemoteConfigStore().acceptConfig(
    {
      posthog_project_token: token,
      posthog_config: {
        disable_compression: true,
        disable_session_recording: true,
        disable_surveys: true,
        opt_out_useragent_filter: true,
        person_profiles: 'always',
      },
    },
    false,
  )
  const provider = new PostHogTelemetryProvider()
  await vi.dynamicImportSettled()
  await vi.advanceTimersByTimeAsync(3_000)
  const sentEvents = async (name: string) => {
    await vi.advanceTimersByTimeAsync(10_000)
    return sent.filter(({ event }) => event === name)
  }
  return { provider, reportWebVitals, sentEvents }
}

describe('invite token in the page URL', () => {
  let userId: Ref<string>

  beforeEach(() => {
    userId = ref('user-1')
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
    expect(JSON.stringify(sent)).not.toMatch(TOKEN_IN_ANY_ENCODING)
  })

  describe('Mixpanel', () => {
    const page = {
      $current_url: REDACTED_URL,
      $referrer: REDACTED_REFERRER,
      $initial_referrer: REDACTED_REFERRER,
    }

    it('is redacted in events stored for a later flush', async () => {
      const { sent } = await startMixpanel('stored-events')

      const stored = localStorage.getItem('__mpq_stored-events_ev')
      expect(sent).toEqual([])
      expect(stored).toContain('$mp_web_page_view')
      expect(stored).toContain('$identify')
      expect(stored).toContain(TelemetryEvents.USER_LOGGED_IN)
      expect(stored).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })

    it('is redacted in profile updates stored for a later flush', async () => {
      const { sent } = await startMixpanel('stored-profile')

      const stored = localStorage.getItem('__mpq_stored-profile_pp')
      expect(sent).toEqual([])
      expect(stored).toContain('$initial_referrer')
      expect(stored).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })

    it('is redacted in every flushed request while the rest of the query stays', async () => {
      const { sent } = await startMixpanel('flushed')

      await vi.advanceTimersByTimeAsync(6_000)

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
      expect(JSON.stringify(sent)).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })

    it('is redacted in survey answers sent to the profile', async () => {
      const { provider, sent } = await startMixpanel('survey')

      provider.trackSurvey('submitted', {
        sourceOther: `https://cloud.comfy.org/?invite=${TOKEN}&from=email`,
      })
      await vi.advanceTimersByTimeAsync(6_000)

      expect(sent).toContainEqual(
        expect.objectContaining({
          $set: expect.objectContaining({ sourceOther: REDACTED_REFERRER }),
        }),
      )
      expect(JSON.stringify(sent)).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })

    it('is redacted in an identify sent at once because storage is full', async () => {
      const { sent } = await startMixpanel('storage-full')
      const setItem = vi.spyOn(localStorage, 'setItem')
      setItem.mockImplementation(() => {
        throw new DOMException('Storage is full', 'QuotaExceededError')
      })

      userId.value = 'user-2'
      await vi.advanceTimersByTimeAsync(1_000)

      expect(setItem).toHaveBeenCalled()
      expect(sent).toEqual([
        expect.objectContaining({
          event: '$identify',
          properties: expect.objectContaining({ ...page, $user_id: 'user-2' }),
        }),
      ])
      expect(JSON.stringify(sent)).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })

    it('is redacted in the current page URL of an identify after a route change', async () => {
      const { sent } = await startMixpanel('route-change')

      window.history.replaceState({}, '', `/cloud/survey?invite=${TOKEN}`)
      userId.value = 'user-2'
      await vi.advanceTimersByTimeAsync(6_000)

      expect(sent).toContainEqual(
        expect.objectContaining({
          event: '$identify',
          properties: expect.objectContaining({
            $user_id: 'user-2',
            $current_url:
              'https://cloud.comfy.org/cloud/survey?invite=[redacted]',
          }),
        }),
      )
    })
  })

  describe('PostHog', () => {
    it('is redacted in the page URL of each web vitals metric', async () => {
      const { reportWebVitals, sentEvents } = await startPostHog('web-vitals')

      reportWebVitals({ value: 12, id: 'v4-1' })

      const events = await sentEvents('$web_vitals')
      const metric = (name: string) => ({
        name,
        value: 12,
        id: 'v4-1',
        $current_url: REDACTED_URL,
        $session_id: expect.any(String),
        $window_id: expect.any(String),
        timestamp: expect.any(Number),
      })
      expect(events).toEqual([
        expect.objectContaining({
          properties: expect.objectContaining({
            $web_vitals_CLS_event: metric('CLS'),
            $web_vitals_FCP_event: metric('FCP'),
            $web_vitals_INP_event: metric('INP'),
            $web_vitals_LCP_event: metric('LCP'),
          }),
        }),
      ])
      expect(JSON.stringify(events)).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })

    it('is redacted in the page URL that keys heatmap points', async () => {
      const { sentEvents } = await startPostHog('heatmap')

      document.body.dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 6 }),
      )

      const events = await sentEvents('$$heatmap')
      expect(events).toEqual([
        expect.objectContaining({
          properties: expect.objectContaining({
            $heatmap_data: {
              [REDACTED_URL]: [
                { x: 5, y: 6, target_fixed: false, type: 'click' },
              ],
            },
          }),
        }),
      ])
      expect(JSON.stringify(events)).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })

    it('is redacted in survey answers sent to the person profile', async () => {
      const { provider, sentEvents } = await startPostHog('survey')

      provider.trackSurvey('submitted', {
        sourceOther: `https://cloud.comfy.org/?invite=${TOKEN}&from=email`,
      })

      const events = await sentEvents('$set')
      expect(events).toContainEqual(
        expect.objectContaining({
          properties: expect.objectContaining({
            $set: expect.objectContaining({ sourceOther: REDACTED_REFERRER }),
          }),
        }),
      )
      expect(JSON.stringify(events)).not.toMatch(TOKEN_IN_ANY_ENCODING)
    })
  })

  it('is redacted in every PostHog session replay URL while the rest of the query stays', async () => {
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
    expect(replay).toContain(`"type":4,"data":{"href":"${REDACTED_URL}"`)
    expect(replay).toContain(
      `"tag":"$pageview","payload":{"href":"${REDACTED_URL}"`,
    )
    expect(replay).toContain(
      `"entryType":"navigation","name":"${REDACTED_URL}"`,
    )
    expect(replay).toContain('/api/invites/[redacted]/accept"')
    expect(replay).toContain('/api/invites/invite-1/resend"')
    expect(replay).not.toMatch(TOKEN_IN_ANY_ENCODING)
  })
})
