import { fromPartial } from '@total-typescript/shoehorn'
import type { WebSession } from '@comfyorg/account-core/webSession'
import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import type { BillingCapabilitiesResponse } from '@comfyorg/ingest-types'
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import axios, { AxiosError, AxiosHeaders } from 'axios'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import type { EffectScope } from 'vue'

import { projectBillingCapabilities } from '@/platform/billing/sdk/billingCapabilitiesView'
import { attachCapabilityRevisionInterceptor } from '@/platform/remote/ingest/capabilityRevision'
import { billingApi } from '@/platform/billing/api/billingApi'
import { refreshBillingAccount } from '@/platform/billing/billingAccountRefresh'
import { setLocalBillingWebEnabled } from '@/platform/billing/localBillingWebEnabled'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { handleAxiosError } from '@/platform/remote/ingest/ingestApi'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

import { useBillingCapabilities } from './useBillingCapabilities'
import { describeServerFactGate } from '@/utils/__tests__/serverFactGate'
import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'

vi.mock(import('firebase/auth'), { spy: true })

beforeEach(() => {
  stubFirebaseAuthHarness()
})

const mockReportError = vi.hoisted(() => vi.fn())
const mockIsCloud = vi.hoisted(() => ({ value: true }))

vi.mock(import('@/platform/billing/api/billingApi'))

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
}))

/** Null is the legacy client; a rail is what the SDK store would hand back. */
const railState = vi.hoisted(() => ({
  rail: null as { readCapabilities: ReturnType<typeof vi.fn> } | null,
}))
vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingReadRail'),
  () => ({
    useBillingReadRail: () => railState.rail,
    provideBillingSdkStore: () => {},
  }),
)

function capabilitiesResponse(
  canTopUp: boolean,
  workspaceId = 'workspace-1',
  canSubscribeSelfServe = true,
  freshness: { expiresAt?: string; revision?: number } = {},
  overrides: Partial<BillingCapabilitiesResponse['capabilities']> = {},
): BillingCapabilitiesResponse {
  return {
    auto_top_up_enabled: false,
    billing_web_checkout_ui: 'full_page',
    resolved_for: {
      user_id: 'canonical-user-1',
      workspace_id: workspaceId,
    },
    capabilities: {
      can_subscribe_self_serve: canSubscribeSelfServe,
      can_top_up: canTopUp,
      can_cancel: true,
      can_reactivate: true,
      can_revert_scheduled_change: false,
      can_change_seats: true,
      can_invite_members: true,
      can_manage_members: true,
      can_delete_workspace: false,
      can_leave_workspace: false,
      can_manage_billing: false,
      can_manage_partner_node_access: false,
      can_view_pending_invites: false,
      can_view_team_usage: false,
      can_view_workspace_usage: false,
      can_view_unallocated_usage: false,
      can_edit_workspace: false,
      can_manage_auto_top_up: false,
      can_view_auto_top_up: false,
      can_view_auto_top_up_member_notice: false,
      can_manage_subscription: false,
      can_open_plans: false,
      can_run_workflows: false,
      can_set_budgets: false,
      can_set_hard_caps: false,
      can_upgrade: false,
      can_downgrade_to_personal: true,
      ...overrides,
    },
    rollout_defaults_applied: {
      can_downgrade_to_personal: false,
      can_subscribe_self_serve: false,
      can_top_up: false,
    },
    revision: freshness.revision ?? 1,
    expires_at: freshness.expiresAt ?? '2099-01-01T00:00:00Z',
  }
}

function expiresIn(ms: number): string {
  return new Date(Date.now() + ms).toISOString()
}

/** Drives a mutation response through the shared capability-revision interceptor. */
async function emitMutationRevision(
  revision: string | undefined,
  status = 200,
): Promise<void> {
  const client = axios.create()
  client.defaults.adapter = (config: InternalAxiosRequestConfig) => {
    const response: AxiosResponse = {
      data: {},
      status,
      statusText: '',
      headers: new AxiosHeaders(
        revision === undefined ? {} : { 'X-Capability-Revision': revision },
      ),
      config,
    }
    return status >= 400
      ? Promise.reject(
          new AxiosError(
            'Request failed',
            'ERR_BAD_REQUEST',
            config,
            {},
            response,
          ),
        )
      : Promise.resolve(response)
  }
  attachCapabilityRevisionInterceptor(client)
  await client.post('/api/billing/subscribe').catch(() => {})
  await vi.advanceTimersByTimeAsync(0)
}

/**
 * Serves capability reads through the shared revision interceptor the way the
 * real client does: the response carries the revision matching its body, and
 * axios publishes it before the awaited GET resolves. Reads settle only when
 * released, so a read that invalidates itself surfaces as one extra call
 * instead of an unbounded loop.
 */
function capabilityReadsThroughInterceptor() {
  const pending: Array<(data: BillingCapabilitiesResponse) => void> = []
  const client = axios.create()
  client.defaults.adapter = (config: InternalAxiosRequestConfig) =>
    new Promise<AxiosResponse>((resolve) => {
      pending.push((data) =>
        resolve({
          data,
          status: 200,
          statusText: '',
          headers: new AxiosHeaders({
            'X-Capability-Revision': String(data.revision),
          }),
          config,
        }),
      )
    })
  attachCapabilityRevisionInterceptor(client)

  return {
    read: async (): Promise<BillingCapabilitiesResponse> =>
      (
        await client.get<BillingCapabilitiesResponse>(
          '/api/billing/capabilities',
        )
      ).data,
    async release(data: BillingCapabilitiesResponse): Promise<void> {
      await vi.advanceTimersByTimeAsync(0)
      pending.shift()!(data)
      await vi.advanceTimersByTimeAsync(0)
    },
  }
}

beforeEach(() => {
  vi.mocked(billingApi.getBillingCapabilities).mockRejectedValue(
    new Error('Unconfigured billing capabilities request'),
  )
  Object.assign(useTeamWorkspaceStore(), {
    activeWorkspaceId: 'workspace-1',
    activeWorkspace: { id: 'workspace-1', role: 'owner' },
  })
  Object.assign(useAuthStore(), {
    userId: 'firebase-user-1',
    currentUser: { uid: 'firebase-user-1' },
  })
})

describe('useBillingCapabilities', () => {
  let scope: EffectScope
  let billingCapabilities: ReturnType<typeof useBillingCapabilities>

  beforeEach(() => {
    mockIsCloud.value = true
    railState.rail = null
    scope = effectScope()
    billingCapabilities = scope.run(() => useBillingCapabilities())!
  })

  afterEach(() => scope.stop())

  it('renders plan_kind as received', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce({
      ...capabilitiesResponse(true),
      plan_kind: 'sales_managed',
    })

    await billingCapabilities.initialize()

    expect(billingCapabilities.planKind.value).toBe('sales_managed')
  })

  it('leaves plan_kind unset when the snapshot omits it', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
      capabilitiesResponse(true),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.planKind.value).toBeNull()
  })

  it.for([
    [
      'allowed',
      () => Promise.resolve(capabilitiesResponse(true)),
      undefined,
      undefined,
    ],
    [
      'policy denied',
      () => Promise.resolve(capabilitiesResponse(false)),
      undefined,
      undefined,
    ],
    [
      'access denied',
      () =>
        Promise.reject(
          Object.assign(new Error('signed out'), { name: 'AuthStoreError' }),
        ),
      undefined,
      undefined,
    ],
    [
      'unavailable',
      () => Promise.reject(new Error('network failed')),
      'failed',
      'failure',
    ],
    [
      'resolved for another workspace',
      () => Promise.resolve(capabilitiesResponse(true, 'workspace-2')),
      'failed',
      'failure',
    ],
  ] as const)(
    'records only failed capability reads, here %s',
    async ([, response, stage, outcome]) => {
      const record = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackBillingEvent: record })
      setTelemetryRegistry(registry)
      vi.mocked(billingApi.getBillingCapabilities).mockImplementationOnce(
        response,
      )
      await billingCapabilities.initialize()
      if (stage === undefined) {
        expect(record).not.toHaveBeenCalled()
        return
      }
      expect(record).toHaveBeenCalledExactlyOnceWith({
        operation: 'capability_read',
        stage,
        outcome,
      })
    },
  )
  afterEach(() => setTelemetryRegistry(null))

  it('denies Cloud actions while loading, then applies the server capability', async () => {
    let resolveRequest!: (value: BillingCapabilitiesResponse) => void
    vi.mocked(billingApi.getBillingCapabilities).mockImplementationOnce(
      () =>
        new Promise<BillingCapabilitiesResponse>((resolve) => {
          resolveRequest = resolve
        }),
    )

    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
    expect(billingCapabilities.canCancel.value).toBe(false)
    expect(billingCapabilities.canReactivate.value).toBe(false)
    expect(billingCapabilities.canChangeSeats.value).toBe(false)
    expect(billingCapabilities.canInviteMembers.value).toBe(false)
    expect(billingCapabilities.canManageMembers.value).toBe(false)
    expect(billingCapabilities.canDowngradeToPersonal.value).toBe(false)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(false)
    expect(billingCapabilities.canViewWorkspaceUsage.value).toBe(false)

    const initialization = billingCapabilities.initialize()
    expect(billingCapabilities.hasResolvedCapabilities.value).toBe(false)
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)

    resolveRequest(capabilitiesResponse(true))
    await initialization
    expect(billingCapabilities.hasResolvedCapabilities.value).toBe(true)
    expect(billingCapabilities.canTopUp.value).toBe(true)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(true)
    expect(billingCapabilities.canCancel.value).toBe(true)
    expect(billingCapabilities.canReactivate.value).toBe(true)
    expect(billingCapabilities.canChangeSeats.value).toBe(true)
    expect(billingCapabilities.canInviteMembers.value).toBe(true)
    expect(billingCapabilities.canManageMembers.value).toBe(true)
    expect(billingCapabilities.canDowngradeToPersonal.value).toBe(true)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(true)
  })

  it('applies denied server capabilities without client-side inference', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
      capabilitiesResponse(
        true,
        'workspace-1',
        false,
        {},
        {
          can_cancel: false,
          can_reactivate: false,
          can_revert_scheduled_change: false,
          can_change_seats: false,
          can_invite_members: false,
          can_manage_members: false,
          can_downgrade_to_personal: false,
        },
      ),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.canCancel.value).toBe(false)
    expect(billingCapabilities.canReactivate.value).toBe(false)
    expect(billingCapabilities.canChangeSeats.value).toBe(false)
    expect(billingCapabilities.canInviteMembers.value).toBe(false)
    expect(billingCapabilities.canManageMembers.value).toBe(false)
    expect(billingCapabilities.canDowngradeToPersonal.value).toBe(false)
  })

  it.for([true, false])(
    'renders can_manage_subscription %s as served',
    async (served) => {
      expect(billingCapabilities.canManageSubscription.value).toBe(false)
      vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
        capabilitiesResponse(
          true,
          'workspace-1',
          true,
          {},
          { can_manage_subscription: served },
        ),
      )

      await billingCapabilities.initialize()

      expect(billingCapabilities.canManageSubscription.value).toBe(served)
    },
  )

  it('exposes the delete capability and the reason the server named', async () => {
    const response = capabilitiesResponse(
      true,
      'workspace-1',
      true,
      {},
      { can_delete_workspace: false },
    )
    response.denied_reasons = { can_delete_workspace: 'plan_not_ended' }
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(response)

    expect(billingCapabilities.canDeleteWorkspace.value).toBe(false)
    expect(billingCapabilities.deleteWorkspaceDenial.value).toBeUndefined()

    await billingCapabilities.initialize()

    expect(billingCapabilities.canDeleteWorkspace.value).toBe(false)
    expect(billingCapabilities.deleteWorkspaceDenial.value).toBe(
      'plan_not_ended',
    )
  })

  it('exposes the reason the server named for refusing Plans', async () => {
    const response = capabilitiesResponse(
      true,
      'workspace-1',
      true,
      {},
      { can_open_plans: false },
    )
    response.denied_reasons = { can_open_plans: 'not_original_owner' }
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(response)

    expect(billingCapabilities.openPlansDenial.value).toBeUndefined()

    await billingCapabilities.initialize()

    expect(billingCapabilities.canOpenPlans.value).toBe(false)
    expect(billingCapabilities.openPlansDenial.value).toBe('not_original_owner')
  })

  it('exposes the top-up denial and billing management as the server sent them', async () => {
    const response = capabilitiesResponse(
      true,
      'workspace-1',
      true,
      {},
      {
        can_top_up: false,
        can_manage_billing: true,
      },
    )
    response.denied_reasons = { can_top_up: 'payment_past_due' }
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(response)

    expect(billingCapabilities.topUpDenial.value).toBeUndefined()
    expect(billingCapabilities.canManageBilling.value).toBe(false)

    await billingCapabilities.initialize()

    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.topUpDenial.value).toBe('payment_past_due')
    expect(billingCapabilities.canManageBilling.value).toBe(true)
  })

  it.for(['unspecified', 'billing_operation_in_progress'])(
    'drops the off-contract top-up denial %s',
    async (reason) => {
      const response = capabilitiesResponse(
        true,
        'workspace-1',
        true,
        {},
        {
          can_top_up: false,
        },
      )
      response.denied_reasons = { can_top_up: reason as never }
      vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
        response,
      )

      await billingCapabilities.initialize()

      expect(billingCapabilities.canTopUp.value).toBe(false)
      expect(billingCapabilities.topUpDenial.value).toBeUndefined()
    },
  )

  it.for([
    { served: true, expected: true },
    { served: false, expected: false },
    { served: undefined, expected: false },
  ])(
    'renders payment_recovery_available $served as $expected',
    async ({ served, expected }) => {
      const response = capabilitiesResponse(true, 'workspace-1', true)
      response.payment_recovery_available = served
      vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
        response,
      )

      await billingCapabilities.initialize()

      expect(billingCapabilities.paymentRecoveryAvailable.value).toBe(expected)
    },
  )

  it.for([
    { served: true, expected: true },
    { served: false, expected: false },
  ])(
    'renders auto_top_up_enabled $served as $expected',
    async ({ served, expected }) => {
      const response = capabilitiesResponse(true, 'workspace-1', true)
      response.auto_top_up_enabled = served
      vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
        response,
      )

      await billingCapabilities.initialize()

      expect(billingCapabilities.autoTopUpEnabled.value).toBe(expected)
    },
  )

  it('offers workspace editing only when the server does', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
      capabilitiesResponse(
        true,
        'workspace-1',
        true,
        {},
        {
          can_edit_workspace: true,
        },
      ),
    )

    expect(billingCapabilities.canEditWorkspace.value).toBe(false)

    await billingCapabilities.initialize()

    expect(billingCapabilities.canEditWorkspace.value).toBe(true)
  })

  it('grants delete only when the server does', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
      capabilitiesResponse(
        true,
        'workspace-1',
        true,
        {},
        { can_delete_workspace: true },
      ),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.canDeleteWorkspace.value).toBe(true)
    expect(billingCapabilities.deleteWorkspaceDenial.value).toBeUndefined()
  })

  it('does not infer member management from an older response', async () => {
    const response = capabilitiesResponse(true)
    Reflect.deleteProperty(response.capabilities, 'can_manage_members')
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(response)

    await billingCapabilities.initialize()

    expect(billingCapabilities.canInviteMembers.value).toBe(true)
    expect(billingCapabilities.canChangeSeats.value).toBe(true)
    expect(billingCapabilities.canManageMembers.value).toBe(false)
  })

  it('treats an omitted parked-payment fact as not parked', async () => {
    const response = capabilitiesResponse(true)
    Reflect.deleteProperty(response, 'has_parked_billing_operation')
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(response)

    await billingCapabilities.initialize()

    expect(billingCapabilities.hasParkedBillingOperation.value).toBe(false)
  })

  it('maps an explicit parked-payment fact to parked', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce({
      ...capabilitiesResponse(true),
      has_parked_billing_operation: true,
    })

    await billingCapabilities.initialize()

    expect(billingCapabilities.hasParkedBillingOperation.value).toBe(true)
  })

  it('applies changed capabilities when the current scope is refreshed', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(capabilitiesResponse(false, 'workspace-1', true))
      .mockResolvedValueOnce(capabilitiesResponse(true, 'workspace-1', false))

    await billingCapabilities.initialize()
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(true)

    await billingCapabilities.refresh()
    expect(billingCapabilities.canTopUp.value).toBe(true)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
  })

  it('forwards the initialization signal to the capability request', async () => {
    const controller = new AbortController()
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
      capabilitiesResponse(true),
    )

    await billingCapabilities.initialize(controller.signal)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledWith(
      expect.any(AbortSignal),
    )
  })

  it('withholds top-up from owners when the endpoint is unavailable', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockRejectedValueOnce(
      new Error('unavailable'),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.hasResolvedCapabilities.value).toBe(false)
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
    expect(billingCapabilities.canCancel.value).toBe(false)
    expect(billingCapabilities.canReactivate.value).toBe(false)
    expect(billingCapabilities.canChangeSeats.value).toBe(false)
    expect(billingCapabilities.canInviteMembers.value).toBe(false)
    expect(billingCapabilities.canManageMembers.value).toBe(false)
    expect(billingCapabilities.canDowngradeToPersonal.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(true)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(false)
    expect(mockReportError).toHaveBeenCalledOnce()
  })

  it('withholds top-up from members when the endpoint is unavailable', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspace: { id: 'workspace-1', role: 'member' },
    })
    vi.mocked(billingApi.getBillingCapabilities).mockRejectedValueOnce(
      new Error('unavailable'),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(true)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(false)
  })

  it.for([
    {
      name: 'a legacy-rail 401',
      error: new WorkspaceApiError('authentication required', 401),
      sentryMode: 'never',
    },
    {
      name: 'a 403',
      error: new WorkspaceApiError('Forbidden', 403),
      sentryMode: 'always',
    },
    {
      name: 'an outage',
      error: new Error('unavailable'),
      sentryMode: 'always',
    },
  ])(
    'reports $name once, keeping only an ended session out of Sentry',
    async ({ error, sentryMode }) => {
      vi.mocked(billingApi.getBillingCapabilities).mockRejectedValueOnce(error)

      await billingCapabilities.initialize()

      expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
        error,
        expect.objectContaining({
          errorType: 'billing_capabilities_read_failure',
        }),
      )
      const [, options] = mockReportError.mock.calls[0]
      expect(options.sentryMode).toBe(sentryMode)
    },
  )

  it('fails closed when the endpoint denies the current actor', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockRejectedValueOnce(
      new WorkspaceApiError('Forbidden', 403),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.hasResolvedCapabilities.value).toBe(false)
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(true)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(true)
  })

  it('does not fail open when capability loading is aborted', async () => {
    const controller = new AbortController()
    vi.mocked(billingApi.getBillingCapabilities).mockImplementationOnce(
      (signal?: AbortSignal) =>
        new Promise<BillingCapabilitiesResponse>((_, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new Error('aborted')),
            {
              once: true,
            },
          )
        }),
    )

    const initialization = billingCapabilities.initialize(controller.signal)
    controller.abort()
    await initialization

    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(false)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(false)
    expect(mockReportError).not.toHaveBeenCalled()
  })

  it('discards a response resolved for a different workspace', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
      capabilitiesResponse(false, 'workspace-2'),
    )

    await billingCapabilities.initialize()

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
    expect(billingCapabilities.canCancel.value).toBe(false)
    expect(billingCapabilities.canReactivate.value).toBe(false)
    expect(billingCapabilities.canChangeSeats.value).toBe(false)
    expect(billingCapabilities.canInviteMembers.value).toBe(false)
    expect(billingCapabilities.canManageMembers.value).toBe(false)
    expect(billingCapabilities.canDowngradeToPersonal.value).toBe(false)
  })

  it('discards a stale response after the active workspace changes', async () => {
    let resolveFirstRequest!: (value: BillingCapabilitiesResponse) => void
    vi.mocked(billingApi.getBillingCapabilities)
      .mockImplementationOnce(
        () =>
          new Promise<BillingCapabilitiesResponse>((resolve) => {
            resolveFirstRequest = resolve
          }),
      )
      .mockResolvedValueOnce(capabilitiesResponse(false, 'workspace-2', false))

    const firstInitialization = billingCapabilities.initialize()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-2' })
    await nextTick()
    await vi.waitFor(() =>
      expect(billingCapabilities.snapshotAuthoritative.value).toBe(true),
    )

    resolveFirstRequest(capabilitiesResponse(true, 'workspace-1', true))
    await firstInitialization

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
  })

  it.for([
    { role: 'owner', served: false },
    { role: 'member', served: true },
  ] as const)(
    'applies the served top-up capability on local for a $role',
    async ({ role, served }) => {
      mockIsCloud.value = false
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspace: { id: 'workspace-1', role },
      })
      await nextTick()
      vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
        capabilitiesResponse(served),
      )

      await billingCapabilities.initialize()

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
      expect(billingCapabilities.canTopUp.value).toBe(served)
      expect(billingCapabilities.snapshotAuthoritative.value).toBe(true)
    },
  )

  it('withholds every capability on local when the read fails', async () => {
    mockIsCloud.value = false
    vi.mocked(billingApi.getBillingCapabilities).mockRejectedValueOnce(
      new Error('unavailable'),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.hasResolvedCapabilities.value).toBe(false)
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
    expect(billingCapabilities.canCancel.value).toBe(false)
    expect(billingCapabilities.canReactivate.value).toBe(false)
    expect(billingCapabilities.canChangeSeats.value).toBe(false)
    expect(billingCapabilities.canInviteMembers.value).toBe(false)
    expect(billingCapabilities.canManageMembers.value).toBe(false)
    expect(billingCapabilities.canDowngradeToPersonal.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(true)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(false)
    expect(mockReportError).toHaveBeenCalledOnce()
  })

  it('applies the served capabilities for a legacy-rail workspace on local', async () => {
    mockIsCloud.value = false
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce({
      ...capabilitiesResponse(
        true,
        'workspace-1',
        true,
        {},
        {
          can_cancel: false,
          can_reactivate: false,
          can_change_seats: false,
        },
      ),
      subscription_state_authoritative: false,
    })

    await billingCapabilities.initialize()

    expect(billingCapabilities.canTopUp.value).toBe(true)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(true)
    expect(billingCapabilities.canCancel.value).toBe(false)
    expect(billingCapabilities.canReactivate.value).toBe(false)
    expect(billingCapabilities.canChangeSeats.value).toBe(false)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(true)
  })

  it('does not enter pending state without an authenticated scope', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })

    await billingCapabilities.initialize()

    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(false)
    expect(billingApi.getBillingCapabilities).not.toHaveBeenCalled()
  })

  describe('for an API-key-only local session', () => {
    function signInWithApiKey(ownerId: string | null) {
      Object.assign(useApiKeyAuthStore(), {
        currentUser: ownerId === null ? null : { id: ownerId },
      })
    }

    beforeEach(async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), { userId: undefined, currentUser: null })
      signInWithApiKey('key-owner-1')
      await nextTick()
    })

    it.for([true, false])(
      'reaches the ready state with the served top-up capability (%s)',
      async (served) => {
        vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
          capabilitiesResponse(served, 'workspace-1', false),
        )

        await billingCapabilities.initialize()

        expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
        expect(billingCapabilities.isReady.value).toBe(true)
        expect(billingCapabilities.snapshotAuthoritative.value).toBe(true)
        expect(billingCapabilities.canTopUp.value).toBe(served)
        expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
      },
    )

    it('reaches the ready state with every capability withheld when the server denies the key', async () => {
      vi.mocked(billingApi.getBillingCapabilities).mockRejectedValueOnce(
        new WorkspaceApiError('Workspace context required', 401),
      )

      await billingCapabilities.initialize()

      expect(billingCapabilities.isReady.value).toBe(true)
      expect(billingCapabilities.hasResolvedCapabilities.value).toBe(false)
      expect(billingCapabilities.canTopUp.value).toBe(false)
      expect(billingCapabilities.canManageMembers.value).toBe(false)
    })

    it.for([
      { name: 'a different owner', nextOwner: 'key-owner-2' },
      { name: 'the same owner', nextOwner: 'key-owner-1' },
    ])('rereads for a replacement key held by $name', async ({ nextOwner }) => {
      vi.mocked(billingApi.getBillingCapabilities)
        .mockResolvedValueOnce(capabilitiesResponse(true))
        .mockResolvedValueOnce(capabilitiesResponse(false))
      await billingCapabilities.initialize()
      expect(billingCapabilities.canTopUp.value).toBe(true)

      signInWithApiKey(null)
      await nextTick()
      expect(billingCapabilities.isReady.value).toBe(false)
      expect(billingCapabilities.canTopUp.value).toBe(false)

      signInWithApiKey(nextOwner)
      await nextTick()
      await vi.advanceTimersByTimeAsync(0)

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
      expect(billingCapabilities.isReady.value).toBe(true)
      expect(billingCapabilities.canTopUp.value).toBe(false)
    })

    it('hides the key owner snapshot from a Firebase user who signs in over it', async () => {
      vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
        capabilitiesResponse(true),
      )
      await billingCapabilities.initialize()
      expect(billingCapabilities.canTopUp.value).toBe(true)

      Object.assign(useAuthStore(), {
        userId: 'firebase-user-1',
        currentUser: { uid: 'firebase-user-1' },
      })

      expect(billingCapabilities.isReady.value).toBe(false)
      expect(billingCapabilities.canTopUp.value).toBe(false)
    })
  })

  it('accepts a canonical server user ID distinct from the Firebase UID', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValueOnce(
      capabilitiesResponse(false),
    )

    await billingCapabilities.initialize()

    expect(billingCapabilities.canTopUp.value).toBe(false)
  })

  it('refetches the capability snapshot once the server snapshot expires', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, {
          expiresAt: expiresIn(90_000),
        }),
      )

    await billingCapabilities.initialize()
    expect(billingCapabilities.canTopUp.value).toBe(false)

    await vi.advanceTimersByTimeAsync(30_000)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('defers the refresh until a hidden tab becomes visible again', async () => {
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden')
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockResolvedValueOnce(capabilitiesResponse(true))

    await billingCapabilities.initialize()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('reschedules for the remaining lifetime when the tab returns before expiry', async () => {
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible')
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockResolvedValueOnce(capabilitiesResponse(true))

    await billingCapabilities.initialize()

    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(10_000)

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))

    await vi.advanceTimersByTimeAsync(19_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(2_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('retimes the refresh for the new workspace after a workspace switch', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-2', true, {
          expiresAt: expiresIn(120_000),
        }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-2', true, {
          expiresAt: expiresIn(600_000),
        }),
      )

    await billingCapabilities.initialize()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-2' })
    await nextTick()
    await vi.waitFor(() =>
      expect(billingCapabilities.snapshotAuthoritative.value).toBe(true),
    )
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(65_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(3)
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('stops refreshing once the shared composable scope is disposed', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, {
          expiresAt: expiresIn(90_000),
        }),
      )

    await billingCapabilities.initialize()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    scope.stop()
    await vi.advanceTimersByTimeAsync(300_000)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('refetches when a mutation reports a different capability revision', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, { revision: 4 }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, { revision: 5 }),
      )

    await billingCapabilities.initialize()
    expect(billingCapabilities.canTopUp.value).toBe(false)

    await emitMutationRevision('5')

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('refetches when a failed mutation reports a different capability revision', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, { revision: 4 }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, { revision: 5 }),
      )

    await billingCapabilities.initialize()

    await emitMutationRevision('5', 402)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('ignores a mutation that reports the cached capability revision', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, { revision: 4 }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, { revision: 6 }),
      )

    await billingCapabilities.initialize()

    await emitMutationRevision('4')
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await emitMutationRevision('6')
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('ignores a mutation whose response omits the revision header', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, { revision: 4 }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, { revision: 6 }),
      )

    await billingCapabilities.initialize()

    await emitMutationRevision(undefined)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
    expect(billingCapabilities.canTopUp.value).toBe(false)

    await emitMutationRevision('6')
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('keeps the resolved snapshot readable while a background refresh is in flight', async () => {
    let resolveRefresh!: (value: BillingCapabilitiesResponse) => void
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<BillingCapabilitiesResponse>((resolve) => {
            resolveRefresh = resolve
          }),
      )

    await billingCapabilities.initialize()
    expect(billingCapabilities.canTopUp.value).toBe(true)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(true)
    expect(billingCapabilities.isReady.value).toBe(true)

    resolveRefresh(
      capabilitiesResponse(false, 'workspace-1', false, {
        expiresAt: expiresIn(60_000),
      }),
    )
    await vi.advanceTimersByTimeAsync(0)

    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
  })

  it('keeps the last good snapshot when a background refresh fails', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockRejectedValueOnce(new Error('unavailable'))

    await billingCapabilities.initialize()
    await vi.advanceTimersByTimeAsync(30_000)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(true)
    expect(billingCapabilities.isReady.value).toBe(true)
    expect(mockReportError).toHaveBeenCalledOnce()
  })

  it('retries on a fixed interval after a background refresh fails', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', false, {
          expiresAt: expiresIn(180_000),
        }),
      )

    await billingCapabilities.initialize()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(59_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(3)
    expect(billingCapabilities.canTopUp.value).toBe(false)
  })

  it('replaces the snapshot when a background refresh is denied', async () => {
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, {
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockRejectedValueOnce(new WorkspaceApiError('Forbidden', 403))

    await billingCapabilities.initialize()
    await vi.advanceTimersByTimeAsync(30_000)

    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(true)
  })

  describe('a read denied because the web session lapsed', () => {
    const LAPSE_RECOVERY_FLAG = 'ff:web_session_lapse_recovery_enabled'
    const sessionFor = (id: string) =>
      fromPartial<WebSession>({ user: { id, email: `${id}@example.com` } })

    async function denyThenRestoreSession() {
      const webSession = useCloudWebSessionStore()
      webSession.state = {
        phase: 'signed_in',
        session: sessionFor('firebase-user-1'),
      }
      vi.mocked(billingApi.getBillingCapabilities)
        .mockRejectedValueOnce(
          new WorkspaceApiError('authentication required', 401),
        )
        .mockResolvedValueOnce(capabilitiesResponse(true))
      await billingCapabilities.initialize()
      expect(billingCapabilities.canTopUp.value).toBe(false)

      webSession.state = {
        phase: 'signed_in',
        session: sessionFor('firebase-user-1'),
      }
      await vi.advanceTimersByTimeAsync(0)
    }

    afterEach(() => {
      localStorage.removeItem(LAPSE_RECOVERY_FLAG)
    })

    it('stays denied after the session is restored with the flag off', async () => {
      await denyThenRestoreSession()

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
      expect(billingCapabilities.canTopUp.value).toBe(false)
    })

    it('reads again once the session is restored with the flag on', async () => {
      localStorage.setItem(LAPSE_RECOVERY_FLAG, 'true')

      await denyThenRestoreSession()

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
      expect(billingCapabilities.canTopUp.value).toBe(true)
    })

    it('reads again when the flag arrives after the session is restored', async () => {
      await denyThenRestoreSession()
      expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

      const remoteConfigStore = useRemoteConfigStore()
      remoteConfigStore.acceptConfig(
        {
          ...remoteConfigStore.config,
          web_session_lapse_recovery_enabled: true,
        },
        false,
      )
      await vi.advanceTimersByTimeAsync(0)

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
      expect(billingCapabilities.canTopUp.value).toBe(true)
    })

    it.for([
      { name: '403', error: new WorkspaceApiError('forbidden', 403) },
      {
        name: 'AuthStoreError',
        error: Object.assign(new Error('no token'), { name: 'AuthStoreError' }),
      },
    ])(
      'leaves a $name denial alone on a session heartbeat',
      async ({ error }) => {
        localStorage.setItem(LAPSE_RECOVERY_FLAG, 'true')
        const webSession = useCloudWebSessionStore()
        webSession.state = {
          phase: 'signed_in',
          session: sessionFor('firebase-user-1'),
        }
        vi.mocked(billingApi.getBillingCapabilities).mockRejectedValueOnce(
          error,
        )
        await billingCapabilities.initialize()

        webSession.state = {
          phase: 'signed_in',
          session: sessionFor('firebase-user-1'),
        }
        await vi.advanceTimersByTimeAsync(0)

        expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
      },
    )

    it('does not read again once its scope is disposed mid-flight', async () => {
      useCloudWebSessionStore().state = {
        phase: 'signed_in',
        session: sessionFor('firebase-user-1'),
      }
      let rejectRead: (error: Error) => void = () => {}
      vi.mocked(billingApi.getBillingCapabilities).mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          rejectRead = reject
        }),
      )
      const initialized = billingCapabilities.initialize()
      const remoteConfigStore = useRemoteConfigStore()
      remoteConfigStore.acceptConfig(
        {
          ...remoteConfigStore.config,
          web_session_lapse_recovery_enabled: true,
        },
        false,
      )
      await vi.advanceTimersByTimeAsync(0)

      scope.stop()
      rejectRead(new WorkspaceApiError('authentication required', 401))
      await initialized
      await vi.advanceTimersByTimeAsync(0)

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
    })

    it('reads again when the flag arrives while the denied read is in flight', async () => {
      useCloudWebSessionStore().state = {
        phase: 'signed_in',
        session: sessionFor('firebase-user-1'),
      }
      let rejectRead: (error: Error) => void = () => {}
      vi.mocked(billingApi.getBillingCapabilities)
        .mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            rejectRead = reject
          }),
        )
        .mockResolvedValueOnce(capabilitiesResponse(true))
      const initialized = billingCapabilities.initialize()

      const remoteConfigStore = useRemoteConfigStore()
      remoteConfigStore.acceptConfig(
        {
          ...remoteConfigStore.config,
          web_session_lapse_recovery_enabled: true,
        },
        false,
      )
      await vi.advanceTimersByTimeAsync(0)
      rejectRead(new WorkspaceApiError('authentication required', 401))
      await initialized
      await vi.advanceTimersByTimeAsync(0)

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
      expect(billingCapabilities.canTopUp.value).toBe(true)
    })
  })

  it('paces the refresh on a fixed interval when the snapshot arrives expired', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValue(
      capabilitiesResponse(true, 'workspace-1', true, {
        expiresAt: expiresIn(-60_000),
      }),
    )

    await billingCapabilities.initialize()
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(59_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(2_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('bounds the refresh interval when the client clock lags the server', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValue(
      capabilitiesResponse(true, 'workspace-1', true, {
        expiresAt: expiresIn(7 * 24 * 60 * 60 * 1000),
      }),
    )

    await billingCapabilities.initialize()

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000 + 1_000)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('paces the refresh on a fixed interval when the snapshot expiry is unparseable', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockResolvedValue(
      capabilitiesResponse(true, 'workspace-1', true, {
        expiresAt: 'not-a-timestamp',
      }),
    )

    await billingCapabilities.initialize()
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(59_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(2_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('refetches a read that a mutation invalidated while it was in flight', async () => {
    let resolveRefresh!: (value: BillingCapabilitiesResponse) => void
    vi.mocked(billingApi.getBillingCapabilities)
      .mockResolvedValueOnce(
        capabilitiesResponse(false, 'workspace-1', true, {
          revision: 4,
          expiresAt: expiresIn(30_000),
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<BillingCapabilitiesResponse>((resolve) => {
            resolveRefresh = resolve
          }),
      )
      .mockResolvedValue(
        capabilitiesResponse(true, 'workspace-1', true, {
          revision: 8,
          expiresAt: expiresIn(3_600_000),
        }),
      )

    await billingCapabilities.initialize()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await emitMutationRevision('5')
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    // Serialized after the mutation stamped its header, so it carries a higher
    // revision than the mutation despite having read pre-mutation data.
    resolveRefresh(
      capabilitiesResponse(false, 'workspace-1', true, {
        revision: 7,
        expiresAt: expiresIn(3_600_000),
      }),
    )
    await vi.advanceTimersByTimeAsync(0)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(3)
    expect(billingCapabilities.canTopUp.value).toBe(true)

    await vi.advanceTimersByTimeAsync(600_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(3)
  })

  it('refetches when a mutation invalidates the initial read', async () => {
    let resolveInitial!: (value: BillingCapabilitiesResponse) => void
    vi.mocked(billingApi.getBillingCapabilities)
      .mockImplementationOnce(
        () =>
          new Promise<BillingCapabilitiesResponse>((resolve) => {
            resolveInitial = resolve
          }),
      )
      .mockResolvedValueOnce(
        capabilitiesResponse(true, 'workspace-1', true, { revision: 9 }),
      )

    const initialization = billingCapabilities.initialize()
    await emitMutationRevision('5')
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    resolveInitial(
      capabilitiesResponse(false, 'workspace-1', true, { revision: 7 }),
    )
    await initialization
    await vi.advanceTimersByTimeAsync(0)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('does not refetch a read whose own response reports its revision', async () => {
    const reads = capabilityReadsThroughInterceptor()
    vi.mocked(billingApi.getBillingCapabilities).mockImplementation(reads.read)

    const initialization = billingCapabilities.initialize()
    await reads.release(
      capabilitiesResponse(true, 'workspace-1', true, { revision: 4 }),
    )
    await initialization

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('refetches an interceptor-served read that a mutation invalidated in flight', async () => {
    const reads = capabilityReadsThroughInterceptor()
    vi.mocked(billingApi.getBillingCapabilities).mockImplementation(reads.read)

    const initialization = billingCapabilities.initialize()
    await emitMutationRevision('5')
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    // Serialized after the mutation stamped its header, so it carries a higher
    // revision than the mutation despite having read pre-mutation data.
    await reads.release(
      capabilitiesResponse(false, 'workspace-1', true, { revision: 7 }),
    )
    await initialization
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await reads.release(
      capabilitiesResponse(true, 'workspace-1', true, { revision: 8 }),
    )

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  describe('refresh() on local with local_billing_web on', () => {
    beforeEach(() => {
      mockIsCloud.value = false
      setLocalBillingWebEnabled(true)
    })

    afterEach(() => setLocalBillingWebEnabled(false))

    it.for([
      ['resolves', () => Promise.resolve(capabilitiesResponse(false))],
      ['fails', () => Promise.reject(new Error('unavailable'))],
    ] as const)(
      'reads once more when refresh() is called during a read that %s',
      async ([, settleEarlierRead]) => {
        let releaseEarlierRead!: () => void
        vi.mocked(billingApi.getBillingCapabilities)
          .mockImplementationOnce(() =>
            new Promise<void>((resolve) => {
              releaseEarlierRead = resolve
            }).then(settleEarlierRead),
          )
          .mockResolvedValue(capabilitiesResponse(true))

        void billingCapabilities.initialize()
        const refreshed = billingCapabilities.refresh()
        expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

        releaseEarlierRead()
        await refreshed

        expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
        expect(billingCapabilities.canTopUp.value).toBe(true)
      },
    )

    it('settles several refresh() calls made during one read after one later read', async () => {
      const reads = capabilityReadsThroughInterceptor()
      vi.mocked(billingApi.getBillingCapabilities).mockImplementation(
        reads.read,
      )
      let settledRefreshes = 0
      const countSettled = () => {
        settledRefreshes++
      }

      void billingCapabilities.initialize()
      void billingCapabilities.refresh().then(countSettled)
      void billingCapabilities.refresh().then(countSettled)
      void billingCapabilities.refresh().then(countSettled)
      await reads.release(capabilitiesResponse(false))
      expect(settledRefreshes).toBe(0)

      await reads.release(capabilitiesResponse(true))

      expect(settledRefreshes).toBe(3)
      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
      expect(billingCapabilities.canTopUp.value).toBe(true)
    })

    it('reads once more when refresh() joins a read that a mutation also invalidated', async () => {
      let resolveEarlierRead!: (value: BillingCapabilitiesResponse) => void
      vi.mocked(billingApi.getBillingCapabilities)
        .mockImplementationOnce(
          () =>
            new Promise<BillingCapabilitiesResponse>((resolve) => {
              resolveEarlierRead = resolve
            }),
        )
        .mockResolvedValue(
          capabilitiesResponse(true, 'workspace-1', true, { revision: 9 }),
        )

      void billingCapabilities.initialize()
      await emitMutationRevision('5')
      const refreshed = billingCapabilities.refresh()
      resolveEarlierRead(
        capabilitiesResponse(false, 'workspace-1', true, { revision: 7 }),
      )
      await refreshed

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
      expect(billingCapabilities.canTopUp.value).toBe(true)
    })

    it('reads once when refresh() is called with no read in flight', async () => {
      vi.mocked(billingApi.getBillingCapabilities).mockResolvedValue(
        capabilitiesResponse(true),
      )
      await billingCapabilities.initialize()

      await billingCapabilities.refresh()

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    })

    it('does not read again for a refresh() whose scope is disposed during the earlier read', async () => {
      let resolveEarlierRead!: (value: BillingCapabilitiesResponse) => void
      vi.mocked(billingApi.getBillingCapabilities)
        .mockImplementationOnce(
          () =>
            new Promise<BillingCapabilitiesResponse>((resolve) => {
              resolveEarlierRead = resolve
            }),
        )
        .mockResolvedValue(capabilitiesResponse(true))

      void billingCapabilities.initialize()
      const refreshed = billingCapabilities.refresh()
      scope.stop()
      resolveEarlierRead(capabilitiesResponse(false))
      await refreshed

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
    })

    it('reads once more for a return to the tab during the read an earlier return started', async () => {
      let releaseEarlierRead!: () => void
      vi.mocked(billingApi.getBillingCapabilities)
        .mockImplementationOnce(() =>
          new Promise<void>((resolve) => {
            releaseEarlierRead = resolve
          }).then(() => capabilitiesResponse(false)),
        )
        .mockResolvedValue(capabilitiesResponse(true))

      void refreshBillingAccount(new Event('focus'))
      const laterReturn = refreshBillingAccount(new Event('focus'))
      expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

      releaseEarlierRead()
      await laterReturn

      expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
      expect(billingCapabilities.canTopUp.value).toBe(true)
    })
  })

  it('issues no later read for refresh() during a read with local_billing_web off', async () => {
    let resolveEarlierRead!: (value: BillingCapabilitiesResponse) => void
    vi.mocked(billingApi.getBillingCapabilities)
      .mockImplementationOnce(
        () =>
          new Promise<BillingCapabilitiesResponse>((resolve) => {
            resolveEarlierRead = resolve
          }),
      )
      .mockResolvedValue(capabilitiesResponse(true))

    void billingCapabilities.initialize()
    const refreshed = billingCapabilities.refresh()
    resolveEarlierRead(capabilitiesResponse(false))
    await refreshed

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
    expect(billingCapabilities.canTopUp.value).toBe(false)
  })

  it('retries an unreadable endpoint until the read succeeds', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    vi.mocked(billingApi.getBillingCapabilities)
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(capabilitiesResponse(true))

    await billingCapabilities.initialize()
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(false)

    await vi.advanceTimersByTimeAsync(31_000)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(true)
  })

  it('backs off between retries and reports the outage once', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    vi.mocked(billingApi.getBillingCapabilities).mockRejectedValue(
      new Error('unavailable'),
    )

    await billingCapabilities.initialize()
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(29_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(2_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(58_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(3)

    await vi.advanceTimersByTimeAsync(118_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(3)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(4)

    expect(mockReportError).toHaveBeenCalledOnce()
  })

  it('keeps top-up withheld from owners while a retry is in flight', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    let resolveRetry!: (value: BillingCapabilitiesResponse) => void
    vi.mocked(billingApi.getBillingCapabilities)
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockImplementationOnce(
        () =>
          new Promise<BillingCapabilitiesResponse>((resolve) => {
            resolveRetry = resolve
          }),
      )

    await billingCapabilities.initialize()
    expect(billingCapabilities.canTopUp.value).toBe(false)

    await vi.advanceTimersByTimeAsync(31_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canTopUp.value).toBe(false)
    expect(billingCapabilities.isReady.value).toBe(true)

    resolveRetry(capabilitiesResponse(true))
    await vi.advanceTimersByTimeAsync(0)

    expect(billingCapabilities.canTopUp.value).toBe(true)
  })

  it('retries as soon as a hidden tab with an unreadable endpoint returns', async () => {
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden')
    vi.mocked(billingApi.getBillingCapabilities)
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(capabilitiesResponse(true))

    await billingCapabilities.initialize()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.canSubscribeSelfServe.value).toBe(true)
  })

  it('does not retry a denial', async () => {
    vi.mocked(billingApi.getBillingCapabilities).mockRejectedValue(
      new WorkspaceApiError('Forbidden', 403),
    )

    await billingCapabilities.initialize()
    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(600_000)

    expect(billingApi.getBillingCapabilities).toHaveBeenCalledOnce()
    expect(billingCapabilities.canTopUp.value).toBe(false)
  })

  it.for([
    {
      failure: 'a request aborted before any response',
      error: new AxiosError('Request aborted', AxiosError.ECONNABORTED),
      sentryMode: 'never',
    },
    {
      failure: 'a 503 response',
      error: new AxiosError(
        'Request failed with status code 503',
        AxiosError.ERR_BAD_RESPONSE,
        undefined,
        undefined,
        fromPartial<AxiosResponse>({ status: 503, data: {}, headers: {} }),
      ),
      sentryMode: 'always',
    },
  ])(
    'reports $failure on the legacy rail with Sentry mode $sentryMode',
    async ({ error, sentryMode }) => {
      vi.mocked(billingApi.getBillingCapabilities).mockImplementation(() => {
        try {
          handleAxiosError(error, 'getBillingCapabilities')
        } catch (thrown) {
          return Promise.reject(thrown)
        }
      })

      await billingCapabilities.initialize()

      expect(mockReportError).toHaveBeenCalledOnce()
      expect(mockReportError).toHaveBeenCalledWith(
        expect.any(WorkspaceApiError),
        expect.objectContaining({
          errorType: 'billing_capabilities_read_failure',
          sentryMode,
        }),
      )
    },
  )
})

describe('useBillingCapabilities on the SDK rail', () => {
  let scope: EffectScope
  let billingCapabilities: ReturnType<typeof useBillingCapabilities>
  const readCapabilities = vi.fn()

  beforeEach(() => {
    mockIsCloud.value = true
    railState.rail = { readCapabilities }
    scope = effectScope()
    billingCapabilities = scope.run(() => useBillingCapabilities())!
  })

  afterEach(() => {
    scope.stop()
    railState.rail = null
  })

  it.for([
    { name: 'with its 401', httpStatus: 401 },
    { name: 'before any response', httpStatus: undefined },
  ])(
    'keeps a NOT_AUTHENTICATED read $name out of Sentry and publishes no capabilities',
    async ({ httpStatus }) => {
      readCapabilities.mockResolvedValueOnce({
        status: 'error',
        code: 'NOT_AUTHENTICATED',
        ...(httpStatus === undefined ? {} : { httpStatus }),
      })

      await billingCapabilities.initialize()

      expect(billingCapabilities.isReady.value).toBe(true)
      expect(billingCapabilities.hasResolvedCapabilities.value).toBe(false)
      expect(billingCapabilities.canTopUp.value).toBe(false)
      expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(WorkspaceApiError),
        expect.objectContaining({
          errorType: 'billing_capabilities_read_failure',
          sentryMode: 'never',
        }),
      )
    },
  )

  it('applies the server capability read through the rail and leaves the legacy client alone', async () => {
    readCapabilities.mockResolvedValueOnce({
      status: 'ok',
      value: capabilitiesResponse(true),
    })

    await billingCapabilities.initialize()

    expect(billingCapabilities.canTopUp.value).toBe(true)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(true)
    expect(readCapabilities).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
      forceRefresh: false,
    })
    expect(billingApi.getBillingCapabilities).not.toHaveBeenCalled()
  })

  it('keeps the denial reasons the server sent for an owner personal workspace', async () => {
    readCapabilities.mockResolvedValueOnce({
      status: 'ok',
      value: projectBillingCapabilities({
        capabilities: {
          can_cancel: false,
          can_change_seats: false,
          can_delete_workspace: false,
          can_downgrade_to_personal: false,
          can_invite_members: false,
          can_leave_workspace: false,
          can_manage_billing: true,
          can_manage_members: true,
          can_manage_partner_node_access: false,
          can_reactivate: false,
          can_revert_scheduled_change: false,
          can_subscribe_self_serve: true,
          can_top_up: true,
          can_view_pending_invites: true,
          can_view_team_usage: false,
          can_view_workspace_usage: false,
          can_view_unallocated_usage: false,
          can_edit_workspace: false,
          can_manage_auto_top_up: false,
          can_view_auto_top_up: false,
          can_view_auto_top_up_member_notice: false,
          can_manage_subscription: false,
          can_open_plans: false,
          can_run_workflows: false,
          can_set_budgets: false,
          can_set_hard_caps: false,
          can_upgrade: false,
        },
        denials: {
          can_cancel: 'no_subscription',
          can_delete_workspace: 'personal_workspace',
          can_leave_workspace: 'personal_workspace_creator',
          can_reactivate: 'no_subscription',
        },
        rolloutDefaultsApplied: {
          can_downgrade_to_personal: false,
          can_subscribe_self_serve: false,
          can_top_up: false,
        },
        revision: 1,
        scope: {
          userId: 'canonical-user-1',
          workspaceId: 'workspace-1',
          role: 'owner',
        },
        freshUntil: Date.now() + 60_000,
      }),
    })

    await billingCapabilities.initialize()

    expect(billingCapabilities.canDeleteWorkspace.value).toBe(false)
    expect(billingCapabilities.deleteWorkspaceDenial.value).toBe(
      'personal_workspace',
    )
  })

  it('bypasses the SDK cache when a mutation reports a new revision', async () => {
    readCapabilities.mockResolvedValue({
      status: 'ok',
      value: capabilitiesResponse(true, 'workspace-1', true, { revision: 7 }),
    })
    await billingCapabilities.initialize()

    await emitMutationRevision('8')

    expect(readCapabilities).toHaveBeenCalledTimes(2)
    expect(readCapabilities).toHaveBeenLastCalledWith({
      signal: expect.any(AbortSignal),
      forceRefresh: true,
    })
  })

  it.for([
    {
      failure: 'ACCESS_DENIED at 403',
      result: { status: 'error', code: 'ACCESS_DENIED', httpStatus: 403 },
      canTopUp: false,
      authoritative: true,
      reads: 1,
    },
    {
      failure: 'REQUEST_FAILED at 503',
      result: { status: 'error', code: 'REQUEST_FAILED', httpStatus: 503 },
      canTopUp: false,
      authoritative: false,
      reads: 2,
    },
  ])(
    'treats $failure on the rail as the legacy client treats the same status',
    async ({ result, canTopUp, authoritative, reads }) => {
      readCapabilities.mockResolvedValue(result)

      await billingCapabilities.initialize()
      expect(billingCapabilities.canTopUp.value).toBe(canTopUp)
      expect(billingCapabilities.snapshotAuthoritative.value).toBe(
        authoritative,
      )

      await vi.advanceTimersByTimeAsync(600_000)
      expect(readCapabilities.mock.calls.length).toBeGreaterThanOrEqual(reads)
      if (reads === 1) expect(readCapabilities).toHaveBeenCalledOnce()
    },
  )

  it.for([
    {
      failure: 'REQUEST_FAILED with no response',
      result: { status: 'error', code: 'REQUEST_FAILED' },
      sentryMode: 'never',
    },
    {
      failure: 'REQUEST_FAILED at 503',
      result: { status: 'error', code: 'REQUEST_FAILED', httpStatus: 503 },
      sentryMode: 'always',
    },
    {
      failure: 'MALFORMED_RESPONSE with no response status',
      result: { status: 'error', code: 'MALFORMED_RESPONSE' },
      sentryMode: 'always',
    },
  ])(
    'reports $failure on the rail with Sentry mode $sentryMode',
    async ({ result, sentryMode }) => {
      readCapabilities.mockResolvedValue(result)

      await billingCapabilities.initialize()

      expect(mockReportError).toHaveBeenCalledOnce()
      expect(mockReportError).toHaveBeenCalledWith(
        expect.objectContaining({ code: result.code }),
        expect.objectContaining({
          errorType: 'billing_capabilities_read_failure',
          sentryMode,
        }),
      )
    },
  )

  it('retries a read the scope moved on under without reporting it', async () => {
    readCapabilities
      .mockResolvedValueOnce({ status: 'error', code: 'SUPERSEDED' })
      .mockResolvedValueOnce({
        status: 'ok',
        value: capabilitiesResponse(true),
      })

    await billingCapabilities.initialize()
    expect(billingCapabilities.isReady.value).toBe(true)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(false)
    expect(mockReportError).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(60_000)

    expect(readCapabilities).toHaveBeenCalledTimes(2)
    expect(billingCapabilities.snapshotAuthoritative.value).toBe(true)
  })

  it.for([
    { denial: 'payment_past_due' },
    { denial: 'no_funds' },
    { denial: undefined },
  ])(
    'exposes a can_run_workflows denial of $denial as the server sent it',
    async ({ denial }) => {
      readCapabilities.mockResolvedValueOnce({
        status: 'ok',
        value: {
          ...capabilitiesResponse(true),
          denied_reasons: { can_run_workflows: denial },
        },
      })

      await billingCapabilities.initialize()

      expect(billingCapabilities.runWorkflowsDenial.value).toBe(denial)
    },
  )
})

describe('useBillingCapabilities capability gates', () => {
  type Capabilities = BillingCapabilitiesResponse['capabilities']

  let response: BillingCapabilitiesResponse
  let scope: EffectScope | null = null

  beforeEach(() => {
    mockIsCloud.value = true
    railState.rail = null
    response = capabilitiesResponse(true)
    vi.mocked(billingApi.getBillingCapabilities).mockImplementation(() =>
      Promise.resolve(structuredClone(response)),
    )
  })

  afterEach(() => {
    scope?.stop()
    scope = null
    railState.rail = null
  })

  async function mount() {
    scope?.stop()
    scope = effectScope()
    const billingCapabilities = scope.run(() => useBillingCapabilities())!
    await billingCapabilities.initialize()
    return billingCapabilities
  }

  function otherCapabilityFlips(fact: keyof Capabilities) {
    const capabilities = capabilitiesResponse(true).capabilities
    return Object.keys(capabilities)
      .filter(
        (key): key is keyof Capabilities => key in capabilities && key !== fact,
      )
      .map((key) => ({
        name: `a flipped ${key}`,
        apply: () => {
          response.capabilities[key] = !response.capabilities[key]
        },
      }))
  }

  it.for([
    { view: true, manage: false, topUp: false },
    { view: false, manage: true, topUp: true },
  ])(
    'renders the auto top-up card as the served can_view_auto_top_up $view, not can_manage_auto_top_up $manage with can_top_up $topUp',
    async ({ view, manage, topUp }) => {
      response.capabilities.can_view_auto_top_up = view
      response.capabilities.can_manage_auto_top_up = manage
      response.capabilities.can_top_up = topUp

      const billingCapabilities = await mount()

      expect(billingCapabilities.canViewAutoTopUpCard.value).toBe(view)
    },
  )

  it.for([
    { notice: true, topUp: false },
    { notice: false, topUp: true },
  ])(
    'renders the member auto top-up notice as the served can_view_auto_top_up_member_notice $notice, not can_top_up $topUp',
    async ({ notice, topUp }) => {
      response.capabilities.can_view_auto_top_up_member_notice = notice
      response.capabilities.can_top_up = topUp

      const billingCapabilities = await mount()

      expect(billingCapabilities.canViewAutoTopUpMemberNotice.value).toBe(
        notice,
      )
    },
  )

  it.for([
    { served: true, expected: true },
    { served: false, expected: false },
    { served: undefined, expected: false },
  ])(
    'exposes canViewProjectsOwnerNotice as $expected when can_view_projects_owner_notice is $served',
    async ({ served, expected }) => {
      if (served === undefined) {
        delete response.capabilities.can_view_projects_owner_notice
      } else {
        response.capabilities.can_view_projects_owner_notice = served
      }

      const billingCapabilities = await mount()

      expect(billingCapabilities.canViewProjectsOwnerNotice.value).toBe(
        expected,
      )
    },
  )

  it('keeps the auto top-up card independent of the local member role', async () => {
    response.capabilities.can_view_auto_top_up = true
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspace: { id: 'workspace-1', role: 'member' },
    })

    const billingCapabilities = await mount()

    expect(billingCapabilities.canViewAutoTopUpCard.value).toBe(true)
  })

  describe.for([
    ['can_top_up', 'canTopUp'],
    ['can_subscribe_self_serve', 'canSubscribeSelfServe'],
    ['can_cancel', 'canCancel'],
    ['can_reactivate', 'canReactivate'],
    ['can_revert_scheduled_change', 'canRevertScheduledChange'],
    ['can_change_seats', 'canChangeSeats'],
    ['can_manage_members', 'canManageMembers'],
    ['can_invite_members', 'canInviteMembers'],
    ['can_downgrade_to_personal', 'canDowngradeToPersonal'],
  ] as const)('%s', ([fact, gate]) => {
    describeServerFactGate({
      name: gate,
      fact: {
        set: (value) => {
          response.capabilities[fact] = value
        },
      },
      perturbations: [
        {
          name: 'the member role',
          apply: () => {
            Object.assign(useTeamWorkspaceStore(), {
              activeWorkspace: { id: 'workspace-1', role: 'member' },
            })
          },
        },
        {
          name: 'the local distribution',
          apply: () => {
            mockIsCloud.value = false
          },
        },
        ...otherCapabilityFlips(fact),
        {
          name: 'rollout defaults applied',
          apply: () => {
            response.rollout_defaults_applied = {
              can_downgrade_to_personal: true,
              can_subscribe_self_serve: true,
              can_top_up: true,
            }
          },
        },
        {
          name: 'a denied reason',
          apply: () => {
            response.denied_reasons = {
              can_subscribe_self_serve: 'not_workspace_owner',
            }
          },
        },
        {
          name: 'the SDK billing rail',
          apply: () => {
            railState.rail = {
              readCapabilities: vi.fn(() =>
                Promise.resolve({
                  status: 'ok',
                  value: structuredClone(response),
                }),
              ),
            }
          },
        },
      ],
      mount,
      read: (billingCapabilities) => billingCapabilities[gate].value,
    })
  })
})
