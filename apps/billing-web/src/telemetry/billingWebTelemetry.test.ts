import type {
  BillingTelemetryEvent,
  CheckoutJourneyTelemetryEvent,
} from '@comfyorg/account-core/billing'
import type { CloudTelemetryConfig } from '@comfyorg/account-core/firebase'
import { parseBillingEntry } from '@comfyorg/billing-contract'
import { datadogRum } from '@datadog/browser-rum'
import posthogClient from 'posthog-js'
import type { CaptureResult } from 'posthog-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { recordBillingEntry } from '@/entry/billingEntry'
import type { SessionIdentity } from '@/telemetry/billingWebTelemetry'
import {
  createBillingWebTelemetry,
  toSessionIdentity,
} from '@/telemetry/billingWebTelemetry'
import type { ScrubbableRumEvent } from '@/telemetry/rum'
import { billingWebRumBeforeSend, initBillingWebRum } from '@/telemetry/rum'

vi.mock(import('@datadog/browser-rum'))
vi.mock(import('posthog-js'))

const CONFIGURED: CloudTelemetryConfig = {
  posthogProjectToken: 'phc_project',
  posthogApiHost: 'https://t.comfy.org',
}

const STARTED: BillingTelemetryEvent = {
  operation: 'operation',
  stage: 'started',
  outcome: 'pending',
  operation_type: 'subscription',
}

const SUCCEEDED: BillingTelemetryEvent = {
  operation: 'operation',
  stage: 'succeeded',
  outcome: 'success',
  operation_type: 'subscription',
}

function deferredConfig() {
  let resolve: (config: CloudTelemetryConfig) => void = () => {}
  const promise = new Promise<CloudTelemetryConfig>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function fakeIdentityCookie(identifiedAs?: string) {
  let identified = identifiedAs
  vi.mocked(posthogClient.get_distinct_id).mockImplementation(
    () => identified ?? 'anonymous-device',
  )
  vi.mocked(posthogClient.get_property).mockImplementation((key) =>
    key === '$user_state'
      ? identified
        ? 'identified'
        : 'anonymous'
      : undefined,
  )
  vi.mocked(posthogClient.identify).mockImplementation((userId) => {
    identified = userId
  })
  vi.mocked(posthogClient.reset).mockImplementation(() => {
    identified = undefined
  })
}

function fakeFlagLoad() {
  const loaded: Array<() => void> = []
  vi.mocked(posthogClient.onFeatureFlags).mockImplementation((callback) => {
    loaded.push(() => callback([], {}))
    return () => {}
  })
  return { finish: () => loaded.forEach((notify) => notify()) }
}

beforeEach(() => {
  vi.mocked(posthogClient.onFeatureFlags).mockImplementation((callback) => {
    callback([], {})
    return () => {}
  })
})

describe('trackBillingEvent', () => {
  it('reports nothing, and never throws, before any sink is running', () => {
    const telemetry = createBillingWebTelemetry()

    expect(() => telemetry.trackBillingEvent(STARTED)).not.toThrow()
    expect(datadogRum.addAction).not.toHaveBeenCalled()
    expect(posthogClient.capture).not.toHaveBeenCalled()
  })

  it('stamps the billing web surface on every event, over whatever the caller sent', async () => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    const claimingCloudApp = {
      ...STARTED,
      billing_op_id: 'op_1',
      billing_surface: 'cloud_app',
    }

    telemetry.trackBillingEvent(claimingCloudApp)

    const stamped = {
      operation: 'operation',
      stage: 'started',
      outcome: 'pending',
      operation_type: 'subscription',
      billing_op_id: 'op_1',
      billing_surface: 'billing_web',
    }
    expect(datadogRum.addAction).toHaveBeenCalledWith(
      'billing.operation.started',
      stamped,
    )
    expect(posthogClient.capture).toHaveBeenCalledWith(
      'billing.operation.started',
      stamped,
    )
  })

  it.for<{ event: BillingTelemetryEvent; name: string }>([
    { event: STARTED, name: 'billing.operation.started' },
    {
      event: {
        operation: 'topup',
        stage: 'failed',
        outcome: 'failure',
        failure_category: 'network',
      },
      name: 'billing.topup.failed',
    },
    {
      event: {
        operation: 'capability_read',
        stage: 'failed',
        outcome: 'failure',
      },
      name: 'billing.capability_read.failed',
    },
  ])(
    'names the event after its operation and stage as $name',
    async ({ event, name }) => {
      const telemetry = createBillingWebTelemetry()
      await telemetry.startPostHog({
        config: Promise.resolve(CONFIGURED),
        identity: ref<SessionIdentity>({ kind: 'unknown' }),
      })

      telemetry.trackBillingEvent(event)

      expect(posthogClient.capture).toHaveBeenCalledExactlyOnceWith(
        name,
        expect.objectContaining({ billing_surface: 'billing_web' }),
      )
    },
  )

  it('reports only the fields the billing contract allowlists', async () => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    const carryingPrivateFields = {
      ...STARTED,
      billing_op_id: 'op_1',
      email: 'ada@example.com',
      client_secret: 'pi_1_secret_2',
      return_url: 'https://billing.comfy.org/v1/result?promo=SPRING',
    }

    telemetry.trackBillingEvent(carryingPrivateFields)

    const reported = {
      operation: 'operation',
      stage: 'started',
      outcome: 'pending',
      operation_type: 'subscription',
      billing_op_id: 'op_1',
      billing_surface: 'billing_web',
    }
    expect(datadogRum.addAction).toHaveBeenCalledWith(
      'billing.operation.started',
      reported,
    )
    expect(posthogClient.capture).toHaveBeenCalledWith(
      'billing.operation.started',
      reported,
    )
  })

  it('delivers an event tracked while PostHog loads once it is ready', async () => {
    const config = deferredConfig()
    const telemetry = createBillingWebTelemetry()
    const started = telemetry.startPostHog({
      config: config.promise,
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackBillingEvent(STARTED)
    expect(posthogClient.capture).not.toHaveBeenCalled()
    config.resolve(CONFIGURED)
    await started

    expect(posthogClient.capture).toHaveBeenCalledExactlyOnceWith(
      'billing.operation.started',
      { ...STARTED, billing_surface: 'billing_web' },
    )
  })

  it('drops what was waiting when the Cloud origin names no PostHog project', async () => {
    const config = deferredConfig()
    const telemetry = createBillingWebTelemetry()
    const started = telemetry.startPostHog({
      config: config.promise,
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackBillingEvent(STARTED)
    config.resolve({})
    await started

    expect(posthogClient.init).not.toHaveBeenCalled()
    expect(posthogClient.capture).not.toHaveBeenCalled()
  })

  it('holds back the events the backend switched off, and only those', async () => {
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve({
        ...CONFIGURED,
        telemetryDisabledEvents: ['billing.operation.started'],
      }),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackBillingEvent(STARTED)
    telemetry.trackBillingEvent(SUCCEEDED)

    expect(
      vi.mocked(posthogClient.capture).mock.calls.map(([name]) => name),
    ).toEqual(['billing.operation.succeeded'])
  })

  it('never throws into the billing flow when a sink fails', async () => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
    vi.mocked(datadogRum.addAction).mockImplementation(() => {
      throw new Error('RUM unavailable')
    })
    vi.mocked(posthogClient.capture).mockImplementation(() => {
      throw new Error('PostHog unavailable')
    })
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    expect(() => telemetry.trackBillingEvent(STARTED)).not.toThrow()
  })

  it('still sends the PostHog copy when RUM fails', async () => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
    vi.mocked(datadogRum.addAction).mockImplementation(() => {
      throw new Error('RUM unavailable')
    })
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackBillingEvent(STARTED)

    expect(posthogClient.capture).toHaveBeenCalledOnce()
  })
})

describe('trackCheckoutJourneyEvent', () => {
  const ENTERED: CheckoutJourneyTelemetryEvent = {
    phase: 'entered',
    checkout_journey_id: 'journey-1',
    checkout_entered_at: '2026-10-01T00:00:00.000Z',
    assignment_status: 'unavailable',
    entry_flow: 'unknown',
    entry_source: 'agent_paywall',
    payment_intent_source: 'agent_paywall',
    ui_mode: 'full_page',
  }

  it('sends a journey phase under its wire name, stamped with the billing web surface and carrying only the journey payload', async () => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    const carryingPrivateFields = {
      ...ENTERED,
      email: 'ada@example.com',
      billing_surface: 'cloud_app',
    }

    telemetry.trackCheckoutJourneyEvent(carryingPrivateFields)

    const reported = {
      schema_version: 1,
      phase: 'entered',
      checkout_journey_id: 'journey-1',
      checkout_entered_at: '2026-10-01T00:00:00.000Z',
      assignment_status: 'unavailable',
      entry_flow: 'unknown',
      entry_source: 'agent_paywall',
      payment_intent_source: 'agent_paywall',
      ui_mode: 'full_page',
      billing_surface: 'billing_web',
    }
    expect(datadogRum.addAction).toHaveBeenCalledWith(
      'billing.checkout.entered',
      reported,
    )
    expect(posthogClient.capture).toHaveBeenCalledWith(
      'billing.checkout.entered',
      reported,
    )
  })

  it('sends an abandoned checkout to PostHog by beacon, since the page is going away', async () => {
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackCheckoutJourneyEvent({
      ...ENTERED,
      phase: 'abandoned',
      last_phase: 'entered',
      exit: 'page_exit',
    })

    expect(posthogClient.capture).toHaveBeenCalledExactlyOnceWith(
      'billing.checkout.abandoned',
      expect.objectContaining({ last_phase: 'entered', exit: 'page_exit' }),
      { transport: 'sendBeacon' },
    )
  })

  it('holds back the journey phases the backend switched off, and only those', async () => {
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve({
        ...CONFIGURED,
        telemetryDisabledEvents: ['billing.checkout.entered'],
      }),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackCheckoutJourneyEvent(ENTERED)
    telemetry.trackCheckoutJourneyEvent({ ...ENTERED, phase: 'submitted' })

    expect(
      vi.mocked(posthogClient.capture).mock.calls.map(([name]) => name),
    ).toEqual(['billing.checkout.submitted'])
  })
})

describe('the product the customer arrived from', () => {
  const PLATFORM_ENTRY =
    '/v1/checkout?product=platform&return_to=platform_billing&plan=standard-monthly'
  const COMFYUI_ENTRY =
    '/v1/subscription?product=comfyui&return_to=comfyui_credits'
  const ENDED: CheckoutJourneyTelemetryEvent = {
    phase: 'ended',
    ending_kind: 'success',
    checkout_journey_id: 'journey-1',
    checkout_entered_at: '2026-10-01T00:00:00.000Z',
    assignment_status: 'unavailable',
    entry_flow: 'initial_subscription',
    entry_source: 'settings_billing',
    ui_mode: 'embedded',
  }

  async function runningTelemetry() {
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })
    return telemetry
  }

  const captured = (name: string) =>
    vi
      .mocked(posthogClient.capture)
      .mock.calls.find(([event]) => event === name)?.[1]

  beforeEach(() => {
    vi.mocked(posthogClient.capture).mockClear()
    recordBillingEntry(undefined)
  })

  afterEach(() => {
    recordBillingEntry(undefined)
  })

  it.for<{ name: string; event: BillingTelemetryEvent }>([
    {
      name: 'billing.subscription_checkout.succeeded',
      event: {
        operation: 'subscription_checkout',
        stage: 'succeeded',
        outcome: 'success',
        billing_op_id: 'op_1',
      },
    },
    {
      name: 'billing.subscription_checkout.failed',
      event: {
        operation: 'subscription_checkout',
        stage: 'failed',
        outcome: 'failure',
        failure_category: 'provider_decline',
      },
    },
    { name: 'billing.operation.succeeded', event: SUCCEEDED },
    {
      name: 'billing.operation.failed',
      event: {
        operation: 'operation',
        stage: 'failed',
        outcome: 'failure',
        operation_type: 'subscription',
        failure_category: 'provider_decline',
      },
    },
    {
      name: 'billing.operation.timeout',
      event: {
        operation: 'operation',
        stage: 'timeout',
        outcome: 'failure',
        operation_type: 'topup',
        failure_category: 'poll_timeout',
      },
    },
    {
      name: 'billing.topup.succeeded',
      event: { operation: 'topup', stage: 'succeeded', outcome: 'success' },
    },
    {
      name: 'billing.topup.failed',
      event: {
        operation: 'topup',
        stage: 'failed',
        outcome: 'failure',
        failure_category: 'network',
      },
    },
  ])('names the arriving product on $name', async ({ name, event }) => {
    recordBillingEntry(parseBillingEntry(PLATFORM_ENTRY))
    const telemetry = await runningTelemetry()

    telemetry.trackBillingEvent(event)

    expect(captured(name)).toMatchObject({
      product: 'platform',
      billing_surface: 'billing_web',
    })
  })

  it.for<{ phase: 'ended' | 'abandoned' }>([
    { phase: 'ended' },
    { phase: 'abandoned' },
  ])(
    'names the arriving product on billing.checkout.$phase',
    async ({ phase }) => {
      recordBillingEntry(parseBillingEntry(PLATFORM_ENTRY))
      const telemetry = await runningTelemetry()

      telemetry.trackCheckoutJourneyEvent(
        phase === 'ended'
          ? ENDED
          : { ...ENDED, phase, last_phase: 'submitted', exit: 'page_exit' },
      )

      expect(
        vi
          .mocked(posthogClient.capture)
          .mock.calls.find(
            ([event]) => event === `billing.checkout.${phase}`,
          )?.[1],
      ).toMatchObject({ product: 'platform', billing_surface: 'billing_web' })
    },
  )

  it('names whichever product the current entry came from', async () => {
    const telemetry = await runningTelemetry()
    recordBillingEntry(parseBillingEntry(COMFYUI_ENTRY))

    telemetry.trackBillingEvent(SUCCEEDED)

    expect(captured('billing.operation.succeeded')).toMatchObject({
      product: 'comfyui',
    })
  })

  it('claims no product when no entry names one, as on a return page outside the contract', async () => {
    const telemetry = await runningTelemetry()

    telemetry.trackBillingEvent(SUCCEEDED)
    telemetry.trackCheckoutJourneyEvent(ENDED)

    expect(captured('billing.operation.succeeded')).not.toHaveProperty(
      'product',
    )
    expect(captured('billing.checkout.ended')).not.toHaveProperty('product')
  })

  it("keeps the product an event names itself over the entry's", async () => {
    recordBillingEntry(parseBillingEntry(COMFYUI_ENTRY))
    const telemetry = await runningTelemetry()

    telemetry.trackBillingEvent({
      operation: 'web_entry',
      stage: 'received',
      outcome: 'pending',
      product: 'platform',
      intent: 'checkout',
      has_plan: true,
    })

    expect(captured('billing.web_entry.received')).toMatchObject({
      product: 'platform',
    })
  })
})

describe('trackWebSessionEvent', () => {
  it.for([
    {
      name: 'session_bootstrap',
      properties: { outcome: 'restored', origin: 'https://billing.comfy.org' },
    },
    {
      name: 'session_signed_out_remotely',
      properties: { origin: 'https://billing.comfy.org' },
    },
  ] as const)('sends $name to RUM and PostHog as is', async (event) => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackWebSessionEvent(event)

    expect(datadogRum.addAction).toHaveBeenCalledExactlyOnceWith(
      event.name,
      event.properties,
    )
    expect(posthogClient.capture).toHaveBeenCalledExactlyOnceWith(
      event.name,
      event.properties,
    )
  })
})

describe('trackSsoEvent', () => {
  it('sends an SSO event to RUM and PostHog as is', async () => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })
    const event = {
      name: 'app:sso_continue_clicked',
      properties: { surface: 'billing_web', flow_id: 'flow-1' },
    } as const

    telemetry.trackSsoEvent(event)

    expect(datadogRum.addAction).toHaveBeenCalledExactlyOnceWith(
      event.name,
      event.properties,
    )
    expect(posthogClient.capture).toHaveBeenCalledExactlyOnceWith(
      event.name,
      event.properties,
    )
  })
})

describe('startPostHog', () => {
  it('turns off every PostHog capture that would carry page text or a full URL', async () => {
    const telemetry = createBillingWebTelemetry()

    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    expect(posthogClient.init).toHaveBeenCalledWith(
      'phc_project',
      expect.objectContaining({
        disable_session_recording: true,
        capture_performance: false,
        capture_heatmaps: false,
        capture_dead_clicks: false,
        capture_exceptions: false,
        disable_external_dependency_loading: true,
        mask_personal_data_properties: true,
        custom_personal_data_properties: expect.arrayContaining([
          'promo',
          'payment_intent_client_secret',
          'setup_intent_client_secret',
        ]),
      }),
    )
  })

  it.for([
    {
      name: 'the host the Cloud origin names',
      apiHost: 'https://ph.example',
      expected: 'https://ph.example',
    },
    {
      name: 'the Cloud app default host',
      apiHost: undefined,
      expected: 'https://t.comfy.org',
    },
  ])(
    "joins the Cloud app's PostHog project through $name, profiling identified users only",
    async ({ apiHost, expected }) => {
      const telemetry = createBillingWebTelemetry()

      await telemetry.startPostHog({
        config: Promise.resolve({
          posthogProjectToken: 'phc_project',
          posthogApiHost: apiHost,
        }),
        identity: ref<SessionIdentity>({ kind: 'unknown' }),
      })

      expect(posthogClient.init).toHaveBeenCalledWith(
        'phc_project',
        expect.objectContaining({
          api_host: expected,
          person_profiles: 'identified_only',
          autocapture: false,
        }),
      )
    },
  )

  it('sends no email, client secret or query string with a pageview', async () => {
    const telemetry = createBillingWebTelemetry()
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })
    const pageview: CaptureResult = {
      uuid: 'event-1',
      event: '$pageview',
      properties: {
        $current_url:
          'https://billing.comfy.org/v1/checkout?payment_intent_client_secret=pi_1_secret_2',
        $referrer: 'https://cloud.comfy.org/?correlation_id=c1',
        email: 'ada@example.com',
        billing_op_id: 'op_1',
      },
      $set: { email: 'ada@example.com' },
      $set_once: {
        $initial_current_url:
          'https://billing.comfy.org/v1/checkout?promo=SPRING',
      },
    }

    const sendHooks = [
      vi.mocked(posthogClient.init).mock.lastCall?.[1]?.before_send ?? [],
    ].flat()
    const sent = sendHooks.reduce<CaptureResult | null>(
      (event, send) => send(event),
      pageview,
    )

    expect(sent).toEqual({
      uuid: 'event-1',
      event: '$pageview',
      properties: {
        $current_url: 'https://billing.comfy.org/v1/checkout',
        $referrer: 'https://cloud.comfy.org/',
        billing_op_id: 'op_1',
      },
      $set: {},
      $set_once: {
        $initial_current_url: 'https://billing.comfy.org/v1/checkout',
      },
    })
  })

  it('holds events until PostHog has loaded the flags, so each carries the rollout cohort', async () => {
    const flags = fakeFlagLoad()
    const telemetry = createBillingWebTelemetry()
    const started = telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackBillingEvent(STARTED)
    await vi.waitFor(() => expect(posthogClient.init).toHaveBeenCalled())
    telemetry.trackBillingEvent(SUCCEEDED)
    expect(posthogClient.capture).not.toHaveBeenCalled()

    flags.finish()
    await started

    expect(
      vi.mocked(posthogClient.capture).mock.calls.map(([name]) => name),
    ).toEqual(['billing.operation.started', 'billing.operation.succeeded'])
  })

  it('still delivers, after a bounded wait, when the flags never load', async () => {
    vi.useFakeTimers()
    fakeFlagLoad()
    const telemetry = createBillingWebTelemetry()
    const started = telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
    })

    telemetry.trackBillingEvent(STARTED)
    await vi.runAllTimersAsync()
    await started

    expect(posthogClient.capture).toHaveBeenCalledExactlyOnceWith(
      'billing.operation.started',
      { ...STARTED, billing_surface: 'billing_web' },
    )
  })

  it('stays silent, without rejecting, when PostHog fails to start', async () => {
    vi.mocked(posthogClient.init).mockImplementation(() => {
      throw new Error('PostHog failed to load')
    })
    const telemetry = createBillingWebTelemetry()

    await expect(
      telemetry.startPostHog({
        config: Promise.resolve(CONFIGURED),
        identity: ref<SessionIdentity>({ kind: 'unknown' }),
      }),
    ).resolves.toBeUndefined()
    telemetry.trackBillingEvent(STARTED)

    expect(posthogClient.capture).not.toHaveBeenCalled()
  })
})

describe('PostHog identity', () => {
  it('identifies the signed-in user once, however often the session re-resolves', async () => {
    fakeIdentityCookie()
    const identity = ref<SessionIdentity>({ kind: 'unknown' })
    await createBillingWebTelemetry().startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity,
    })

    identity.value = { kind: 'signed_in', userId: 'user_1' }
    await nextTick()
    identity.value = { kind: 'signed_in', userId: 'user_1' }
    await nextTick()

    expect(posthogClient.identify).toHaveBeenCalledExactlyOnceWith('user_1')
  })

  it('resets PostHog when the identified user signs out', async () => {
    fakeIdentityCookie()
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })
    await createBillingWebTelemetry().startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity,
    })

    identity.value = { kind: 'signed_out' }
    await nextTick()

    expect(posthogClient.reset).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('leaves the shared identity alone for a visitor who never signed in here', async () => {
    fakeIdentityCookie('cloud_user')
    const identity = ref<SessionIdentity>({ kind: 'unknown' })
    await createBillingWebTelemetry().startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity,
    })

    identity.value = { kind: 'signed_out' }
    await nextTick()

    expect(posthogClient.reset).not.toHaveBeenCalled()
  })

  it('starts a fresh identity before identifying a different user', async () => {
    fakeIdentityCookie()
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })
    await createBillingWebTelemetry().startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity,
    })

    identity.value = { kind: 'signed_in', userId: 'user_2' }
    await nextTick()

    expect(vi.mocked(posthogClient.identify).mock.calls).toEqual([
      ['user_1'],
      ['user_2'],
    ])
    expect(posthogClient.reset).toHaveBeenCalledOnce()
    expect(
      vi.mocked(posthogClient.reset).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(posthogClient.identify).mock.invocationCallOrder[1],
    )
  })

  it('starts fresh when the shared cookie already holds a different user', async () => {
    fakeIdentityCookie('cloud_user')

    await createBillingWebTelemetry().startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'signed_in', userId: 'user_1' }),
    })

    expect(posthogClient.reset).toHaveBeenCalledOnce()
    expect(posthogClient.identify).toHaveBeenCalledExactlyOnceWith('user_1')
    expect(
      vi.mocked(posthogClient.reset).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(posthogClient.identify).mock.invocationCallOrder[0],
    )
  })

  it('keeps the identity the Cloud app already set for the same user', async () => {
    fakeIdentityCookie('user_1')

    await createBillingWebTelemetry().startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'signed_in', userId: 'user_1' }),
    })

    expect(posthogClient.identify).not.toHaveBeenCalled()
    expect(posthogClient.reset).not.toHaveBeenCalled()
  })

  it('names the account in a handoff tab and never resets, which would reach the other tabs', async () => {
    fakeIdentityCookie()
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })
    await createBillingWebTelemetry().startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity,
      handoffArrival: { entry_path: '/handoff' },
    })

    identity.value = { kind: 'signed_out' }
    await nextTick()

    expect(posthogClient.identify).toHaveBeenCalledExactlyOnceWith('user_1')
    expect(posthogClient.reset).not.toHaveBeenCalled()
  })

  it('delivers in a handoff tab without waiting for flags it never loads', async () => {
    fakeFlagLoad()
    const telemetry = createBillingWebTelemetry()

    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity: ref<SessionIdentity>({ kind: 'unknown' }),
      handoffArrival: { entry_path: '/handoff' },
    })
    telemetry.trackBillingEvent(STARTED)

    expect(posthogClient.capture).toHaveBeenCalledOnce()
  })
})

describe('RUM user', () => {
  const RUM_RUNNING = { clientToken: 'pub', applicationId: 'app' }

  beforeEach(() => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue(RUM_RUNNING)
  })

  it('sets the signed-in user as an opaque id and nothing else', () => {
    createBillingWebTelemetry().startRumUser(
      ref<SessionIdentity>({ kind: 'signed_in', userId: 'user_1' }),
    )

    const users = vi.mocked(datadogRum.setUser).mock.calls.map(([user]) => user)
    expect(users).toEqual([{ id: 'user_1' }])
    expect(Object.keys(users[0])).toEqual(['id'])
  })

  it('waits for the session to resolve before setting a user', async () => {
    const identity = ref<SessionIdentity>({ kind: 'unknown' })
    createBillingWebTelemetry().startRumUser(identity)
    expect(datadogRum.setUser).not.toHaveBeenCalled()

    identity.value = { kind: 'signed_in', userId: 'user_1' }
    await nextTick()

    expect(datadogRum.setUser).toHaveBeenCalledExactlyOnceWith({ id: 'user_1' })
  })

  it('replaces the user when a different one signs in', async () => {
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })
    createBillingWebTelemetry().startRumUser(identity)

    identity.value = { kind: 'signed_in', userId: 'user_2' }
    await nextTick()

    expect(vi.mocked(datadogRum.setUser).mock.calls).toEqual([
      [{ id: 'user_1' }],
      [{ id: 'user_2' }],
    ])
    expect(datadogRum.clearUser).not.toHaveBeenCalled()
  })

  it('clears the user it set when that user signs out, once', async () => {
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })
    createBillingWebTelemetry().startRumUser(identity)

    identity.value = { kind: 'signed_out' }
    await nextTick()
    identity.value = { kind: 'unknown' }
    await nextTick()
    identity.value = { kind: 'signed_out' }
    await nextTick()

    expect(datadogRum.clearUser).toHaveBeenCalledOnce()
  })

  it('leaves a user it did not set alone when it only sees a sign-out', async () => {
    const identity = ref<SessionIdentity>({ kind: 'unknown' })
    createBillingWebTelemetry().startRumUser(identity)

    identity.value = { kind: 'signed_out' }
    await nextTick()

    expect(datadogRum.clearUser).not.toHaveBeenCalled()
    expect(datadogRum.setUser).not.toHaveBeenCalled()
  })

  it('keeps the user while the session is refused or resolving again', async () => {
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })
    createBillingWebTelemetry().startRumUser(identity)

    identity.value = { kind: 'unknown' }
    await nextTick()

    expect(datadogRum.clearUser).not.toHaveBeenCalled()
  })

  it.for<{
    phase: Parameters<typeof toSessionIdentity>[0]
    reading: string
  }>([
    { phase: undefined, reading: 'a session not yet decided' },
    { phase: 'pending', reading: 'a session still resolving' },
    { phase: 'minting', reading: 'a session minting its credential' },
    { phase: 'error', reading: 'a refused session' },
  ])('sets no user for $reading', ({ phase }) => {
    createBillingWebTelemetry().startRumUser(() =>
      toSessionIdentity(phase, undefined),
    )

    expect(datadogRum.setUser).not.toHaveBeenCalled()
    expect(datadogRum.clearUser).not.toHaveBeenCalled()
  })

  it('does nothing, and never throws, when RUM is not running on this host', async () => {
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue(undefined)
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })

    expect(() =>
      createBillingWebTelemetry().startRumUser(identity),
    ).not.toThrow()
    identity.value = { kind: 'signed_out' }
    await nextTick()

    expect(datadogRum.setUser).not.toHaveBeenCalled()
    expect(datadogRum.clearUser).not.toHaveBeenCalled()
  })

  it.for(['setUser', 'clearUser'] as const)(
    'never throws into the billing flow when RUM %s fails',
    async (failing) => {
      vi.mocked(datadogRum[failing]).mockImplementation(() => {
        throw new Error('RUM unavailable')
      })
      const identity = ref<SessionIdentity>({
        kind: 'signed_in',
        userId: 'user_1',
      })

      expect(() =>
        createBillingWebTelemetry().startRumUser(identity),
      ).not.toThrow()
      identity.value = { kind: 'signed_out' }
      await nextTick()

      expect(datadogRum[failing]).toHaveBeenCalledOnce()
    },
  )

  it('follows the same identity, with the same id, as PostHog', async () => {
    fakeIdentityCookie()
    const identity = ref<SessionIdentity>({
      kind: 'signed_in',
      userId: 'user_1',
    })
    const telemetry = createBillingWebTelemetry()
    telemetry.startRumUser(identity)
    await telemetry.startPostHog({
      config: Promise.resolve(CONFIGURED),
      identity,
    })

    expect(posthogClient.identify).toHaveBeenCalledExactlyOnceWith('user_1')
    expect(datadogRum.setUser).toHaveBeenCalledWith({ id: 'user_1' })

    identity.value = { kind: 'signed_out' }
    await nextTick()

    expect(posthogClient.reset).toHaveBeenCalledOnce()
    expect(datadogRum.clearUser).toHaveBeenCalledOnce()
  })

  it('sends the id nowhere else in RUM', async () => {
    const identity = ref<SessionIdentity>({ kind: 'unknown' })
    const telemetry = createBillingWebTelemetry()
    telemetry.startRumUser(identity)

    identity.value = { kind: 'signed_in', userId: 'user_1' }
    await nextTick()
    telemetry.trackBillingEvent(STARTED)

    expect(datadogRum.setUserProperty).not.toHaveBeenCalled()
    expect(datadogRum.setGlobalContext).not.toHaveBeenCalled()
    expect(datadogRum.setGlobalContextProperty).not.toHaveBeenCalled()
    expect(datadogRum.setAccount).not.toHaveBeenCalled()
    expect(datadogRum.addAction).toHaveBeenCalledExactlyOnceWith(
      'billing.operation.started',
      { ...STARTED, billing_surface: 'billing_web' },
    )
  })

  it('keeps scrubbing what RUM sends once a user is set', () => {
    vi.mocked(datadogRum.getInitConfiguration)
      .mockReturnValueOnce(undefined)
      .mockReturnValue(RUM_RUNNING)
    initBillingWebRum({ hostname: 'billing.comfy.org', version: 'commit-sha' })
    createBillingWebTelemetry().startRumUser(
      ref<SessionIdentity>({ kind: 'signed_in', userId: 'user_1' }),
    )
    const click: ScrubbableRumEvent = {
      type: 'action',
      view: {
        url: 'https://billing.comfy.org/v1/checkout?payment_intent_client_secret=pi_1_secret_2',
      },
      action: { target: { name: 'Signed in as ada@example.com' } },
    }

    expect(datadogRum.setUser).toHaveBeenCalledWith({ id: 'user_1' })
    expect(vi.mocked(datadogRum.init).mock.lastCall?.[0].beforeSend).toBe(
      billingWebRumBeforeSend,
    )
    expect(billingWebRumBeforeSend(click)).toBe(true)
    expect(click).toEqual({
      type: 'action',
      view: { url: 'https://billing.comfy.org/v1/checkout' },
      action: { target: { name: 'Signed in as [email]' } },
    })
  })
})

describe('toSessionIdentity', () => {
  it.for<{
    phase: Parameters<typeof toSessionIdentity>[0]
    userId: string | undefined
    expected: SessionIdentity
  }>([
    {
      phase: 'signed-out',
      userId: undefined,
      expected: { kind: 'signed_out' },
    },
    {
      phase: 'authenticated',
      userId: 'user_1',
      expected: { kind: 'signed_in', userId: 'user_1' },
    },
    {
      phase: 'authenticated',
      userId: undefined,
      expected: { kind: 'unknown' },
    },
    { phase: 'pending', userId: undefined, expected: { kind: 'unknown' } },
    { phase: undefined, userId: undefined, expected: { kind: 'unknown' } },
  ])(
    'reads $phase with user $userId as $expected.kind',
    ({ phase, userId, expected }) => {
      expect(toSessionIdentity(phase, userId)).toEqual(expected)
    },
  )
})
