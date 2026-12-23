import type {
  BillingOperationReceipt,
  CapabilityDenialReason,
  SubscriptionPreview,
} from '@comfyorg/account-core/billing'
import { isGrantLanding } from '@comfyorg/account-core/billing'

import type {
  CheckoutPage,
  LoadFailure,
  PlanUnavailableReason,
  ScheduledChange,
} from '@/checkout/checkoutPage'
import { waitingOn } from '@/checkout/checkoutPage'

const PLAN_UNAVAILABLE_CODE: Readonly<Record<PlanUnavailableReason, string>> = {
  retired: 'PLAN_NOT_FOUND',
  team_stop_missing: 'CHECKOUT_LINK_INVALID',
  amount_invalid: 'CHECKOUT_LINK_INVALID',
  unreadable: 'CHECKOUT_LINK_INVALID',
}

type RefusalCopy =
  | 'owner'
  | 'sales_managed'
  | 'unfinished'
  | 'change_unnamed'
  | 'purchase_ended'
  | 'unknown'

const ENDED_PURCHASE_CODES: ReadonlySet<string> = new Set([
  'PURCHASE_SUPERSEDED',
  'PURCHASE_EXPIRED',
  'PURCHASE_NOT_FOUND',
  'PURCHASE_NOT_PAYABLE_HERE',
])

const REFUSAL_COPY: Readonly<Record<CapabilityDenialReason, RefusalCopy>> = {
  not_workspace_owner: 'owner',
  tier_not_self_serve: 'sales_managed',
  subscription_not_started: 'unfinished',
  subscription_status_unrecognized: 'unknown',
  subscription_change_in_progress: 'change_unnamed',
  not_a_member: 'unknown',
  not_original_owner: 'unknown',
  creator_only_provisioning: 'unknown',
  payment_past_due: 'unknown',
  free_plan: 'unknown',
  no_subscription: 'unknown',
  subscription_ended: 'unknown',
  billing_operation_in_progress: 'unknown',
  billing_operation_parked: 'unknown',
  cancellation_scheduled: 'unknown',
  cancellation_not_scheduled: 'unknown',
  workspace_sso_attached: 'unknown',
  personal_workspace: 'unknown',
  plan_not_ended: 'unknown',
  membership_managed_by_directory: 'unknown',
  personal_workspace_creator: 'unknown',
  workspace_creator: 'unknown',
  workspace_owner: 'unknown',
  only_owner: 'unknown',
  billing_state_unknown: 'unknown',
  topup_purchases_paused: 'unknown',
  free_tier_exhausted: 'unknown',
  invite_capacity_reached: 'unknown',
  manual_block: 'unknown',
  no_funds: 'unknown',
  no_revertible_scheduled_change: 'unknown',
  no_upgrade_available: 'unknown',
  partner_governance_not_entitled: 'unknown',
  plan_ending: 'unknown',
  plan_not_enterprise: 'unknown',
  project_cap_exceeded: 'unknown',
  rollout_disabled: 'unknown',
  sales_managed: 'sales_managed',
  sales_managed_plan: 'sales_managed',
  subscription_inactive: 'unknown',
  usage_attribution_unavailable: 'unknown',
  user_cap_exceeded: 'unknown',
  workspace_cap_exceeded: 'unknown',
  unspecified: 'unknown',
}

export type EndingScreen =
  | {
      readonly kind: 'success'
      readonly purchase?: 'credits'
      readonly receipt?: BillingOperationReceipt
    }
  | {
      readonly kind: 'scheduled'
      readonly change: ScheduledChange
      readonly kept: ScheduledChange['plan']
    }
  | {
      readonly kind: 'completed'
      readonly code?: string
      readonly receipt?: BillingOperationReceipt
    }
  | {
      readonly kind: 'already_completed'
      readonly code?: string
      readonly receipt?: BillingOperationReceipt
    }
  | { readonly kind: 'in_progress'; readonly code: string }
  | {
      readonly kind: 'received'
      readonly code: string
      readonly receipt?: BillingOperationReceipt
    }
  | {
      readonly kind: 'unconfirmed'
      readonly code?: string
      readonly creditSupport?: true
    }
  | {
      readonly kind: 'refused'
      readonly code: string
      readonly copy: RefusalCopy
      readonly serverMessage?: string
    }
  | {
      readonly kind: 'refused'
      readonly code: string
      readonly copy: 'change_scheduled'
      readonly scheduled: ScheduledChange
    }
  | { readonly kind: 'plan_unavailable'; readonly code: string }
  | { readonly kind: 'link_invalid'; readonly code: string }
  | { readonly kind: 'amount_above_limit'; readonly code: string }
  | {
      readonly kind: 'load_failed'
      readonly cause: LoadFailure
      readonly code: string
    }

export type EndingKind = EndingScreen['kind']

export function endingOf(page: CheckoutPage): EndingScreen | undefined {
  switch (page.kind) {
    case 'refused':
      return refusedEnding(page)
    case 'unavailable':
      return { kind: 'load_failed', cause: page.cause, code: page.code }
    case 'plan_unavailable':
      return {
        kind:
          page.reason === 'amount_invalid'
            ? 'link_invalid'
            : 'plan_unavailable',
        code: PLAN_UNAVAILABLE_CODE[page.reason],
      }
    case 'unconfirmed':
      if (page.topupSupportReference !== undefined)
        return {
          kind: 'unconfirmed',
          code: page.topupSupportReference,
          creditSupport: true,
        }
      return page.operationId === undefined
        ? { kind: 'unconfirmed' }
        : { kind: 'unconfirmed', code: page.operationId }
    case 'waiting':
      return waitingEnding(page)
    case 'terminal':
      return terminalEnding(page)
    default:
      return undefined
  }
}

function refusedEnding(
  page: Extract<CheckoutPage, { kind: 'refused' }>,
): EndingScreen {
  if ('server' in page) {
    if (
      page.server.code === 'INVALID_AMOUNT' &&
      page.server.details?.reason === 'above_max'
    )
      return { kind: 'amount_above_limit', code: page.server.code }
    const { code, message } = page.server
    return {
      kind: 'refused',
      code,
      copy: ENDED_PURCHASE_CODES.has(code) ? 'purchase_ended' : 'unknown',
      ...(message === undefined ? {} : { serverMessage: message }),
    }
  }
  const code = page.reason.toUpperCase()
  return page.scheduled === undefined
    ? { kind: 'refused', code, copy: REFUSAL_COPY[page.reason] }
    : {
        kind: 'refused',
        code,
        copy: 'change_scheduled',
        scheduled: page.scheduled,
      }
}

function waitingEnding(
  page: Extract<CheckoutPage, { kind: 'waiting' }>,
): EndingScreen | undefined {
  const code = page.operation.id
  switch (waitingOn(page.operation)) {
    case 'settling':
      return { kind: 'in_progress', code }
    case 'received':
      return { kind: 'received', code }
    case 'verifying':
      return undefined
  }
}

const TERMINAL_KIND = {
  followed: 'completed',
  settled: 'already_completed',
} as const

type SettledOperation = NonNullable<
  Extract<CheckoutPage, { kind: 'terminal' }>['operation']
>

function receiptOf(operation: SettledOperation | undefined) {
  return operation?.phase === 'succeeded' && operation.receipt !== undefined
    ? { receipt: operation.receipt }
    : {}
}

function successEnding(operation: SettledOperation | undefined): EndingScreen {
  return {
    kind: 'success',
    ...(operation?.kind === 'topup' ? { purchase: 'credits' } : {}),
    ...receiptOf(operation),
  }
}

const tierAndDuration = ({
  tier,
  duration,
}: SubscriptionPreview['new_plan']): ScheduledChange['plan'] => ({
  tier,
  duration,
})

function scheduledEnding(
  quoted: SubscriptionPreview | undefined,
): EndingScreen | undefined {
  const kept = quoted?.current_plan
  if (quoted === undefined || quoted.is_immediate || kept === undefined)
    return undefined
  return {
    kind: 'scheduled',
    change: {
      plan: tierAndDuration(quoted.new_plan),
      effectiveAt: quoted.effective_at,
    },
    kept: tierAndDuration(kept),
  }
}

function terminalEnding(
  page: Extract<CheckoutPage, { kind: 'terminal' }>,
): EndingScreen {
  const { operation } = page
  if (operation !== undefined && isGrantLanding(operation))
    return { kind: 'received', code: operation.id, ...receiptOf(operation) }
  if (page.attribution === 'started')
    return scheduledEnding(page.quote) ?? successEnding(operation)
  if (page.attribution === 'returned') return successEnding(operation)
  const kind = TERMINAL_KIND[page.attribution]
  return operation === undefined
    ? { kind }
    : { kind, code: operation.id, ...receiptOf(operation) }
}

export type ReceiptRow =
  | { readonly kind: 'payment' | 'amount_paid'; readonly cents: number }
  | { readonly kind: 'adding' | 'plan' }
  | { readonly kind: 'added'; readonly credits: number }

export interface EndingReceipt {
  readonly namesPlan: boolean
  readonly rows: readonly ReceiptRow[]
  readonly rowsReplaceCode: boolean
}

function settledRows(receipt: BillingOperationReceipt): ReceiptRow[] {
  return [
    ...(receipt.creditsAdded === undefined
      ? []
      : [{ kind: 'added', credits: receipt.creditsAdded } as const]),
    ...(receipt.amountChargedCents === undefined
      ? []
      : [{ kind: 'amount_paid', cents: receipt.amountChargedCents } as const]),
  ]
}

function landingRows(receipt: BillingOperationReceipt): ReceiptRow[] {
  if (receipt.amountChargedCents === undefined) return []
  return [
    { kind: 'payment', cents: receipt.amountChargedCents },
    { kind: 'adding' },
    ...(receipt.plan === undefined ? [] : [{ kind: 'plan' } as const]),
  ]
}

export function endingReceipt(screen: EndingScreen): EndingReceipt {
  switch (screen.kind) {
    case 'success':
      return screen.purchase === 'credits'
        ? {
            namesPlan: false,
            rows:
              screen.receipt === undefined ? [] : settledRows(screen.receipt),
            rowsReplaceCode: false,
          }
        : { namesPlan: true, rows: [], rowsReplaceCode: false }
    case 'completed':
    case 'already_completed': {
      const receipt = screen.receipt
      if (receipt?.plan !== undefined)
        return { namesPlan: true, rows: [], rowsReplaceCode: false }
      const rows = receipt === undefined ? [] : settledRows(receipt)
      return { namesPlan: false, rows, rowsReplaceCode: rows.length > 0 }
    }
    case 'scheduled':
      return { namesPlan: true, rows: [], rowsReplaceCode: false }
    case 'received':
      return {
        namesPlan: false,
        rows: screen.receipt === undefined ? [] : landingRows(screen.receipt),
        rowsReplaceCode: false,
      }
    default:
      return { namesPlan: false, rows: [], rowsReplaceCode: false }
  }
}
