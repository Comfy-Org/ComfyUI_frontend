import type { BillingOperationLifecycle } from './operationLifecycle'

export interface EmbeddedChallengePort {
  handleNextAction: (clientSecret: string) => Promise<{
    readonly error?: unknown
    readonly paymentIntent?: { readonly status: string }
  }>
}

const UNMOVED_INTENT_STATUSES: ReadonlySet<string> = new Set([
  'requires_payment_method',
  'requires_action',
  'canceled',
])

export type EmbeddedChallengeOutcome = 'completed' | 'failed' | 'not_required'

type ChallengeLifecycle = Pick<
  BillingOperationLifecycle,
  'get' | 'reportChallengeStarted' | 'reportChallengeSettled'
>

export async function driveEmbeddedChallenge(
  lifecycle: ChallengeLifecycle,
  operationId: string,
  port: EmbeddedChallengePort,
): Promise<EmbeddedChallengeOutcome> {
  const state = lifecycle.get(operationId)
  if (
    state?.phase !== 'pending' ||
    state.presentation !== 'embedded' ||
    state.challenge?.status !== 'required'
  ) {
    return 'not_required'
  }

  lifecycle.reportChallengeStarted(operationId)
  const outcome = await settle(port, state.challenge.clientSecret)
  lifecycle.reportChallengeSettled(operationId, outcome)
  return outcome
}

async function settle(
  port: EmbeddedChallengePort,
  clientSecret: string,
): Promise<'completed' | 'failed'> {
  try {
    const result = await port.handleNextAction(clientSecret)
    if (result.error !== undefined) return 'failed'
    if (
      result.paymentIntent !== undefined &&
      UNMOVED_INTENT_STATUSES.has(result.paymentIntent.status)
    ) {
      return 'failed'
    }
    return 'completed'
  } catch {
    return 'failed'
  }
}
