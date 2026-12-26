/**
 * One answer per user per tab, failures included: a checkout view captures
 * it once, and a remount (a workspace switch) must settle to the same answer
 * rather than risk showing the customer the other checkout.
 */
import type { BillingPromotion } from '@comfyorg/ingest-types'
import { zBillingPromotion } from '@comfyorg/ingest-types/zod'

import { CLOUD_BASE_URL } from '@/config/env'
import type { HandoffSession } from '@/handoff/handoffTab'
import { handoffTab } from '@/handoff/handoffTab'
import { billingWebSessionClient } from '@/session/billingWebSession'

export type CheckoutUiVariant = 'embedded' | 'full_page'

export type CheckoutUiState =
  | { readonly phase: 'resolving' }
  | { readonly phase: 'settled'; readonly variant: CheckoutUiVariant }

const FLAG_KEY = 'billing_web_checkout_ui'
const FAIL_CLOSED: CheckoutUiVariant = 'embedded'
const FLAG_FETCH_TIMEOUT_MS = 4000

/** The shared web session's signed-in user and a cookie read of a Cloud URL. */
export interface WebSessionCloudRead {
  readonly uid: string
  readonly read: (
    url: string,
    init: RequestInit,
  ) => Promise<Response | undefined>
}

let webSessionCloudRead: () => WebSessionCloudRead | undefined = () => undefined

/** Set by the auth module, which decides whether this tab is on the web session. */
export function provideWebSessionCloudRead(
  source: () => WebSessionCloudRead | undefined,
): void {
  webSessionCloudRead = source
}

let handoffCheckoutUiRead: () => Promise<CheckoutUiVariant | undefined> = () =>
  Promise.resolve(undefined)

/** Set by the auth module: a handoff tab's read of the variant from billing capabilities. */
export function provideHandoffCheckoutUiRead(
  read: () => Promise<CheckoutUiVariant | undefined>,
): void {
  handoffCheckoutUiRead = read
}

let handoffTopupHostedMethodsRead: () => Promise<boolean | undefined> = () =>
  Promise.resolve(undefined)

export function provideHandoffTopupHostedMethodsRead(
  read: () => Promise<boolean | undefined>,
): void {
  handoffTopupHostedMethodsRead = read
}

let handoffTopupHostedMethods:
  | { readonly session: HandoffSession; readonly decision: Promise<boolean> }
  | undefined
let handoffVariant: Promise<CheckoutUiVariant> | undefined

function awaitHandoffCheckoutUi(): Promise<CheckoutUiVariant> {
  handoffVariant ??= handoffCheckoutUiRead().then(
    (variant) => variant ?? FAIL_CLOSED,
    () => FAIL_CLOSED,
  )
  return handoffVariant
}

/** `settled` is terminal, so a mounted checkout can never become the other one. */
export function settleCheckoutUi(
  state: CheckoutUiState,
  variant: CheckoutUiVariant,
): CheckoutUiState {
  return state.phase === 'settled' ? state : { phase: 'settled', variant }
}

function parseCheckoutUiVariant(value: unknown): CheckoutUiVariant | undefined {
  return value === 'embedded' || value === 'full_page' ? value : undefined
}

function parseBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function readDevOverride<T>(
  key: string,
  parse: (value: unknown) => T | undefined,
): T | undefined {
  if (!import.meta.env.DEV || typeof localStorage === 'undefined')
    return undefined
  let raw: string | null
  try {
    raw = localStorage.getItem(`ff:${key}`)
  } catch {
    return undefined
  }
  if (raw === null) return undefined
  try {
    return parse(JSON.parse(raw))
  } catch {
    console.warn(`[ff] Invalid JSON for override "${key}":`, raw)
    return undefined
  }
}

const FEATURES_URL = `${CLOUD_BASE_URL}/api/features`

type CloudFeatures = Readonly<Record<string, unknown>>

async function featuresOf(
  response: Response | undefined,
): Promise<CloudFeatures | undefined> {
  if (!response?.ok) return undefined
  const body: unknown = await response.json()
  if (typeof body !== 'object' || body === null) return undefined
  return { ...body }
}

/**
 * Pinned to the workspace the session already holds: a target-less
 * `ensureFresh` would mint for the personal workspace and remount the view
 * under the customer.
 */
function readWithToken(workspaceId: string) {
  return async (signal: AbortSignal): Promise<Response | undefined> => {
    const minted = await billingWebSessionClient().ensureFresh(undefined, {
      workspaceId,
      signal,
      timeoutMs: FLAG_FETCH_TIMEOUT_MS,
    })
    if (minted?.status !== 'ok') return undefined
    return fetch(FEATURES_URL, {
      headers: { Authorization: `Bearer ${minted.session.token}` },
      cache: 'no-store',
      signal,
    })
  }
}

async function resolveFeatures(
  read: (signal: AbortSignal) => Promise<Response | undefined>,
): Promise<CloudFeatures | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FLAG_FETCH_TIMEOUT_MS)
  try {
    return await featuresOf(await read(controller.signal))
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

let memo:
  | {
      readonly uid: string
      readonly resolution: Promise<CloudFeatures | undefined>
    }
  | undefined

function awaitCloudFeatures(): Promise<CloudFeatures | undefined> {
  const onSession = webSessionCloudRead()
  if (onSession) {
    const { uid, read } = onSession
    if (memo?.uid !== uid)
      memo = {
        uid,
        resolution: resolveFeatures((signal) =>
          read(FEATURES_URL, { cache: 'no-store', signal }),
        ),
      }
    return memo.resolution
  }
  const snapshot = billingWebSessionClient().getSnapshot()
  if (snapshot.phase !== 'authenticated') return Promise.resolve(undefined)
  const { uid, workspace } = snapshot.session
  if (memo?.uid !== uid)
    memo = { uid, resolution: resolveFeatures(readWithToken(workspace.id)) }
  return memo.resolution
}

async function awaitFlag<T>(
  key: string,
  parse: (value: unknown) => T | undefined,
  failClosed: T,
): Promise<T> {
  if (handoffTab.value !== undefined) return failClosed
  const override = readDevOverride(key, parse)
  if (override !== undefined) return override
  const features = await awaitCloudFeatures()
  return parse(features?.[key]) ?? failClosed
}

/** Never rejects. An anonymous visitor is answered without memoizing, so a later signed-in mount still asks. */
export function awaitCheckoutUiVariant(): Promise<CheckoutUiVariant> {
  if (handoffTab.value !== undefined) return awaitHandoffCheckoutUi()
  return awaitFlag(FLAG_KEY, parseCheckoutUiVariant, FAIL_CLOSED)
}

/** Never rejects; `false` unless Cloud serves `unified_billing_settings: true`. */
export function awaitUnifiedBillingSettings(): Promise<boolean> {
  return awaitFlag('unified_billing_settings', parseBoolean, false)
}

/** Never rejects; `false` unless Cloud serves `billing_web_plan_change_card_choice: true`. */
export function awaitPlanChangeCardChoice(): Promise<boolean> {
  return awaitFlag('billing_web_plan_change_card_choice', parseBoolean, false)
}

/** Never rejects; `false` unless Cloud serves `billing_web_topup_hosted_methods: true`. */
export function awaitTopupHostedMethods(): Promise<boolean> {
  if (handoffTab.value !== undefined) {
    const state = handoffTab.value
    if (state.kind !== 'session') return Promise.resolve(false)
    const { session } = state
    if (handoffTopupHostedMethods?.session !== session) {
      handoffTopupHostedMethods = {
        session,
        decision: handoffTopupHostedMethodsRead().then(
          (allowed) =>
            handoffTab.value?.kind === 'session' &&
            handoffTab.value.session === session &&
            allowed === true,
          () => false,
        ),
      }
    }
    return handoffTopupHostedMethods.decision
  }
  return awaitFlag('billing_web_topup_hosted_methods', parseBoolean, false)
}

const PROMOTION_URL = `${CLOUD_BASE_URL}/api/billing/promotion`

export interface ServedPromotion {
  readonly promotionCode: NonNullable<BillingPromotion>['promotion_code']
  readonly autoApply: NonNullable<BillingPromotion>['auto_apply']
}

const zOffer = zBillingPromotion
  .unwrap()
  .pick({ promotion_code: true, auto_apply: true })

function parseServedPromotion(body: unknown): ServedPromotion | null {
  if (typeof body !== 'object' || body === null) return null
  const offer = zOffer.safeParse(Reflect.get(body, 'promotion'))
  if (!offer.success) return null
  const promotionCode = offer.data.promotion_code.trim()
  if (promotionCode === '') return null
  return { promotionCode, autoApply: offer.data.auto_apply }
}

/**
 * Never rejects; `null` unless Cloud serves a running promotion. The route is
 * anonymous, so it is read without a session. A handoff tab never auto-applies.
 */
export async function awaitServedPromotion(): Promise<ServedPromotion | null> {
  if (handoffTab.value !== undefined) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FLAG_FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(PROMOTION_URL, { signal: controller.signal })
    if (!response.ok) return null
    return parseServedPromotion(await response.json())
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Never rejects. Whether a top-up pays in the page with a saved or new card: a
 * handoff tab always does (it exists only under `local_billing_web`), any other
 * tab while Cloud serves `unified_billing_settings: true`.
 */
export function awaitInPageTopup(): Promise<boolean> {
  if (handoffTab.value !== undefined) return Promise.resolve(true)
  return awaitUnifiedBillingSettings()
}
