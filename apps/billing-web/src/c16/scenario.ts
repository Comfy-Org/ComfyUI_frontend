import type {
  BillingScope,
  BillingTransport,
} from '@comfyorg/account-core/billing'
import type {
  BillingCapabilitiesResponse,
  AutoReloadSettings,
  AutoReloadPreview,
} from '@comfyorg/ingest-types'

import { bind } from './scope'
import type { Fixture, OwnerSession } from './scope'

const workspace = {
  Standard: 'w-00000433-c016-4123-8754-000000000001',
  Team: 'w-00000433-c016-4123-8754-000000000002',
}

function enablesReload(body: unknown) {
  return (
    !!body &&
    typeof body === 'object' &&
    'enabled' in body &&
    body.enabled === true
  )
}

export function scenario(plan: Fixture = 'Standard') {
  const scope: BillingScope = {
    userId: 'offline-c16-login',
    workspaceId: workspace[plan],
    role: 'owner',
  }
  const tab = {
    mode: 'test',
    href: 'https://sb122-tax-billing.comfy.org/qa/c16-reload',
    cloud: 'https://pr-22415.testenvs.comfy.org',
    authenticated: true,
    bound: scope.workspaceId,
    billedWorkspace: scope.workspaceId,
    billedUid: scope.userId,
    workerPins: [
      '4cdecf0e2feb6c74734d25ce85d7086a788990a1d5ab77cd628715cca9a85e27',
      '209f3d125c2624b6144f0dce94b01d3b0f09813be64741645a18132aa58109b5',
    ],
    handoff: false,
    topLevel: true,
    plan,
  }
  const rights: BillingCapabilitiesResponse = {
    auto_top_up_enabled: true,
    auto_top_up_setup: { state: 'ready' },
    plan_kind: 'self_serve',
    has_parked_billing_operation: false,
    billing_web_checkout_ui: 'full_page',
    capabilities: {
      can_cancel: true,
      can_change_seats: false,
      can_delete_workspace: false,
      can_downgrade_to_personal: false,
      can_edit_workspace: false,
      can_invite_members: false,
      can_leave_workspace: false,
      can_manage_auto_top_up: true,
      can_manage_billing: true,
      can_manage_members: false,
      can_manage_partner_node_access: false,
      can_manage_subscription: true,
      can_open_plans: true,
      can_reactivate: false,
      can_revert_scheduled_change: false,
      can_run_workflows: true,
      can_set_budgets: false,
      can_set_hard_caps: false,
      can_subscribe_self_serve: true,
      can_top_up: true,
      can_upgrade: true,
      can_view_auto_top_up: true,
      can_view_auto_top_up_member_notice: false,
      can_view_pending_invites: false,
      can_view_team_usage: false,
      can_view_workspace_usage: true,
      can_view_unallocated_usage: false,
    },
    expires_at: '2099-01-01T00:00:00Z',
    resolved_for: {
      user_id: 'offline-c16-subject',
      workspace_id: scope.workspaceId,
    },
    revision: 1,
    rollout_defaults_applied: {
      can_downgrade_to_personal: false,
      can_subscribe_self_serve: false,
      can_top_up: false,
    },
  }
  const settings: AutoReloadSettings = {
    auto_top_up_conflict: false,
    card_expiring_soon: false,
    card_expiry: { expired: false, month: 4, year: 2030 },
    configured: false,
    cycle_resets_at: null,
    declined_payment_method: null,
    disabled_reason: null,
    enabled: false,
    last_failure_at: null,
    last_failure_reason: null,
    last_skipped_reload: null,
    max_monthly_budget_cents: 100000,
    max_reload_credits: 50000,
    min_reload_credits: 500,
    monthly_budget_cents: null,
    monthly_budget_is_default: false,
    monthly_limit_includes_tax: true,
    paused_by_budget: false,
    paused_by_budget_remainder: false,
    paused_by_decline: false,
    reload_amount_cents: null,
    reload_credits: null,
    spent_this_cycle_cents: 0,
    status: 'off',
    target_credits: null,
    threshold_credits: null,
  }
  const standard = plan === 'Standard'
  const quote: AutoReloadPreview = {
    balance_after_credits: standard ? 8421 : 46420,
    charge_credits: 4220,
    charge_cents: 2000,
    charges_now: true,
    capped: false,
    monthly_budget_remaining_cents: 2173,
    not_charging_reason: null,
  }
  const control = {
    scope,
    settings,
    rights,
    quote,
    tab,
    afterPut: (): void => {},
    afterPreview: (): void => {},
    readback: (): unknown => ({ ...settings }),
    reply: (body: unknown): unknown => body,
  }
  const http = (body: unknown) =>
    ({
      status: 'ok',
      value: { httpStatus: 200, body, header: () => null },
    }) as const
  const writes: unknown[] = []
  const requests: string[] = []
  function save(body: unknown) {
    writes.push(body)
    const enabled = enablesReload(body)
    Object.assign(settings, {
      configured: true,
      cycle_resets_at:
        settings.cycle_resets_at ??
        (standard ? '2027-02-02T01:00:00Z' : '2027-02-02T01:45:00Z'),
      enabled,
      monthly_budget_cents: 2173,
      threshold_credits: standard ? 5201 : 42201,
      target_credits: standard ? 8421 : 46420,
      reload_credits: standard ? 3220 : 4219,
      reload_amount_cents: standard ? 1527 : 2000,
      status: enabled ? 'on' : 'off',
      paused_by_budget: false,
    })
    const saved = {
      ...settings,
      card_expiry: null,
      card_expiring_soon: undefined,
    }
    control.afterPut()
    return http(control.reply(saved))
  }
  function read(route: string) {
    if (route === '/billing/capabilities') return http(control.rights)
    if (route.startsWith('/billing/auto-reload/preview?')) {
      control.afterPreview()
      return http(quote)
    }
    if (route === '/billing/auto-reload') return http(control.readback())
    return { status: 'error', code: 'REQUEST_FAILED' } as const
  }
  const transport: BillingTransport = async (request) => {
    requests.push(request.method + ' ' + request.route)
    if (request.method === 'GET') return read(request.route)
    if (request.method !== 'PUT' || request.route !== '/billing/auto-reload')
      return { status: 'error', code: 'REQUEST_FAILED' }
    return save(request.body)
  }
  const listeners = new Set<() => void>()
  const session: OwnerSession = {
    identity: 'session-client',
    scopeSource: {
      getScope: () => control.scope,
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    context: () => tab,
    transport,
  }
  const page = new AbortController()
  const open = () => bind(session, page.signal)
  function change(next: BillingScope) {
    control.scope = next
    listeners.forEach((listener) => listener())
  }
  return {
    control,
    settings,
    tab,
    rights,
    quote,
    session,
    writes,
    requests,
    open,
    change,
    page,
  }
}
