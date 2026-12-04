/** Jobs Cloud held on a hard budget: the card shown and dismissed, the On hold tab opened, and jobs resumed or cancelled. */
export type HeldJobsBillingEvent =
  | {
      operation: 'held_jobs'
      stage: 'viewed'
      outcome: 'pending'
      reason: 'budget_cap' | 'budget_check_unavailable' | 'other' | 'mixed'
      job_count: number
    }
  | {
      operation: 'held_jobs'
      stage: 'dismissed'
      outcome: 'pending'
      job_count: number
    }
  | {
      operation: 'held_jobs'
      stage: 'tab_opened'
      outcome: 'pending'
    }
  | {
      operation: 'held_jobs'
      stage: 'resumed'
      outcome: 'success'
      source: 'row' | 'selected' | 'all'
      resumed_count: number
      not_resumed_count: number
    }
  | {
      operation: 'held_jobs'
      stage: 'cancelled'
      outcome: 'success'
      source: 'menu' | 'selected'
      job_count: number
    }
