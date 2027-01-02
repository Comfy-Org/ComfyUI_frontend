import { ADD_CREDITS_DEFAULT_CENTS } from '@comfyorg/account-core/billing'
import type {
  WebEntryBounceReason,
  WebEntryBounceTarget,
} from '@comfyorg/account-core/billing'
import type {
  BillingEntry,
  BillingIntent,
  ReturnTarget,
} from '@comfyorg/billing-contract'
import {
  BILLING_INTENTS,
  ENTRY_PARAM_OPERATION,
  billingIntentPath,
  isContractIdentifier,
  parseBillingEntry,
  resolveReturnTarget,
} from '@comfyorg/billing-contract'
import type { Component } from 'vue'
import type { LocationQuery, RouterHistory, RouteRecordRaw } from 'vue-router'
import { createRouter, createWebHistory } from 'vue-router'

import { c16Path, onPreview } from '@/c16/location'
import { platformPlansUrl } from '@/checkout/platformLinks'
import { TOPUP_RETURN_PATH } from '@/checkout/topupRequest'
import { awaitCheckoutUiVariant } from '@/config/checkoutUi'
import { BILLING_WEB_ENV } from '@/config/env'
import { recordBillingEntry } from '@/entry/billingEntry'
import { buildBillingWebReturnUrl } from '@/entry/returnUrl'
import { HANDOFF_PATH, handoffTab, isHandoffPath } from '@/handoff/handoffTab'
import {
  billingWebLivePhase,
  billingWebPhase,
  onBillingWebEntryWorkspace,
} from '@/session/billingWebAuth'
import type { BillingWebSessionPhase } from '@/session/sessionPhase'
import {
  reportEntryBounced,
  reportEntryReceived,
  reportEntryRejected,
} from '@/telemetry/webEntryTelemetry'
import BillingHomeView from '@/views/BillingHomeView.vue'
import CheckoutRouteView from '@/views/CheckoutRouteView.vue'
import EntryErrorView from '@/views/EntryErrorView.vue'
import HandoffEndedView from '@/views/HandoffEndedView.vue'
import InvoicesView from '@/views/InvoicesView.vue'
import PaymentMethodsView from '@/views/PaymentMethodsView.vue'
import ResultView from '@/views/ResultView.vue'
import SignInView from '@/views/SignInView.vue'
import SubscriptionView from '@/views/SubscriptionView.vue'
import TopupReturnView from '@/views/TopupReturnView.vue'
import TopupRouteView from '@/views/TopupRouteView.vue'

/** The app's own front door, outside the entry contract: it names no product. */
const APP_ENTRY_PATH = '/'

export const SIGN_IN_PATH = '/sign-in'

/** Where hosted top-up checkouts from Desktop and local builds land; shipped builds keep this URL. */
export { TOPUP_RETURN_PATH }

declare module 'vue-router' {
  interface RouteMeta {
    /** Opens signed out, outside the entry contract and the billing shell. */
    readonly public?: true
  }
}

const INTENT_VIEWS: Record<BillingIntent, Component> = {
  pricing: EntryErrorView,
  subscription: SubscriptionView,
  checkout: CheckoutRouteView,
  'top-up': TopupRouteView,
  'payment-methods': PaymentMethodsView,
  invoices: InvoicesView,
  result: ResultView,
}

const routes: RouteRecordRaw[] = [
  {
    path: APP_ENTRY_PATH,
    name: 'billing',
    component: BillingHomeView,
  },
  {
    path: SIGN_IN_PATH,
    name: 'sign-in',
    component: SignInView,
  },
  {
    path: HANDOFF_PATH,
    name: 'handoff',
    component: HandoffEndedView,
  },
  {
    path: TOPUP_RETURN_PATH,
    name: 'topup-return',
    component: TopupReturnView,
    meta: { public: true },
  },
  ...BILLING_INTENTS.map((intent) => ({
    path: billingIntentPath(intent),
    name: intent,
    component: INTENT_VIEWS[intent],
  })),
  {
    // A URL the contract does not describe is an entry error, not a redirect:
    // bouncing a customer to another surface would hide the misdirected link.
    // `App` renders the error surface for any failed parse, whatever route
    // matched; this record keeps the table total so the router stays quiet.
    path: '/:pathMatch(.*)*',
    name: 'entry-error',
    component: EntryErrorView,
  },
]

const HANDOFF_ENTRY = { product: 'comfyui', return_to: 'platform_billing' }

function handoffJourney({
  correlation_id: id,
}: LocationQuery): Record<string, string> {
  return typeof id === 'string' && isContractIdentifier(id)
    ? { correlation_id: id }
    : {}
}

function handoffEntryPath(
  intent: BillingIntent,
  arrival: LocationQuery,
  extra: Record<string, string> = {},
): string {
  const query = new URLSearchParams({
    ...HANDOFF_ENTRY,
    ...extra,
    ...handoffJourney(arrival),
  })
  return `${billingIntentPath(intent)}?${query}`
}

function handoffAmount(amount: LocationQuery[string] | undefined): string {
  if (amount === undefined) return String(ADD_CREDITS_DEFAULT_CENTS)
  return typeof amount === 'string' ? amount : ''
}

function handoffPlanChoice(
  plan: LocationQuery[string] | undefined,
  stop: LocationQuery[string] | undefined,
): Record<string, string> | undefined {
  if (typeof plan !== 'string' || plan === '') return undefined
  if (stop === undefined) return { plan }
  return { plan, team_credit_stop_id: typeof stop === 'string' ? stop : '' }
}

const HANDOFF_AUTO_TOP_UP_PARAMS = [
  'auto_top_up_threshold_credits',
  'auto_top_up_target_credits',
  'auto_top_up_monthly_budget_cents',
] as const

function handoffAutoTopUp(query: LocationQuery): Record<string, string> {
  return Object.fromEntries(
    HANDOFF_AUTO_TOP_UP_PARAMS.flatMap((param) =>
      param in query
        ? [[param, typeof query[param] === 'string' ? query[param] : '']]
        : [],
    ),
  )
}

function handoffLanding(query: LocationQuery): string {
  const { intent, amount_cents: amount } = query
  if (intent === 'subscription') return handoffEntryPath('subscription', query)
  if (intent === 'checkout') {
    const choice = handoffPlanChoice(query.plan, query.team_credit_stop_id)
    if (!choice) return APP_ENTRY_PATH
    const operationId = query[ENTRY_PARAM_OPERATION]
    if (typeof operationId === 'string' && isContractIdentifier(operationId))
      choice[ENTRY_PARAM_OPERATION] = operationId
    return handoffEntryPath('checkout', query, choice)
  }
  if (intent !== 'top-up') return APP_ENTRY_PATH
  return handoffEntryPath('top-up', query, {
    amount_cents: handoffAmount(amount),
    ...handoffAutoTopUp(query),
  })
}

const isPlanlessCheckout = (entry: BillingEntry) =>
  entry.intent === 'checkout' && entry.plan === undefined

/**
 * Only a tab already signed in when the link is routed can keep a planless
 * checkout, and only on its customer's full-page flag. Anyone else is sent
 * back synchronously, without waiting on sign-in or asking for the flag.
 */
function fullPageKeepsPlanless(): false | Promise<boolean> {
  if (billingWebLivePhase.value !== 'authenticated') return false
  return awaitCheckoutUiVariant().then((variant) => variant === 'full_page')
}

/** A link read from the URL, and whether its checkout `return_to` was replaced to read it. */
interface Arrival {
  readonly entry: BillingEntry
  readonly returnRewritten: boolean
}

interface HostDestination {
  readonly href: string | undefined
  readonly to: WebEntryBounceTarget
}

/** Echoes the host's own workspace back, leaving this tab's binding alone. */
function returnHref(
  target: ReturnTarget,
  entry: BillingEntry,
): string | undefined {
  return buildBillingWebReturnUrl({
    target,
    workspace: entry.workspaceId,
  })?.href
}

const CHECKOUT_PATH = billingIntentPath('checkout')
const CHECKOUT_FALLBACK_RETURN: ReturnTarget = 'platform_billing'

const linkUrl = (fullPath: string) =>
  new URL(fullPath, 'https://billing.invalid')

function followsLinkReturn(url: URL): boolean {
  const target = url.searchParams.get('return_to')
  return (
    target !== null &&
    resolveReturnTarget(target, BILLING_WEB_ENV) !== undefined
  )
}

function withCheckoutReturn(fullPath: string): string {
  const url = linkUrl(fullPath)
  if (url.pathname !== CHECKOUT_PATH || followsLinkReturn(url)) return fullPath
  url.searchParams.set('return_to', CHECKOUT_FALLBACK_RETURN)
  return `${url.pathname}${url.search}`
}

function planPicker(
  entry: BillingEntry,
  followsReturn: boolean,
): HostDestination {
  if (entry.product !== 'platform')
    return {
      href: platformPlansUrl(entry, entry.workspaceId),
      to: 'pricing_table',
    }
  const to = followsReturn ? entry.returnTo : 'platform_billing'
  return { href: returnHref(to, entry), to }
}

function leaveForHost(href: string): void {
  window.location.replace(href)
}

/**
 * Billing is never public beyond its `public` return pages, which read
 * neither the entry nor the session: every other route but the sign-in page
 * needs a live workspace session, and `pending` is not one — a restored identity that
 * mints afterwards is carried back by the sign-in page's own redirect.
 *
 * The entry is read before the guard runs, so a link we cannot read explains
 * itself even to a visitor the guard turns away: that failure is the link's,
 * and signing in would not repair it. The sign-in page is the one route that
 * leaves the entry alone, because it is where that visitor was sent. The app's
 * own entry path carries no product request and clears what a previous link
 * left behind. A link that still needs a plan chosen goes where one is picked
 * before any session is asked for, unless the full-page flag of a tab that is
 * already signed in keeps a planless checkout to explain it; with nowhere to
 * go back to, it is an entry error. The phase is read on every route, sign-in
 * included, because it is what settles which sign-in this page load runs on.
 */
export function createBillingRouter(
  history: RouterHistory = createWebHistory(import.meta.env.BASE_URL),
  readPhase: () =>
    | BillingWebSessionPhase
    | Promise<BillingWebSessionPhase> = billingWebPhase,
  onEntryWorkspace: (workspaceId: string) => void = onBillingWebEntryWorkspace,
  leave: (href: string) => void = leaveForHost,
) {
  const router = createRouter({ history, routes })
  if (onPreview()) {
    router.addRoute({
      name: 'c16-reload',
      path: c16Path,
      component: () => import('@/c16/C16Route.vue'),
    })
  }
  let latestNavigation = 0

  function recordUnknownReturn(): boolean {
    reportEntryRejected('UNKNOWN_RETURN_TARGET')
    recordBillingEntry({ status: 'error', code: 'UNKNOWN_RETURN_TARGET' })
    return true
  }

  /** False once the link has left this tab for its host. */
  function sendToHost(
    { href, to }: HostDestination,
    reason: WebEntryBounceReason,
  ): boolean {
    if (href === undefined) return recordUnknownReturn()
    reportEntryBounced({ reason, to })
    leave(href)
    return false
  }

  function admitEntry({ entry, returnRewritten }: Arrival): boolean {
    recordBillingEntry({ status: 'ok', entry })
    reportEntryReceived(entry)
    if (returnRewritten)
      reportEntryBounced({
        reason: 'return_target_rewritten',
        to: entry.returnTo,
      })
    if (entry.workspaceId !== undefined && handoffTab.value === undefined)
      onEntryWorkspace(entry.workspaceId)
    return true
  }

  /**
   * The tab stays unbound to the link's workspace until the flag answers, and
   * an answer that arrives after a newer navigation started acts on nothing.
   */
  function readPlanless(
    arrival: Arrival,
    pickPlanAt: HostDestination,
  ): boolean | Promise<boolean> {
    const kept = fullPageKeepsPlanless()
    if (kept === false) return sendToHost(pickPlanAt, 'planless_checkout')
    const navigation = latestNavigation
    return kept.then((full) => {
      if (navigation !== latestNavigation) return false
      return full
        ? admitEntry(arrival)
        : sendToHost(pickPlanAt, 'planless_checkout')
    })
  }

  function readEntry(fullPath: string): boolean | Promise<boolean> {
    const readable = withCheckoutReturn(fullPath)
    const result = parseBillingEntry(readable)
    if (result.status === 'error') {
      reportEntryRejected(result.code)
      recordBillingEntry(result)
      return true
    }
    const { entry } = result
    if (entry.intent === 'pricing')
      return sendToHost(
        { href: returnHref(entry.returnTo, entry), to: entry.returnTo },
        'pricing_link',
      )
    const arrival = { entry, returnRewritten: readable !== fullPath }
    if (isPlanlessCheckout(entry))
      return readPlanless(
        arrival,
        planPicker(entry, followsLinkReturn(linkUrl(fullPath))),
      )
    return admitEntry(arrival)
  }

  async function guardHandoffTab(to: {
    path: string
    fullPath: string
    query: LocationQuery
  }): Promise<boolean | string> {
    const authenticated = (await readPhase()) === 'authenticated'
    if (isHandoffPath(to.path)) {
      recordBillingEntry(undefined)
      return authenticated ? handoffLanding(to.query) : true
    }
    if (to.path === SIGN_IN_PATH) return HANDOFF_PATH
    if (to.path === APP_ENTRY_PATH) recordBillingEntry(undefined)
    else if (!(await readEntry(to.fullPath))) return false
    return authenticated || HANDOFF_PATH
  }

  async function requireSession(path: string, fullPath: string) {
    const phase = await readPhase()
    if (path === SIGN_IN_PATH || phase === 'authenticated') return true
    return { path: SIGN_IN_PATH, query: { returnTo: fullPath } }
  }

  function ownerEntryAllowed(fullPath: string) {
    return onPreview() && fullPath === c16Path && handoffTab.value === undefined
  }

  router.beforeEach(async (to) => {
    latestNavigation += 1
    if (to.meta.public) {
      recordBillingEntry(undefined)
      return true
    }
    const ownerRoute = to.name === 'c16-reload'
    if (ownerRoute && !ownerEntryAllowed(to.fullPath)) return APP_ENTRY_PATH
    if (handoffTab.value !== undefined) return guardHandoffTab(to)
    if (ownerRoute || to.path === APP_ENTRY_PATH) recordBillingEntry(undefined)
    else if (to.path !== SIGN_IN_PATH && !(await readEntry(to.fullPath)))
      return false
    return requireSession(to.path, to.fullPath)
  })

  return router
}
