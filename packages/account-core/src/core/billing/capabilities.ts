import {
  zAutoTopUpMemberView,
  zBillingCapabilities,
  zBillingCapabilitiesResponse,
  zBillingCapabilityRolloutDefaults,
  zBillingCapabilityScope,
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import type { BillingResult, BillingTransport } from './billingContracts'
import type { BillingScope, BillingScopeSource } from './billingScope'
import { sameBillingScope } from './billingScope'
import type { CapabilityDenials } from './capabilityDenials'
import { decodeCapabilityDenials } from './capabilityDenials'
import type { ScopedReadOptions } from './scopedReader'
import { createScopedReader } from './scopedReader'
import type { ValidatedBillingResponse } from './sharedRead'
import { wireCents } from './wireCents'

export const CAPABILITIES_ROUTE = '/billing/capabilities'

const CAPABILITIES_TIMEOUT_MS = 10_000

const MIN_FRESH_MS = 5_000
const MAX_FRESH_MS = 60 * 60 * 1000
const FALLBACK_FRESH_MS = 60_000

export const CAPABILITY_REVISION_HEADER = 'X-Capability-Revision'

export type BillingCapabilities = z.infer<typeof zBillingCapabilities>
export type CapabilityRolloutDefaults = z.infer<
  typeof zBillingCapabilityRolloutDefaults
>

const CapabilitiesBodySchema = z.object({
  auto_top_up_enabled:
    zBillingCapabilitiesResponse.shape.auto_top_up_enabled.optional(),
  auto_top_up_member_view: zAutoTopUpMemberView
    .extend({
      target_credits: wireCents.nullable(),
      threshold_credits: wireCents.nullable(),
    })
    .optional()
    .catch(undefined),
  auto_top_up_setup: zBillingCapabilitiesResponse.shape.auto_top_up_setup,
  billing_notice_audience:
    zBillingCapabilitiesResponse.shape.billing_notice_audience
      .optional()
      .catch(undefined),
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
  capabilities: zBillingCapabilities,
  ending_notice_starts_at:
    zBillingCapabilitiesResponse.shape.ending_notice_starts_at,
  expires_at: z.string(),
  has_parked_billing_operation:
    zBillingCapabilitiesResponse.shape.has_parked_billing_operation,
  has_resumable_held_jobs:
    zBillingCapabilitiesResponse.shape.has_resumable_held_jobs,
  payment_recovery_available:
    zBillingCapabilitiesResponse.shape.payment_recovery_available,
  plan_kind: zBillingCapabilitiesResponse.shape.plan_kind,
  resolved_for: zBillingCapabilityScope,
  revision: z.number(),
  rollout_defaults_applied: zBillingCapabilityRolloutDefaults,
})

type CapabilitiesBody = z.infer<typeof CapabilitiesBodySchema>

export type CapabilityScope = BillingScope

export interface CapabilitiesSnapshot {
  readonly capabilities: BillingCapabilities
  readonly denials: CapabilityDenials
  readonly autoTopUpEnabled?: boolean
  readonly autoTopUpMemberView?: CapabilitiesBody['auto_top_up_member_view']
  readonly autoTopUpSetup?: z.infer<
    typeof zBillingCapabilitiesResponse.shape.auto_top_up_setup
  >
  readonly billingNoticeAudience?: CapabilitiesBody['billing_notice_audience']
  readonly billingWebCheckoutUi?: CapabilitiesBody['billing_web_checkout_ui']
  readonly billingWebTopupHostedMethods?: boolean
  readonly cancelTakesEffectImmediately?: boolean
  readonly endingNoticeStartsAt?: string
  readonly hasParkedBillingOperation?: boolean
  readonly hasResumableHeldJobs?: boolean
  readonly paymentRecoveryAvailable?: boolean
  readonly planKind?: z.infer<
    typeof zBillingCapabilitiesResponse.shape.plan_kind
  >
  readonly rolloutDefaultsApplied: CapabilityRolloutDefaults
  readonly revision: number
  readonly scope: CapabilityScope
  readonly freshUntil: number
}

export type CapabilitiesReadOptions = ScopedReadOptions

export interface CapabilitiesReader {
  read: (
    options?: CapabilitiesReadOptions,
  ) => Promise<BillingResult<CapabilitiesSnapshot>>
  getSnapshot: () => CapabilitiesSnapshot | undefined
  invalidate: (revision?: number) => void
  dispose: () => void
}

export interface CapabilitiesReaderOptions {
  readonly transport: BillingTransport
  readonly scopeSource: BillingScopeSource
  readonly now?: () => number
}

export function readCapabilityRevision(
  header: (name: string) => string | null,
): number | undefined {
  const raw = header(CAPABILITY_REVISION_HEADER)
  if (raw === null) return undefined
  const revision = Number(raw)
  return Number.isSafeInteger(revision) && revision > 0 ? revision : undefined
}

function freshUntilFrom(expiresAt: string, now: number): number {
  const remaining = Date.parse(expiresAt) - now
  if (remaining >= MIN_FRESH_MS) {
    return now + Math.min(remaining, MAX_FRESH_MS)
  }
  return now + FALLBACK_FRESH_MS
}

function freshSnapshot(
  snapshot: CapabilitiesSnapshot | undefined,
  scope: CapabilityScope,
  now: number,
): CapabilitiesSnapshot | undefined {
  if (snapshot === undefined) return undefined
  if (!sameBillingScope(snapshot.scope, scope)) return undefined
  return snapshot.freshUntil > now ? snapshot : undefined
}

function snapshotAfterInvalidation(
  snapshot: CapabilitiesSnapshot,
  invalidated: boolean,
): CapabilitiesSnapshot {
  return invalidated ? { ...snapshot, freshUntil: 0 } : snapshot
}

export function createCapabilitiesReader(
  options: CapabilitiesReaderOptions,
): CapabilitiesReader {
  const { transport, scopeSource, now = Date.now } = options

  function projectCapabilities(
    response: ValidatedBillingResponse<CapabilitiesBody>,
    scope: CapabilityScope,
  ): BillingResult<CapabilitiesSnapshot> {
    const { data, body, httpStatus } = response

    if (data.resolved_for.workspace_id !== scope.workspaceId) {
      return { status: 'error', code: 'REQUEST_FAILED', httpStatus }
    }

    const denials = decodeCapabilityDenials(
      (body as { denied_reasons?: unknown }).denied_reasons,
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
        hasResumableHeldJobs: data.has_resumable_held_jobs,
        paymentRecoveryAvailable: data.payment_recovery_available,
        planKind: data.plan_kind,
        rolloutDefaultsApplied: data.rollout_defaults_applied,
        revision: data.revision,
        scope,
        freshUntil: freshUntilFrom(data.expires_at, now()),
      },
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
    cached: (snapshot, scope) => freshSnapshot(snapshot, scope, now()),
    project: projectCapabilities,
    publish: snapshotAfterInvalidation,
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
    dispose: reader.dispose,
  }
}
