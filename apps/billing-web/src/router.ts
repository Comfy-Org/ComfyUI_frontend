import type { Component } from 'vue'
import type { LocationQuery, RouterHistory, RouteRecordRaw } from 'vue-router'
import { createRouter, createWebHistory } from 'vue-router'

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
  buildReturnUrl,
  isContractIdentifier,
  parseBillingEntry,
  resolveReturnTarget,
} from '@comfyorg/billing-contract'

import { platformPlansUrl } from '@/checkout/platformLinks'
import { TOPUP_RETURN_PATH } from '@/checkout/topupRequest'
import { awaitCheckoutUiVariant } from '@/config/checkoutUi'
import { BILLING_WEB_ENV } from '@/config/env'
import { recordBillingEntry } from '@/entry/billingEntry'
import { HANDOFF_PATH, handoffTab, isHandoffPath } from '@/handoff/handoffTab'
import type { BillingWebSessionPhase } from '@/session/sessionPhase'
import {
  billingWebLivePhase,
  billingWebPhase,
  onBillingWebEntryWorkspace,
} from '@/session/billingWebAuth'
import {
  reportEntryBounced,
  reportEntryReceived,
  reportEntryRejected,
} from '@/telemetry/webEntryTelemetry'
import BillingHomeView from '@/views/BillingHomeView.vue'
import CheckoutRouteView from '@/views/CheckoutRouteView.vue'
import TopupReturnView from '@/views/TopupReturnView.vue'
import EntryErrorView from '@/views/EntryErrorView.vue'
import HandoffEndedView from '@/views/HandoffEndedView.vue'
import InvoicesView from '@/views/InvoicesView.vue'
import PaymentMethodsView from '@/views/PaymentMethodsView.vue'
import ResultView from '@/views/ResultView.vue'
import SignInView from '@/views/SignInView.vue'
import SubscriptionView from '@/views/SubscriptionView.vue'
import TopupRouteView from '@/views/TopupRouteView.vue'

const APP_ENTRY_PATH = '/'

export const SIGN_IN_PATH = '/sign-in'

export { TOPUP_RETURN_PATH }

declare module 'vue-router' {
  interface RouteMeta {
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
    path: '/:pathMatch(.*)*',
    name: 'entry-error',
    component: EntryErrorView,
  },
]

const HANDOFF_ENTRY = { product: 'comfyui', return_to: 'platform_billing' }

function handoffEntryPath(
  intent: BillingIntent,
  extra: Record<string, string> = {},
): string {
  const query = new URLSearchParams({ ...HANDOFF_ENTRY, ...extra })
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
  if (intent === 'subscription') return handoffEntryPath('subscription')
  if (intent === 'checkout') {
    const choice = handoffPlanChoice(query.plan, query.team_credit_stop_id)
    if (!choice) return APP_ENTRY_PATH
    const operationId = query[ENTRY_PARAM_OPERATION]
    if (typeof operationId === 'string' && isContractIdentifier(operationId))
      choice[ENTRY_PARAM_OPERATION] = operationId
    return handoffEntryPath('checkout', choice)
  }
  if (intent !== 'top-up') return APP_ENTRY_PATH
  return handoffEntryPath('top-up', {
    amount_cents: handoffAmount(amount),
    ...handoffAutoTopUp(query),
  })
}

const isPlanlessCheckout = (entry: BillingEntry) =>
  entry.intent === 'checkout' && entry.plan === undefined

function fullPageKeepsPlanless(): false | Promise<boolean> {
  if (billingWebLivePhase.value !== 'authenticated') return false
  return awaitCheckoutUiVariant().then((variant) => variant === 'full_page')
}

interface Arrival {
  readonly entry: BillingEntry
  readonly returnRewritten: boolean
}

interface HostDestination {
  readonly href: string | undefined
  readonly to: WebEntryBounceTarget
}

function returnHref(
  target: ReturnTarget,
  entry: BillingEntry,
): string | undefined {
  return buildReturnUrl({
    target,
    environment: BILLING_WEB_ENV,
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

export function createBillingRouter(
  history: RouterHistory = createWebHistory(import.meta.env.BASE_URL),
  readPhase: () =>
    | BillingWebSessionPhase
    | Promise<BillingWebSessionPhase> = billingWebPhase,
  onEntryWorkspace: (workspaceId: string) => void = onBillingWebEntryWorkspace,
  leave: (href: string) => void = leaveForHost,
) {
  const router = createRouter({ history, routes })
  let latestNavigation = 0

  function recordUnknownReturn(): boolean {
    reportEntryRejected('UNKNOWN_RETURN_TARGET')
    recordBillingEntry({ status: 'error', code: 'UNKNOWN_RETURN_TARGET' })
    return true
  }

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

  router.beforeEach(async (to) => {
    latestNavigation += 1
    if (to.meta.public) {
      recordBillingEntry(undefined)
      return true
    }
    if (handoffTab.value !== undefined) return guardHandoffTab(to)
    if (to.path === APP_ENTRY_PATH) recordBillingEntry(undefined)
    else if (to.path !== SIGN_IN_PATH && !(await readEntry(to.fullPath)))
      return false
    const phase = await readPhase()
    if (to.path === SIGN_IN_PATH || phase === 'authenticated') return true
    return { path: SIGN_IN_PATH, query: { returnTo: to.fullPath } }
  })

  return router
}
