import type { OperationOutcomeRead } from '@comfyorg/account-core/billing'
import { OPERATION_POLL_BUDGET } from '@comfyorg/account-core/billing'

export interface CheckingPayment {
  readonly kind: 'ended'
  readonly ending: 'payment_pending'
  readonly reference: string
  readonly workspace: string
  readonly token: string
  readonly since: number
}

type OutcomeEnding =
  | {
      readonly kind: 'ended'
      readonly ending: 'completed'
      readonly workspace: string
      readonly reference: string
    }
  | {
      readonly kind: 'ended'
      readonly ending: 'unconfirmed'
      readonly reference: string
    }

const CHECKING_BUDGET_MS = OPERATION_POLL_BUDGET.subscriptionDiscoveryMs

function unconfirmed({ reference }: CheckingPayment): OutcomeEnding {
  return { kind: 'ended', ending: 'unconfirmed', reference }
}

type SettledOutcome = Exclude<
  Extract<OperationOutcomeRead, { kind: 'outcome' }>['status'],
  'pending'
>

const ENDING_OF: Record<
  SettledOutcome,
  (checking: CheckingPayment) => OutcomeEnding
> = {
  succeeded: ({ reference, workspace }) => ({
    kind: 'ended',
    ending: 'completed',
    workspace,
    reference,
  }),
  failed: unconfirmed,
  reconciliation_needed: unconfirmed,
}

export function afterOutcomeRead(
  checking: CheckingPayment,
  read: OperationOutcomeRead,
  waitedMs: number,
): CheckingPayment | OutcomeEnding {
  if (read.kind === 'refused') return unconfirmed(checking)
  if (read.kind === 'outcome' && read.status !== 'pending')
    return ENDING_OF[read.status](checking)
  return waitedMs < CHECKING_BUDGET_MS ? checking : unconfirmed(checking)
}
