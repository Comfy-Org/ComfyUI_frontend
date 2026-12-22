/**
 * This origin's one composition of `@comfyorg/account-core/billing`: the
 * session-backed transport, the readers, the operation lifecycle, and the
 * commands, wired over ports this app owns. Every core constructor call lives
 * here, so the core's option shapes are one file's concern.
 *
 * The workspace a request runs against is the workspace its JWT was minted
 * for. The entry binding (`@/entry/workspaceBinding`) is read live, on every
 * call, so a later entry link that rebinds the tab reaches the very next
 * request; once no entry has named one, the transport pins mints to the
 * workspace the session already holds — a target-less mint would resolve the
 * personal workspace and read as the account silently switching itself.
 *
 * `embeddedCheckoutAvailable` follows the Stripe key: with one configured the
 * checkout form collects a card and drives a challenge in-page. Without one
 * the form reports itself unavailable and no payment can be started here —
 * the hosted continuation the lifecycle drives resumes a payment, it does not
 * open one.
 */
import type {
  AutoTopUpReader,
  BillingOperationPointerStorage,
  BillingScopeSource,
  BillingSession,
  BillingTransport,
  CredentialedWebSession,
  OperationOutcomeRead,
  WorkspaceInviteCommands,
} from '@comfyorg/account-core/billing'
import {
  createAutoTopUpReader,
  createBillingCommands,
  createCredentialedBillingTransport,
  createBillingEventsReader,
  createBillingOperationLifecycle,
  createBillingStatusReader,
  createCapabilitiesReader,
  createCreditsReader,
  createPaymentMethodsReader,
  createPlansReader,
  createSessionBillingTransport,
  createTopupCommand,
  createWorkspaceInviteCommands,
  readOperationOutcome,
  sessionBillingScopeSource,
  toBillingTelemetryEvent,
} from '@comfyorg/account-core/billing'
import type { BillingClient } from '@comfyorg/account-ui/billing'
import { disposeBillingClient } from '@comfyorg/account-ui/billing'

import { CLOUD_BASE_URL } from '@/config/env'
import { billingWebStripeKey } from '@/config/stripeKey'
import { boundWorkspaceId } from '@/entry/workspaceBinding'
import { notePayment, sessionTabStorage } from '@/handoff/handoffTab'
import type { CheckingPayment } from '@/handoff/paymentOutcome'
import type { PaymentEvent } from '@/handoff/paymentTrace'
import { TRACED_WRITES, paymentEventOf } from '@/handoff/paymentTrace'
import { billingWebTelemetry } from '@/telemetry/billingWebTelemetry'

/** Tab-local, like the credential cache: a pointer must not outlive the tab. */
const pointerStorage: BillingOperationPointerStorage = {
  getItem: (key) => globalThis.sessionStorage.getItem(key),
  setItem: (key, value) => globalThis.sessionStorage.setItem(key, value),
  removeItem: (key) => globalThis.sessionStorage.removeItem(key),
}

function pinnedWorkspaceId(session: BillingSession): string | undefined {
  const current = session.getSnapshot()
  return current.phase === 'authenticated'
    ? current.session.workspace.id
    : undefined
}

function targetWorkspaceId(session: BillingSession): string | undefined {
  return boundWorkspaceId() ?? pinnedWorkspaceId(session)
}

const resolveUrl = (route: string) => `${CLOUD_BASE_URL}/api${route}`

/**
 * The billing client plus the workspace's invite commands, over one
 * transport, so the checkout's team invite goes to the workspace the tab is
 * billing.
 */
export type BillingWebClient = BillingClient & {
  readonly invites: WorkspaceInviteCommands
  readonly autoTopUp: AutoTopUpReader
}

/** Ends the client's lifetime, the readers billing-web adds included. */
export function disposeBillingWebClient(client: BillingWebClient): void {
  disposeBillingClient(client)
  client.autoTopUp.dispose()
}

export function createBillingWebClient(
  session: BillingSession,
): BillingWebClient {
  const transport = createSessionBillingTransport({
    session,
    resolveUrl,
    workspaceId: () => targetWorkspaceId(session),
  })
  return composeBillingWebClient(transport, sessionBillingScopeSource(session))
}

const SESSION_ENDING_REFUSALS = new Map<number, ReadonlySet<unknown>>([
  [401, new Set(['INVALID_CREDENTIAL'])],
  [
    403,
    new Set([
      'HANDOFF_DISABLED',
      'sso_required',
      'account_outside_organization',
      'personal_workspace_disabled',
      'workspace_access_denied',
    ]),
  ],
])

async function isScopedSessionRefusal(response: Response): Promise<boolean> {
  const endingCodes = SESSION_ENDING_REFUSALS.get(response.status)
  if (endingCodes === undefined) return false
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  return (
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    endingCodes.has(body.code)
  )
}

const TRACED_WRITE_URLS = new Map(
  Array.from(TRACED_WRITES, ([route, write]) => [resolveUrl(route), write]),
)

function noteHandoffPayment(event: PaymentEvent | undefined): void {
  if (event) notePayment(sessionTabStorage, event)
}

function handoffFetch(onSessionRefused: () => void): typeof fetch {
  return async (input, init) => {
    const write = TRACED_WRITE_URLS.get(String(input))
    noteHandoffPayment(write?.sent)
    const exchange = globalThis.fetch(input, init)
    const response = await exchange.catch(() => undefined)
    if (response === undefined) {
      noteHandoffPayment(write?.unanswered)
      return exchange
    }
    if (write) {
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => undefined)
      noteHandoffPayment(write.answered(response, body))
    }
    if (await isScopedSessionRefusal(response)) onSessionRefused()
    return response
  }
}

export function createHandoffBillingClient(
  session: BillingSession,
  onSessionRefused: () => void,
): BillingWebClient {
  const transport = createSessionBillingTransport({
    session,
    resolveUrl,
    workspaceId: () => pinnedWorkspaceId(session),
    fetchImpl: handoffFetch(onSessionRefused),
  })
  const client = composeBillingWebClient(
    transport,
    sessionBillingScopeSource(session),
  )
  client.lifecycle.subscribe((operation) =>
    noteHandoffPayment(paymentEventOf(operation)),
  )
  return client
}

/** Reads how the payment an ended handoff tab is still checking ended, with the bearer that tab kept. */
export function readPaymentOutcome(
  { reference, token }: CheckingPayment,
  signal: AbortSignal,
): Promise<OperationOutcomeRead> {
  return readOperationOutcome({
    operationId: reference,
    token,
    resolveUrl,
    signal,
  })
}

/**
 * On the shared web session: the cookie authorizes each request, and the
 * resolved workspace, which the entry link named, is its workspace header.
 */
export function createWebSessionBillingClient(unified: {
  readonly scopeSource: BillingScopeSource
  readonly webSession: CredentialedWebSession
  readonly fetchImpl: typeof fetch
}): BillingWebClient {
  const { scopeSource, webSession, fetchImpl } = unified
  const transport = createCredentialedBillingTransport({
    resolveUrl,
    scopeSource,
    webSession,
    fetchImpl,
  })
  return composeBillingWebClient(transport, unified.scopeSource)
}

function composeBillingWebClient(
  transport: BillingTransport,
  scopeSource: BillingScopeSource,
): BillingWebClient {
  const readerOptions = { transport, scopeSource }
  const capabilities = createCapabilitiesReader(readerOptions)
  const credits = createCreditsReader(readerOptions)
  const status = createBillingStatusReader(readerOptions)
  const plans = createPlansReader(readerOptions)
  const paymentMethods = createPaymentMethodsReader(readerOptions)
  const events = createBillingEventsReader(readerOptions)
  const lifecycle = createBillingOperationLifecycle({
    transport,
    scopeSource,
    statusReader: status,
    pointerStorage,
    retainSettledPointer: true,
    embeddedCheckoutAvailable: () => billingWebStripeKey() !== undefined,
    onTelemetry: (event) =>
      billingWebTelemetry.trackBillingEvent(toBillingTelemetryEvent(event)),
  })

  return {
    lifecycle,
    capabilities,
    credits,
    status,
    plans,
    paymentMethods,
    events,
    topup: createTopupCommand({ transport, lifecycle, capabilities, credits }),
    invites: createWorkspaceInviteCommands({ transport }),
    autoTopUp: createAutoTopUpReader(readerOptions),
    commands: createBillingCommands({
      transport,
      lifecycle,
      statusReader: status,
      capabilities,
      credits,
    }),
  }
}
