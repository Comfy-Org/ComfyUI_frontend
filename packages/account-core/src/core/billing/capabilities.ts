/**
 * The capabilities read: a server-authoritative answer to "what may this actor
 * be offered for this workspace", cached per scope.
 *
 * The SDK never derives a capability. It decodes what the server resolved and
 * caches it under the scope it was resolved for, so no entitlement rule is
 * reimplemented here and none can drift from the backend's.
 *
 * Freshness is pull-based on purpose: a snapshot carries the instant it stops
 * being fresh, and a caller learns it is stale by asking. The production
 * composable's timer, its visibility gating, and its retry backoff are all
 * push concerns that need a document and a scheduler, so they belong to the
 * view package that has both — not to a framework-free core.
 */
import {
  zAutoTopUpMemberView,
  zBillingCapabilities,
  zBillingCapabilitiesResponse,
  zBillingCapabilityRolloutDefaults,
  zBillingCapabilityScope
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import type { BillingResult, BillingTransport } from './billingContracts'
import type { BillingScope, BillingScopeSource } from './billingScope'
import { sameBillingScope } from './billingScope'
import type { CapabilityDenials } from './capabilityDenials'
import { decodeCapabilityDenials } from './capabilityDenials'
import { createScopedReader } from './scopedReader'
import type { ValidatedBillingResponse } from './sharedRead'
import { wireCents } from './wireCents'

export const CAPABILITIES_ROUTE = '/billing/capabilities'

/** Production's own budget for this read (`workspaceApi.getBillingCapabilities`). */
const CAPABILITIES_TIMEOUT_MS = 10_000

/**
 * A remaining lifetime below the floor means the client clock disagrees with
 * the server's, so `expires_at` cannot pace anything and the fixed interval is
 * used instead. The ceiling bounds the opposite skew, where a lagging clock
 * reads `expires_at` as far in the future. Both bounds, and the fallback, are
 * the production composable's.
 */
const MIN_FRESH_MS = 5_000
const MAX_FRESH_MS = 60 * 60 * 1000
const FALLBACK_FRESH_MS = 60_000

export const CAPABILITY_REVISION_HEADER = 'X-Capability-Revision'

const BillingCapabilitiesSchema = zBillingCapabilities.extend({
  can_view_projects_owner_notice: z.boolean().optional()
})

export type BillingCapabilities = z.infer<typeof BillingCapabilitiesSchema>
export type CapabilityRolloutDefaults = z.infer<
  typeof zBillingCapabilityRolloutDefaults
>

/**
 * The generated contract minus `denied_reasons`, which is decoded separately
 * and leniently. `revision` is read as a number rather than the generated
 * bigint: the server bounds it to the JavaScript-safe range precisely so
 * clients can compare it as one.
 */
const CapabilitiesBodySchema = z.object({
  auto_top_up_enabled:
    zBillingCapabilitiesResponse.shape.auto_top_up_enabled.optional(),
  auto_top_up_member_view: zAutoTopUpMemberView
    .extend({
      target_credits: wireCents.nullable(),
      threshold_credits: wireCents.nullable()
    })
    .optional()
    .catch(undefined),
  auto_top_up_setup: zBillingCapabilitiesResponse.shape.auto_top_up_setup,
  billing_notice_audience:
    zBillingCapabilitiesResponse.shape.billing_notice_audience,
  billing_web_checkout_ui:
    zBillingCapabilitiesResponse.shape.billing_web_checkout_ui
      .optional()
      .catch(undefined),
  billing_web_topup_hosted_methods:
    zBillingCapabilitiesResponse.shape.billing_web_topup_hosted_methods
      .optional()
      .catch(undefined),
  cancel_takes_effect_immediately:
    zBillingCapabilitiesResponse.shape.cancel_takes_effect_immediately,
  capabilities: BillingCapabilitiesSchema,
  ending_notice_starts_at:
    zBillingCapabilitiesResponse.shape.ending_notice_starts_at,
  expires_at: z.string(),
  has_parked_billing_operation:
    zBillingCapabilitiesResponse.shape.has_parked_billing_operation,
  payment_recovery_available:
    zBillingCapabilitiesResponse.shape.payment_recovery_available,
  plan_kind: zBillingCapabilitiesResponse.shape.plan_kind,
  resolved_for: zBillingCapabilityScope,
  revision: z.number(),
  rollout_defaults_applied: zBillingCapabilityRolloutDefaults
})

type CapabilitiesBody = z.infer<typeof CapabilitiesBodySchema>

export type CapabilityScope = BillingScope

export interface CapabilitiesSnapshot {
  readonly capabilities: BillingCapabilities
  /**
   * Present only for a capability the server refused and explained. An absent
   * key never implies the capability was granted — read `capabilities`.
   */
  readonly denials: CapabilityDenials
  /**
   * As received. Absent when the server omits it: unknown, not a refusal.
   */
  readonly autoTopUpEnabled?: boolean
  /** As received. Absent when the server omits or hides it. */
  readonly autoTopUpMemberView?: CapabilitiesBody['auto_top_up_member_view']
  readonly autoTopUpSetup?: z.infer<
    typeof zBillingCapabilitiesResponse.shape.auto_top_up_setup
  >
  readonly billingNoticeAudience?: CapabilitiesBody['billing_notice_audience']
  /** As received. Absent when the server omits it or sends an unknown variant. */
  readonly billingWebCheckoutUi?: CapabilitiesBody['billing_web_checkout_ui']
  readonly billingWebTopupHostedMethods?: boolean
  /** As received. Absent when the server omits it: unknown, never false. */
  readonly cancelTakesEffectImmediately?: boolean
  readonly endingNoticeStartsAt?: string
  readonly hasParkedBillingOperation?: boolean
  readonly paymentRecoveryAvailable?: boolean
  readonly planKind?: z.infer<
    typeof zBillingCapabilitiesResponse.shape.plan_kind
  >
  /** True values are rollout guidance, not evidence a write will succeed. */
  readonly rolloutDefaultsApplied: CapabilityRolloutDefaults
  readonly revision: number
  readonly scope: CapabilityScope
  /** ms since epoch, after which `read` refetches rather than serving this. */
  readonly freshUntil: number
}

export interface CapabilitiesReadOptions {
  readonly signal?: AbortSignal
  /** Bypasses a fresh cached snapshot; still joins an in-flight read. */
  readonly forceRefresh?: boolean
}

export interface CapabilitiesReader {
  read: (
    options?: CapabilitiesReadOptions
  ) => Promise<BillingResult<CapabilitiesSnapshot>>
  /** The cached snapshot for the current scope, fresh or not. */
  getSnapshot: () => CapabilitiesSnapshot | undefined
  /**
   * Marks the cache stale for a revision a **mutation** reported. A read's own
   * revision must never be fed back here: the capabilities response echoes the
   * header it was built with, so republishing it would mark that read stale and
   * refetch forever.
   */
  invalidate: (revision?: number) => void
  /** Detaches the scope subscription. */
  dispose: () => void
}

export interface CapabilitiesReaderOptions {
  readonly transport: BillingTransport
  /** Where the core learns which user, workspace, and role it runs as. */
  readonly scopeSource: BillingScopeSource
  readonly now?: () => number
}

/**
 * Reads the revision a mutation reported. Absent whenever CORS is bypassed
 * (local desktop origins), so a missing header is "nothing reported" rather
 * than a reason to invalidate.
 */
export function readCapabilityRevision(
  header: (name: string) => string | null
): number | undefined {
  const raw = header(CAPABILITY_REVISION_HEADER)
  if (raw === null) return undefined
  const revision = Number(raw)
  return Number.isSafeInteger(revision) && revision > 0 ? revision : undefined
}

function freshUntilFrom(expiresAt: string, now: number): number {
  // Date.parse yields NaN on an unparseable value; NaN fails the comparison
  // and lands on the fixed interval, which is the intended branch.
  const remaining = Date.parse(expiresAt) - now
  if (remaining >= MIN_FRESH_MS) {
    return now + Math.min(remaining, MAX_FRESH_MS)
  }
  return now + FALLBACK_FRESH_MS
}

function freshSnapshot(
  snapshot: CapabilitiesSnapshot | undefined,
  scope: CapabilityScope,
  forceRefresh: boolean,
  now: number
): CapabilitiesSnapshot | undefined {
  if (forceRefresh || snapshot === undefined) return undefined
  if (!sameBillingScope(snapshot.scope, scope)) return undefined
  return snapshot.freshUntil > now ? snapshot : undefined
}

function snapshotAfterInvalidation(
  snapshot: CapabilitiesSnapshot,
  invalidated: boolean
): CapabilitiesSnapshot {
  return invalidated ? { ...snapshot, freshUntil: 0 } : snapshot
}

export function createCapabilitiesReader(
  options: CapabilitiesReaderOptions
): CapabilitiesReader {
  const { transport, scopeSource, now = Date.now } = options

  function projectCapabilities(
    response: ValidatedBillingResponse<CapabilitiesBody>,
    scope: CapabilityScope
  ): BillingResult<CapabilitiesSnapshot> {
    const { data, body, httpStatus } = response

    if (data.resolved_for.workspace_id !== scope.workspaceId) {
      return { status: 'error', code: 'REQUEST_FAILED', httpStatus }
    }

    const denials = decodeCapabilityDenials(
      (body as { denied_reasons?: unknown }).denied_reasons
    )

    return {
      status: 'ok',
      value: {
        autoTopUpEnabled: data.auto_top_up_enabled,
        autoTopUpMemberView: data.auto_top_up_member_view,
        autoTopUpSetup: data.auto_top_up_setup,
        billingNoticeAudience: data.billing_notice_audience,
        billingWebCheckoutUi: data.billing_web_checkout_ui,
        billingWebTopupHostedMethods: data.billing_web_topup_hosted_methods,
        cancelTakesEffectImmediately: data.cancel_takes_effect_immediately,
        capabilities: data.capabilities,
        denials,
        endingNoticeStartsAt: data.ending_notice_starts_at,
        hasParkedBillingOperation: data.has_parked_billing_operation,
        paymentRecoveryAvailable: data.payment_recovery_available,
        planKind: data.plan_kind,
        rolloutDefaultsApplied: data.rollout_defaults_applied,
        revision: data.revision,
        scope,
        freshUntil: freshUntilFrom(data.expires_at, now())
      }
    }
  }

  const reader = createScopedReader<
    CapabilitiesBody,
    CapabilitiesSnapshot,
    CapabilitiesReadOptions
  >({
    transport,
    scopeSource,
    route: CAPABILITIES_ROUTE,
    parse: (body) => CapabilitiesBodySchema.safeParse(body),
    timeoutMs: () => CAPABILITIES_TIMEOUT_MS,
    cached: (snapshot, scope, readOptions) =>
      freshSnapshot(snapshot, scope, readOptions?.forceRefresh === true, now()),
    project: projectCapabilities,
    // A mutation committed while this read was in flight, and the revision the
    // read returns cannot rule out having missed it: the server mints that
    // number when it serializes, not when it read. The value is still the best
    // available, so it is published — as already stale, so the next read
    // refetches instead of serving it.
    publish: snapshotAfterInvalidation
  })

  return {
    read: reader.read,
    getSnapshot: reader.getSnapshot,
    invalidate: (revision?: number) => {
      reader.fenceInFlight()
      const snapshot = reader.getSnapshot()
      if (snapshot === undefined) return
      if (revision !== undefined && snapshot.revision === revision) return
      reader.setSnapshot({ ...snapshot, freshUntil: 0 })
    },
    dispose: reader.dispose
  }
}
