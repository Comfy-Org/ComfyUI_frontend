export const DELETABLE_ACCOUNT = { can_delete_account: true, blockers: [] }

export const PAID_PLAN_ACCOUNT = {
  can_delete_account: false,
  blockers: ['billing_active'],
  denied_reasons: { can_delete_account: 'billing_active' },
}

export const TEAM_OWNER_REFUSAL = {
  status: 409,
  body: {
    code: 'ACCOUNT_DELETION_BLOCKED',
    message: 'Clear the blockers before deleting the account',
    can_delete_account: false,
    blockers: ['team_workspace_owner'],
    denied_reasons: { can_delete_account: 'team_workspace_owner' },
  },
}

export const STALE_SIGN_IN_REFUSAL = {
  status: 403,
  body: {
    code: 'RECENT_SIGN_IN_REQUIRED',
    message: 'Sign in again to delete your account',
  },
}

export const DELETION_ACCEPTED = {
  status: 202,
  body: { deletion_requested: true },
}
