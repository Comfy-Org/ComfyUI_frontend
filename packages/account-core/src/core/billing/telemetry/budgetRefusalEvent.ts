/** The `denied_reason` Cloud serves on a run refused by a hard budget cap. */
export type BudgetCapDeniedReason =
  | 'workspace_cap_exceeded'
  | 'user_cap_exceeded'
  | 'api_key_cap_exceeded'
  | 'deployment_cap_exceeded'

/**
 * A run refused by a hard budget cap: the refusal being shown, to the Owner
 * with the amounts Cloud served or to a member in the run error, and the Owner
 * opening the other budgets at their limit.
 */
export type BudgetRefusalBillingEvent =
  | {
      operation: 'budget_refusal'
      stage: 'viewed'
      outcome: 'pending'
      reason: BudgetCapDeniedReason
      view: 'owner'
      has_reset_date: true
      can_set_budgets: boolean
    }
  | {
      operation: 'budget_refusal'
      stage: 'viewed'
      outcome: 'pending'
      reason: BudgetCapDeniedReason
      view: 'member'
      has_reset_date: boolean
    }
  | {
      operation: 'budget_refusal'
      stage: 'other_budgets_expanded'
      outcome: 'pending'
      reason: BudgetCapDeniedReason
    }

/** A run refused because Cloud could not check a hard budget: the refusal shown, and Try again resubmitting or finding the workflow changed. */
export type BudgetCheckUnavailableBillingEvent =
  | {
      operation: 'budget_check_unavailable'
      stage: 'viewed'
      outcome: 'pending'
    }
  | {
      operation: 'budget_check_unavailable'
      stage: 'retried'
      outcome: 'pending'
      result: 'resubmitted' | 'workflow_changed'
    }
