import type { PostHog } from 'posthog-js'
import { watch } from 'vue'
import type { WatchSource } from 'vue'

import type {
  BillingTelemetryEvent,
  BillingTelemetryEventName,
  CheckoutJourneyTelemetryEvent,
  CheckoutJourneyTelemetryEventName,
} from '@comfyorg/account-core/billing'
import {
  getBillingTelemetryEventName,
  getBillingWebTelemetryEventPayload,
  getCheckoutJourneyTelemetryEventName,
  getCheckoutJourneyTelemetryEventPayload,
} from '@comfyorg/account-core/billing'
import type { CloudTelemetryConfig } from '@comfyorg/account-core/firebase'
import type {
  SsoTelemetryEvent,
  WebSessionTelemetryEvent,
} from '@comfyorg/account-core/telemetry'
import {
  createPostHogBeforeSend,
  createPostHogUrlQueryScrub,
} from '@comfyorg/shared-frontend-utils/piiUtil'
import {
  COMFY_POSTHOG_OPTIONS,
  DEFAULT_POSTHOG_API_HOST,
} from '@comfyorg/shared-frontend-utils/telemetry'

import { useBillingEntry } from '@/entry/billingEntry'
import type { BillingWebSessionPhase } from '@/session/sessionPhase'
import { addRumAction, clearRumUser, setRumUser } from '@/telemetry/rum'

export type SessionIdentity =
  | { readonly kind: 'signed_in'; readonly userId: string }
  | { readonly kind: 'signed_out' }
  | { readonly kind: 'unknown' }

interface StartPostHogOptions {
  readonly config: Promise<CloudTelemetryConfig>
  readonly identity: WatchSource<SessionIdentity>
}

type PostHogClient = Pick<
  PostHog,
  | 'capture'
  | 'identify'
  | 'reset'
  | 'get_distinct_id'
  | 'get_property'
  | 'onFeatureFlags'
>

interface BillingEvent {
  readonly name:
    | BillingTelemetryEventName
    | CheckoutJourneyTelemetryEventName
    | WebSessionTelemetryEvent['name']
    | SsoTelemetryEvent['name']
  readonly properties: Readonly<Record<string, unknown>>
  readonly onPageExit?: true
}

interface IdentitySink {
  readonly signIn: (userId: string) => void
  readonly signOut: () => void
}

type PostHogSink =
  | { readonly status: 'off' }
  | { readonly status: 'loading'; readonly waiting: BillingEvent[] }
  | {
      readonly status: 'ready'
      readonly client: PostHogClient
      readonly disabledEvents: ReadonlySet<string>
    }

const MASKED_URL_PARAMS = [
  'promo',
  'payment_intent',
  'payment_intent_client_secret',
  'setup_intent',
  'setup_intent_client_secret',
]

const MAX_WAITING_EVENTS = 50

const FLAG_LOAD_WAIT_MS = 3000

function attempt(send: () => void): void {
  try {
    send()
  } catch {
    return
  }
}

export function toSessionIdentity(
  phase: BillingWebSessionPhase | undefined,
  userId: string | undefined,
): SessionIdentity {
  if (phase === 'signed-out') return { kind: 'signed_out' }
  return userId === undefined
    ? { kind: 'unknown' }
    : { kind: 'signed_in', userId }
}

function identifyUser(client: PostHogClient, userId: string): void {
  if (client.get_distinct_id() === userId) return
  if (client.get_property('$user_state') === 'identified') client.reset(true)
  client.identify(userId)
}

function syncIdentity(
  sink: IdentitySink,
  identity: WatchSource<SessionIdentity>,
): void {
  let setHere = false
  watch(
    identity,
    (next) =>
      attempt(() => {
        if (next.kind === 'signed_in') {
          sink.signIn(next.userId)
          setHere = true
        } else if (next.kind === 'signed_out' && setHere) {
          sink.signOut()
          setHere = false
        }
      }),
    { immediate: true },
  )
}

const RUM_USER: IdentitySink = { signIn: setRumUser, signOut: clearRumUser }

function whenFlagsLoaded(client: PostHogClient): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FLAG_LOAD_WAIT_MS)
    client.onFeatureFlags(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

async function loadPostHog(
  config: CloudTelemetryConfig,
): Promise<PostHogClient | undefined> {
  if (!config.posthogProjectToken) return undefined
  const { default: posthog } = await import('posthog-js')
  posthog.init(config.posthogProjectToken, {
    api_host: config.posthogApiHost ?? DEFAULT_POSTHOG_API_HOST,
    ...COMFY_POSTHOG_OPTIONS,
    disable_session_recording: true,
    capture_performance: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    disable_external_dependency_loading: true,
    mask_personal_data_properties: true,
    custom_personal_data_properties: MASKED_URL_PARAMS,
    before_send: [createPostHogBeforeSend(), createPostHogUrlQueryScrub()],
  })
  return posthog
}

export function createBillingWebTelemetry() {
  let posthog: PostHogSink = { status: 'off' }
  const { entry } = useBillingEntry()

  function arrivalProduct() {
    const product = entry.value?.product
    return product === undefined ? {} : { product }
  }

  function capture(event: BillingEvent): void {
    switch (posthog.status) {
      case 'loading':
        if (posthog.waiting.length < MAX_WAITING_EVENTS)
          posthog.waiting.push(event)
        return
      case 'ready':
        if (posthog.disabledEvents.has(event.name)) return
        if (event.onPageExit)
          posthog.client.capture(event.name, event.properties, {
            transport: 'sendBeacon',
          })
        else posthog.client.capture(event.name, event.properties)
    }
  }

  async function startPostHog({
    config,
    identity,
  }: StartPostHogOptions): Promise<void> {
    const waiting: BillingEvent[] = []
    posthog = { status: 'loading', waiting }
    try {
      const resolved = await config
      const client = await loadPostHog(resolved)
      if (client) await whenFlagsLoaded(client)
      posthog = client
        ? {
            status: 'ready',
            client,
            disabledEvents: new Set(resolved.telemetryDisabledEvents),
          }
        : { status: 'off' }
      if (client)
        syncIdentity(
          {
            signIn: (userId) => identifyUser(client, userId),
            signOut: () => client.reset(true),
          },
          identity,
        )
    } catch {
      posthog = { status: 'off' }
    }
    for (const event of waiting) attempt(() => capture(event))
  }

  function send(event: BillingEvent): void {
    attempt(() => addRumAction(event.name, event.properties))
    capture(event)
  }

  function trackBillingEvent(event: BillingTelemetryEvent): void {
    attempt(() =>
      send({
        name: getBillingTelemetryEventName(event),
        properties: {
          ...arrivalProduct(),
          ...getBillingWebTelemetryEventPayload(event),
        },
      }),
    )
  }

  function trackCheckoutJourneyEvent(event: CheckoutJourneyTelemetryEvent) {
    attempt(() =>
      send({
        name: getCheckoutJourneyTelemetryEventName(event),
        properties: {
          ...getCheckoutJourneyTelemetryEventPayload(event),
          ...arrivalProduct(),
          billing_surface: 'billing_web',
        },
        ...(event.phase === 'abandoned' && { onPageExit: true }),
      }),
    )
  }

  function trackWebSessionEvent(event: WebSessionTelemetryEvent): void {
    attempt(() =>
      send({ name: event.name, properties: { ...event.properties } }),
    )
  }

  function trackSsoEvent(event: SsoTelemetryEvent): void {
    attempt(() =>
      send({ name: event.name, properties: { ...event.properties } }),
    )
  }

  function startRumUser(identity: WatchSource<SessionIdentity>): void {
    syncIdentity(RUM_USER, identity)
  }

  return {
    startPostHog,
    startRumUser,
    trackBillingEvent,
    trackCheckoutJourneyEvent,
    trackSsoEvent,
    trackWebSessionEvent,
  }
}

export const billingWebTelemetry = createBillingWebTelemetry()
