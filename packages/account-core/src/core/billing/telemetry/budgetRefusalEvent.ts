export type BudgetCapDeniedReason =
  | 'workspace_cap_exceeded'
  | 'user_cap_exceeded'
  | 'api_key_cap_exceeded'
  | 'deployment_cap_exceeded'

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
