import type { BillingEnvironment } from './contract'
import { ENTRY_PARAM_WORKSPACE } from './entryFields'
import { isContractIdentifier } from './identifiers'
import { resolveReturnTarget } from './returnTargets'
import { CONTRACT_PARSE_BASE, parseUrl } from './url'

const RETURN_PARAM_OUTCOME = 'billing_result'
const RETURN_PARAM_REFERENCE = 'billing_ref'

const BILLING_OUTCOMES = ['success', 'cancelled', 'pending'] as const

export type BillingOutcome = (typeof BILLING_OUTCOMES)[number]

function isBillingOutcome(value: string | null): value is BillingOutcome {
  return BILLING_OUTCOMES.some((outcome) => outcome === value)
}

export interface ReturnUrlInput {
  readonly target: string
  readonly environment: BillingEnvironment
  readonly workspace: string | undefined
  readonly result?: BillingOutcome
  readonly reference?: string
}

export function buildReturnUrl(input: ReturnUrlInput): URL | undefined {
  const url = resolveReturnTarget(input.target, input.environment)
  if (!url) return undefined

  if (input.workspace !== undefined && isContractIdentifier(input.workspace))
    url.searchParams.set(ENTRY_PARAM_WORKSPACE, input.workspace)
  if (input.result !== undefined)
    url.searchParams.set(RETURN_PARAM_OUTCOME, input.result)
  if (input.reference !== undefined && isContractIdentifier(input.reference))
    url.searchParams.set(RETURN_PARAM_REFERENCE, input.reference)

  return url
}

export interface BillingReturn {
  readonly result?: BillingOutcome
  readonly reference?: string
}

export function parseReturnResult(url: string | URL): BillingReturn {
  const params = parseUrl(url, CONTRACT_PARSE_BASE)?.searchParams
  if (!params) return {}

  const result = params.get(RETURN_PARAM_OUTCOME)
  const reference = params.get(RETURN_PARAM_REFERENCE)
  return {
    ...(isBillingOutcome(result) ? { result } : {}),
    ...(reference !== null && isContractIdentifier(reference)
      ? { reference }
      : {}),
  }
}
