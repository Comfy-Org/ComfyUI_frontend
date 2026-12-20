import type {
  CheckoutAssignmentStatus,
  CheckoutEntryFlow,
  CheckoutEntrySource,
  CheckoutJourneyArm,
  CheckoutJourneyContext,
  CheckoutUiMode,
} from '@comfyorg/account-core/billing'
import {
  isBillingSource,
  isContractIdentifier,
} from '@comfyorg/billing-contract'

import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import { safeSessionStorage } from '@/base/storage/safeStorage'
import { paymentIntentSourceForJourneyEntry } from '@/platform/billing/utils/paymentIntentSource'

const CHECKOUT_JOURNEY_MAX_AGE_MS = 24 * 60 * 60 * 1000
const CHECKOUT_JOURNEY_STORAGE_KEY = 'comfy.checkout.journey'
const EMBEDDED_CHECKOUT_FLAG_KEY = 'embedded_checked_enabled'

const ENTRY_FLOWS = {
  initial_subscription: true,
  paid_upgrade: true,
  topup: true,
  other: true,
  unknown: true,
} satisfies Record<CheckoutEntryFlow, true>
const ENTRY_SOURCES = {
  pricing: true,
  deep_link: true,
  recovery: true,
  settings_billing: true,
  other: true,
  unknown: true,
  agent_paywall: true,
} satisfies Record<CheckoutEntrySource, true>

function isAllowlisted<T extends string>(
  allowlist: Record<T, true>,
  value: unknown,
): value is T {
  return typeof value === 'string' && Object.hasOwn(allowlist, value)
}

function toEntryFlow(value: unknown): CheckoutEntryFlow {
  return isAllowlisted(ENTRY_FLOWS, value) ? value : 'unknown'
}

function toEntrySource(value: unknown): CheckoutEntrySource {
  return isAllowlisted(ENTRY_SOURCES, value) ? value : 'unknown'
}

const PAYMENT_INTENT_ENTRY_SOURCES: Partial<
  Record<PaymentIntentSource, CheckoutEntrySource>
> = {
  agent_paywall: 'agent_paywall',
}

function isMappedPaymentIntentSource(
  value: string,
): value is keyof typeof PAYMENT_INTENT_ENTRY_SOURCES {
  return Object.hasOwn(PAYMENT_INTENT_ENTRY_SOURCES, value)
}

export function resolveEntrySource(
  runtimeUncheckedPaymentIntentSource: string | undefined,
  fallback: CheckoutEntrySource,
): CheckoutEntrySource {
  if (runtimeUncheckedPaymentIntentSource === undefined) return fallback
  if (!isMappedPaymentIntentSource(runtimeUncheckedPaymentIntentSource))
    return fallback
  return (
    PAYMENT_INTENT_ENTRY_SOURCES[runtimeUncheckedPaymentIntentSource] ??
    fallback
  )
}

export interface CheckoutJourneyRecord {
  journey_id: string
  entered_at: string
  started_at_ms: number
  actor_uid: string
  workspace_id: string
  entry_flow: CheckoutEntryFlow
  entry_source: CheckoutEntrySource
  payment_intent_source?: PaymentIntentSource
  intent?: string
  assignment_status: CheckoutAssignmentStatus
  assigned_arm?: CheckoutJourneyArm
  ui_mode?: CheckoutUiMode
  billing_op_id?: string
}

export type CheckoutAssignment =
  | { status: 'resolved'; arm: CheckoutJourneyArm }
  | { status: 'unavailable' }

interface CheckoutJourneyIdentity {
  actorUid: string
  workspaceId: string
}

export interface StartCheckoutJourneyInput extends CheckoutJourneyIdentity {
  entryFlow: CheckoutEntryFlow
  entrySource: CheckoutEntrySource
  paymentIntentSource?: PaymentIntentSource
  assignment: CheckoutAssignment
  intent?: string
  uiMode?: CheckoutUiMode
}

export type ResolveCheckoutJourneyResult =
  | {
      status: 'active'
      record: CheckoutJourneyRecord
      resumed: boolean
    }
  | { status: 'blocked' }

export function resolveCheckoutAssignment(
  serverFeatures: Record<string, unknown>,
): CheckoutAssignment {
  if (!Object.hasOwn(serverFeatures, EMBEDDED_CHECKOUT_FLAG_KEY)) {
    return { status: 'unavailable' }
  }

  return {
    status: 'resolved',
    arm:
      serverFeatures[EMBEDDED_CHECKOUT_FLAG_KEY] === true
        ? 'treatment'
        : 'control',
  }
}

export function createCheckoutJourneyRecord(
  input: StartCheckoutJourneyInput,
  now: number,
): CheckoutJourneyRecord {
  return {
    journey_id: createJourneyId(),
    entered_at: new Date(now).toISOString(),
    started_at_ms: now,
    actor_uid: input.actorUid,
    workspace_id: input.workspaceId,
    entry_flow: input.entryFlow,
    entry_source: input.entrySource,
    ...(input.paymentIntentSource !== undefined && {
      payment_intent_source: input.paymentIntentSource,
    }),
    ...(input.intent !== undefined && { intent: input.intent }),
    assignment_status: input.assignment.status,
    ...(input.assignment.status === 'resolved' && {
      assigned_arm: input.assignment.arm,
    }),
    ...(input.uiMode !== undefined && { ui_mode: input.uiMode }),
  }
}

export function toCheckoutJourneyContext(
  record: CheckoutJourneyRecord,
): CheckoutJourneyContext {
  const base = {
    checkout_journey_id: record.journey_id,
    checkout_entered_at: record.entered_at,
    entry_flow: record.entry_flow,
    entry_source: record.entry_source,
    ...(record.ui_mode !== undefined && { ui_mode: record.ui_mode }),
    ...(record.billing_op_id !== undefined && {
      billing_op_id: record.billing_op_id,
    }),
  }

  return record.assignment_status === 'resolved' &&
    record.assigned_arm !== undefined
    ? {
        ...base,
        assignment_status: 'resolved',
        assigned_arm: record.assigned_arm,
      }
    : { ...base, assignment_status: 'unavailable' }
}

function isCheckoutJourneyExpired(
  record: CheckoutJourneyRecord,
  now: number,
): boolean {
  return now - record.started_at_ms > CHECKOUT_JOURNEY_MAX_AGE_MS
}

function journeyMatchesIdentity(
  record: CheckoutJourneyRecord,
  identity: CheckoutJourneyIdentity,
): boolean {
  return (
    record.actor_uid === identity.actorUid &&
    record.workspace_id === identity.workspaceId
  )
}

export function resolveCheckoutJourney(
  input: StartCheckoutJourneyInput,
): ResolveCheckoutJourneyResult {
  const now = Date.now()
  const existing = loadCheckoutJourney()

  const live = existing && !isCheckoutJourneyExpired(existing, now)

  if (
    live &&
    journeyMatchesIdentity(existing, input) &&
    existing.entry_flow === input.entryFlow &&
    existing.intent === input.intent
  ) {
    return { status: 'active', record: existing, resumed: true }
  }

  if (live && existing.billing_op_id !== undefined) {
    return { status: 'blocked' }
  }

  const record = createCheckoutJourneyRecord(input, now)
  saveCheckoutJourney(record)
  return { status: 'active', record, resumed: false }
}

export function getActiveCheckoutJourney(): CheckoutJourneyRecord | null {
  return loadCheckoutJourney()
}

export function getCheckoutJourneyPaymentIntentSource(
  billingOpId: string,
): PaymentIntentSource | undefined {
  const journey = loadCheckoutJourney()
  if (journey?.billing_op_id !== billingOpId) return undefined
  return (
    journey.payment_intent_source ??
    paymentIntentSourceForJourneyEntry(journey.entry_source)
  )
}

export function bindOperationToCheckoutJourney(
  billingOpId: string,
): CheckoutJourneyRecord | null {
  const existing = loadCheckoutJourney()
  if (!existing) {
    return null
  }

  if (existing.billing_op_id !== undefined) {
    return existing.billing_op_id === billingOpId ? existing : null
  }

  const updated: CheckoutJourneyRecord = {
    ...existing,
    billing_op_id: billingOpId,
  }
  saveCheckoutJourney(updated)
  return updated
}

export function clearCheckoutJourney(): void {
  inMemoryJourney = null
  const removal = safeSessionStorage.remove(CHECKOUT_JOURNEY_STORAGE_KEY)
  const remaining = safeSessionStorage.read(CHECKOUT_JOURNEY_STORAGE_KEY)
  persistedJourneyIsStale =
    !removal.ok || !remaining.ok || remaining.value !== null
}

let sameMillisecondJourneyIdSuffix = 0

export function createJourneyId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }

  sameMillisecondJourneyIdSuffix += 1
  return `journey-${Date.now()}-${sameMillisecondJourneyIdSuffix}`
}

let inMemoryJourney: CheckoutJourneyRecord | null = null

let persistedJourneyIsStale = false

function saveCheckoutJourney(record: CheckoutJourneyRecord): void {
  inMemoryJourney = record
  persistedJourneyIsStale =
    safeSessionStorage.setItem(
      CHECKOUT_JOURNEY_STORAGE_KEY,
      JSON.stringify(record),
    ) !== 'ok'
}

function loadCheckoutJourney(): CheckoutJourneyRecord | null {
  const record = inMemoryJourney ?? readPersistedJourney()
  if (!record) {
    return null
  }

  if (isCheckoutJourneyExpired(record, Date.now())) {
    clearCheckoutJourney()
    return null
  }

  inMemoryJourney = record
  return record
}

function readPersistedJourney(): CheckoutJourneyRecord | null {
  if (persistedJourneyIsStale) {
    return null
  }

  const raw = safeSessionStorage.getItem(CHECKOUT_JOURNEY_STORAGE_KEY)

  if (!raw) {
    return null
  }

  try {
    const record = normalizeRecord(JSON.parse(raw))
    if (!record) {
      clearCheckoutJourney()
      return null
    }
    return record
  } catch {
    clearCheckoutJourney()
    return null
  }
}

const UI_MODES = {
  embedded: true,
  full_page: true,
  hosted: true,
  unknown: true,
} satisfies Record<CheckoutUiMode, true>

type PersistedJourneyIdentity = Pick<
  CheckoutJourneyRecord,
  'journey_id' | 'entered_at' | 'started_at_ms' | 'actor_uid' | 'workspace_id'
>

function isJourneyIdTheHandoffAccepts(value: unknown): value is string {
  return typeof value === 'string' && isContractIdentifier(value)
}

function isEntryTimeTelemetryCanDeclare(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function isStartThatCanExpire(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function readIdentity(
  candidate: Record<string, unknown>,
): PersistedJourneyIdentity | null {
  const { journey_id, entered_at, started_at_ms, actor_uid, workspace_id } =
    candidate
  return isJourneyIdTheHandoffAccepts(journey_id) &&
    isEntryTimeTelemetryCanDeclare(entered_at) &&
    isStartThatCanExpire(started_at_ms) &&
    typeof actor_uid === 'string' &&
    typeof workspace_id === 'string'
    ? { journey_id, entered_at, started_at_ms, actor_uid, workspace_id }
    : null
}

type PersistedAssignment = Pick<
  CheckoutJourneyRecord,
  'assignment_status' | 'assigned_arm'
>

function readAssignment(
  candidate: Record<string, unknown>,
): PersistedAssignment | null {
  const status = candidate.assignment_status
  const arm = candidate.assigned_arm

  if (status === 'unavailable') {
    return arm === undefined ? { assignment_status: 'unavailable' } : null
  }
  if (status !== 'resolved') {
    return null
  }
  return arm === 'control' || arm === 'treatment'
    ? { assignment_status: 'resolved', assigned_arm: arm }
    : null
}

function readOptionalFields(candidate: Record<string, unknown>) {
  const { intent, ui_mode, billing_op_id, payment_intent_source } = candidate
  return {
    ...(typeof payment_intent_source === 'string' &&
      isBillingSource(payment_intent_source) && { payment_intent_source }),
    ...(typeof intent === 'string' && { intent }),
    ...(isAllowlisted(UI_MODES, ui_mode) && { ui_mode }),
    ...(typeof billing_op_id === 'string' && { billing_op_id }),
  }
}

function normalizeRecord(value: unknown): CheckoutJourneyRecord | null {
  if (!value || typeof value !== 'object') {
    return null
  }

  const candidate = value as Record<string, unknown>
  const identity = readIdentity(candidate)
  const assignment = readAssignment(candidate)
  if (!identity || !assignment) {
    return null
  }

  return {
    ...identity,
    entry_flow: toEntryFlow(candidate.entry_flow),
    entry_source: toEntrySource(candidate.entry_source),
    ...assignment,
    ...readOptionalFields(candidate),
  }
}
