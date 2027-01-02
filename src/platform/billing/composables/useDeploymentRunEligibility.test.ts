import type { WebSession } from '@comfyorg/account-core/webSession'
import { createBillingApi } from '@comfyorg/billing-core'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { BillingCapabilitiesResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, ref } from 'vue'
import type { EffectScope } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import { billingApi } from '@/platform/billing/api/billingApi'
import {
  paymentRecoveryAvailableFact,
  runWorkflowsDenialFact,
} from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import type { WorkspaceBilling } from '@/platform/billing/composables/useWorkspaceBilling'
import { useWorkspaceBilling } from '@/platform/billing/composables/useWorkspaceBilling'
import { attachCapabilityRevisionInterceptor } from '@/platform/remote/ingest/capabilityRevision'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import {
  loadedEvent,
  reduceDeploymentPick,
} from '@/platform/workspace/deploymentPickState'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { graphCreditsBadges } from '@/systems/badgeSystem'

vi.mock(import('firebase/auth'), { spy: true })
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/billing/composables/useWorkspaceBilling'))
const cloud = vi.hoisted(() => ({ enabled: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return cloud.enabled
  },
}))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/systems/badgeSystem'), { spy: true })

const read = vi.mocked(billingApi.getBillingCapabilities)

function answer(workspaceId = 'ws-1') {
  return {
    ...fromPartial<BillingCapabilitiesResponse>({
      resolved_for: { user_id: 'user-1', workspace_id: workspaceId },
      capabilities: { can_run_workflows: false },
      denied_reasons: { can_run_workflows: 'free_tier_exhausted' },
      expires_at: new Date(Date.now() + 30_000).toISOString(),
    }),
    runnable_deployment_id: 'dep-1',
  }
}

function signIn(id: string) {
  useCloudWebSessionStore().state = {
    phase: 'signed_in',
    session: fromPartial<WebSession>({ user: { id } }),
  }
}

function select(id: string | null, defaultId = 'dep-2') {
  const store = useDeploymentPickStore()
  store.state = reduceDeploymentPick(
    store.state,
    loadedEvent({
      builds_visible: true,
      pick_required: false,
      picked_deployment_id: id ?? undefined,
      pick_source: 'browser',
      default_deployment_id: defaultId,
      items: ['dep-1', 'dep-2'].map((deployment_id) => ({
        deployment_id,
        release_id: 'release',
        created_at: '2026-01-01T00:00:00Z',
        can_start: false,
        status: 'ready',
      })),
    }),
  )
}

function activateWorkspace(id: string) {
  Object.assign(useTeamWorkspaceStore(), {
    workspaceId: id,
    activeWorkspaceId: id,
    activeWorkspace: { id, type: 'personal', role: 'owner' },
  })
}

function setAllowance(remaining: number) {
  useRemoteConfigStore().acceptConfig(
    { free_tier_balance: { allowance: 5, used: 5 - remaining, remaining } },
    true,
  )
}

function setSubscription(
  active: boolean,
  state: 'active' | 'never_subscribed' | 'ended' = 'active',
  tier: SubscriptionInfo['tier'] = 'FREE',
) {
  vi.mocked(useWorkspaceBilling).mockReturnValue(
    fromPartial<WorkspaceBilling>({
      initialize: async () => {},
      subscription: computed(() =>
        fromPartial<SubscriptionInfo>({ isActive: active, tier }),
      ),
      subscriptionState: computed(() => state),
      canAccessSubscriptionFeatures: computed(() => active),
    }),
  )
}

describe('Run on a Free deployment', () => {
  let scope: EffectScope

  async function start() {
    const billing = scope.run(useBillingContext)!
    await billing.initialize()
    await vi.advanceTimersByTimeAsync(0)
    return billing
  }

  beforeEach(() => {
    stubFirebaseAuthHarness()
    scope = effectScope()
    cloud.enabled = true
    vi.stubEnv('VITE_DEPLOYMENT_RUN_ELIGIBILITY', 'true')
    vi.mocked(useFeatureFlags().flags).customDeploymentsEditorEnabled = true
    activateWorkspace('ws-1')
    signIn('user-1')
    select('dep-1')
    setSubscription(true)
    setAllowance(0)
    vi.mocked(graphCreditsBadges).mockReturnValue([])
    useBillingCapabilities().runWorkflowsDenial = runWorkflowsDenialFact(
      'free_tier_exhausted',
    )
    read.mockResolvedValue(answer())
  })

  afterEach(() => {
    scope.stop()
    setSelectedProjectId(undefined)
  })

  it.for([false, true])(
    'hides only the prompt at 5/5 used with the billing SDK enabled = %s',
    async (enabled) => {
      vi.mocked(useFeatureFlags().flags).billingSdkRailEnabled = enabled
      const billing = await start()

      expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
      expect(billing.canRunWorkflows.value).toBe(false)
      expect(read).toHaveBeenCalledOnce()

      select(null)
      expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(read).toHaveBeenCalledOnce()
      expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    },
  )

  it('keeps Run available before 5/5 despite an ordinary funds denial', async () => {
    setAllowance(1)
    useBillingCapabilities().runWorkflowsDenial =
      runWorkflowsDenialFact('no_funds')
    const billing = await start()

    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
    expect(billing.canRunWorkflows.value).toBe(true)
    expect(billing.canAccessSubscriptionFeatures.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it.for(['active', 'never_subscribed'] as const)(
    'requires the selected deployment at 5/5 for a %s Free session',
    async (state) => {
      setSubscription(true, state)
      const billing = await start()

      expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
      expect(billing.canRunWorkflows.value).toBe(false)
      expect(billing.canAccessSubscriptionFeatures.value).toBe(true)

      select('dep-2')
      await vi.advanceTimersByTimeAsync(0)
      expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    },
  )

  it('never uses a deployment to clear a no-funds refusal at 5/5', async () => {
    useBillingCapabilities().runWorkflowsDenial =
      runWorkflowsDenialFact('no_funds')
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps ordinary Cloud at 5/5 on the subscription prompt', async () => {
    select(null)
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps the newer allowance refresh pending when the first one finishes', async () => {
    setAllowance(1)
    const capabilities = useBillingCapabilities()
    capabilities.runWorkflowsDenial = runWorkflowsDenialFact(undefined)
    const billing = await start()

    function deferRefresh() {
      let finish!: () => void
      vi.mocked(capabilities.refresh).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve
        }),
      )
      return finish
    }

    const finishFirst = deferRefresh()
    setAllowance(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.isDeploymentRunPending.value).toBe(true)

    setAllowance(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.isDeploymentRunPending.value).toBe(false)

    const finishSecond = deferRefresh()
    setAllowance(0)
    await vi.advanceTimersByTimeAsync(0)
    finishFirst()
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.isDeploymentRunPending.value).toBe(true)

    finishSecond()
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.isDeploymentRunPending.value).toBe(false)
  })

  it('checks the deployment when the last free run changes the shared denial', async () => {
    setAllowance(1)
    const denial = ref<string>()
    const capabilities = useBillingCapabilities()
    capabilities.runWorkflowsDenial = runWorkflowsDenialFact(denial)
    vi.mocked(capabilities.refresh).mockImplementationOnce(async () => {
      denial.value = 'free_tier_exhausted'
    })
    const billing = await start()
    expect(read).not.toHaveBeenCalled()

    setAllowance(0)
    await vi.advanceTimersByTimeAsync(0)

    expect(billing.canRunWorkflows.value).toBe(false)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
    expect(read).toHaveBeenCalledOnce()
  })

  it.for([
    { editor: false, active: true },
    { editor: true, active: false },
  ])(
    'skips the last-run refresh with editor=$editor and active=$active',
    async ({ editor, active }) => {
      vi.mocked(useFeatureFlags().flags).customDeploymentsEditorEnabled = editor
      setSubscription(active)
      setAllowance(1)
      await start()
      const { refresh } = useBillingCapabilities()

      setAllowance(0)
      await vi.advanceTimersByTimeAsync(0)
      expect(refresh).not.toHaveBeenCalled()
      expect(read).not.toHaveBeenCalled()
    },
  )

  it('leaves remaining ordinary runs alone', async () => {
    setAllowance(1)
    expect((await start()).canRunWorkflows.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('defaults to the existing prompt without a build opt-in', async () => {
    vi.stubEnv('VITE_DEPLOYMENT_RUN_ELIGIBILITY', undefined)
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('needs a signed-in web session even with a matching reply', async () => {
    useCloudWebSessionStore().state = { phase: 'idle' }
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('leaves local execution alone with the build opt-in', async () => {
    cloud.enabled = false
    expect((await start()).canRunWorkflows.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps workflows with partner charges on the prompt', async () => {
    vi.mocked(graphCreditsBadges).mockReturnValue([
      { nodeId: toNodeId(1), price: '$0.05/Run', title: 'Partner' },
    ])
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps inactive subscriptions blocked', async () => {
    setSubscription(false, 'ended')
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it.for([
    { runnable_deployment_id: undefined },
    { runnable_deployment_id: 'dep-2' },
    { resolved_for: { user_id: 'user-2', workspace_id: 'ws-1' } },
    { resolved_for: { user_id: 'user-1', workspace_id: 'ws-2' } },
    { expires_at: 'invalid' },
    { expires_at: '2000-01-01T00:00:00Z' },
    { payment_recovery_available: true },
    { capabilities: { ...answer().capabilities, can_run_workflows: true } },
    { denied_reasons: {} },
    { denied_reasons: { can_run_workflows: 'manual_block' } },
    { denied_reasons: { can_run_workflows: 'subscription_inactive' } },
    { denied_reasons: { can_run_workflows: 'payment_past_due' } },
    { denied_reasons: { can_run_workflows: 'workspace_cap_exceeded' } },
    { denied_reasons: { can_run_workflows: 'user_cap_exceeded' } },
    { denied_reasons: { can_run_workflows: 'project_cap_exceeded' } },
    { denied_reasons: { can_run_workflows: 'no_funds' } },
  ] as const)('keeps the prompt for %j', async (override) => {
    read.mockResolvedValueOnce({ ...answer(), ...override })
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
  })

  it('leaves paid plans on their ordinary Run path', async () => {
    setSubscription(true, 'active', 'PRO')
    expect((await start()).canRunWorkflows.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('requires the deployment editor to be enabled', async () => {
    vi.mocked(useFeatureFlags().flags).customDeploymentsEditorEnabled = false
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps the prompt when the project has no queue permission', async () => {
    useProjectsStore().available = true
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('respects payment recovery in the shared snapshot', async () => {
    useBillingCapabilities().paymentRecoveryAvailable =
      paymentRecoveryAvailableFact(true)
    expect((await start()).showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps a valid grant across tabs but defers hidden reads until return', async () => {
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible')
    const billing = await start()
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledOnce()

    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).toHaveBeenCalledOnce()

    read.mockResolvedValueOnce(answer())
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it('resumes an early renewal on return while the grant is still valid', async () => {
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible')
    const billing = await start()
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(26_000)
    expect(read).toHaveBeenCalledOnce()

    read.mockResolvedValueOnce(answer())
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(4_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it.for([-60_000, 60_000])(
    'uses server time for the grant when the device clock is off by %i ms',
    async (skew) => {
      const serverTime = new Date('2027-01-01T00:00:00Z')
      vi.setSystemTime(serverTime.getTime() + skew)
      const client = axios.create({
        adapter: async (config) => ({
          data: { ...answer(), expires_at: '2027-01-01T00:00:30Z' },
          status: 200,
          statusText: 'OK',
          headers: { date: serverTime.toUTCString() },
          config,
        }),
      })
      const api = createBillingApi({
        client,
        requestAuth: async () => ({}),
        resolveUrl: (route) => route,
        handleError: (error) => {
          throw error
        },
        trackBillingEvent: vi.fn(),
      })
      read.mockImplementationOnce(api.getBillingCapabilities)
      const billing = await start()
      expect(billing.showsSubscribeToRunPrompt.value).toBe(false)

      deferRead()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    },
  )

  it.for([
    { duringRead: 'device sleep', clockJump: 2_000, remaining: 25_000 },
    { duringRead: 'a clock rollback', clockJump: -2_000, remaining: 27_000 },
  ])(
    'expires Run on time despite $duringRead during a delayed response',
    async ({ clockJump, remaining }) => {
      const serverTime = new Date('2027-01-01T00:00:00Z')
      vi.setSystemTime(serverTime)
      read.mockImplementationOnce(async (_signal, onServerDate) => {
        const response = answer()
        await new Promise<void>((resolve) => setTimeout(resolve, 2_000))
        onServerDate?.(serverTime.toUTCString())
        return response
      })
      const billing = await start()
      vi.setSystemTime(Date.now() + clockJump)
      await vi.advanceTimersByTimeAsync(2_000)

      deferRead()
      await vi.advanceTimersByTimeAsync(remaining - 1)
      expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    },
  )

  it('rechecks on focus when the clock has passed expiry before the timer fires', async () => {
    const billing = await start()
    vi.setSystemTime(Date.now() + 31_000)
    window.dispatchEvent(new Event('focus'))
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
  })

  it('withdraws a grant when a mutation changes the capability revision', async () => {
    const billing = await start()
    const client = axios.create({
      adapter: async (config) => ({
        data: {},
        status: 200,
        statusText: 'OK',
        headers: { 'X-Capability-Revision': '2' },
        config,
      }),
    })
    attachCapabilityRevisionInterceptor(client)
    read.mockResolvedValueOnce({ ...answer(), denied_reasons: {} })
    await client.post('/api/billing/subscribe')
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
  })

  it('keeps a fresh answer on focus until the selection changes', async () => {
    const billing = await start()
    window.dispatchEvent(new Event('focus'))
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledOnce()

    setSelectedProjectId('another')
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
  })

  it('expires a short grant before refreshing it at the minimum interval', async () => {
    read.mockResolvedValueOnce({
      ...answer(),
      expires_at: new Date(Date.now() + 1_000).toISOString(),
    })
    const billing = await start()
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(4_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it('keeps Run during renewal and past the original expiry on success', async () => {
    const billing = await start()
    const resolveRenewal = deferRead()
    await vi.advanceTimersByTimeAsync(26_000)
    expect(read).toHaveBeenCalledTimes(2)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)

    resolveRenewal(answer())
    await vi.advanceTimersByTimeAsync(4_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it('keeps a new grant when an abandoned renewal settles', async () => {
    const billing = await start()
    const resolveRenewal = deferRead()
    await vi.advanceTimersByTimeAsync(26_000)
    select(null)
    read.mockResolvedValueOnce(answer())
    select('dep-1')
    await vi.advanceTimersByTimeAsync(0)

    resolveRenewal(answer())
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it('expires on time if renewal stalls and ignores it after a switch', async () => {
    const billing = await start()
    const resolveRenewal = deferRead()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)

    select(null)
    resolveRenewal(answer())
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
  })

  it('withdraws Run immediately when renewal is refused', async () => {
    const billing = await start()
    read.mockResolvedValueOnce({ ...answer(), denied_reasons: {} })
    await vi.advanceTimersByTimeAsync(26_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
  })

  it('backs off repeated short grants without extending either grant', async () => {
    read.mockImplementation(async () => ({
      ...answer(),
      expires_at: new Date(Date.now() + 1_000).toISOString(),
    }))
    const billing = await start()
    await vi.advanceTimersByTimeAsync(6_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    await vi.advanceTimersByTimeAsync(58_000)
    expect(read).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(3)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it('cancels both short-grant timers when leaving and reselecting', async () => {
    read.mockResolvedValueOnce({
      ...answer(),
      expires_at: new Date(Date.now() + 4_000).toISOString(),
    })
    const billing = await start()
    select(null)
    select('dep-1')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('restores Run after a temporary network failure', async () => {
    read.mockRejectedValueOnce(new WorkspaceApiError('offline'))
    const billing = await start()
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it.for([
    { error: new WorkspaceApiError('unavailable', 503), attempts: 2 },
    { error: new WorkspaceApiError('forbidden', 403), attempts: 1 },
    { error: new DOMException('canceled', 'AbortError'), attempts: 1 },
  ])(
    'limits a failed read to $attempts attempt(s) for $error',
    async ({ error, attempts }) => {
      read.mockRejectedValue(error)
      const billing = await start()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(read).toHaveBeenCalledTimes(attempts)
      expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    },
  )

  it('cancels a pending retry when the user switches to Cloud', async () => {
    read.mockRejectedValueOnce(new WorkspaceApiError('offline'))
    const billing = await start()
    select(null)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(read).toHaveBeenCalledOnce()
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
  })

  it('reports one warning per outage across focus and retry reads', async () => {
    const failure = new WorkspaceApiError('unavailable', 503)
    read.mockRejectedValue(failure)
    const billing = await start()
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(reportError).toHaveBeenCalledOnce()

    read.mockResolvedValueOnce(answer())
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(reportError).toHaveBeenCalledTimes(2)
  })

  it('withdraws access at expiry and stays blocked on a failed read', async () => {
    read.mockResolvedValueOnce(answer()).mockRejectedValue(new Error('offline'))
    const billing = await start()
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('drops a current grant on a default change even with the same pick', async () => {
    const billing = await start()
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)

    select('dep-1', 'dep-1')
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
    expect(read).toHaveBeenCalledTimes(2)
  })

  function deferRead() {
    let resolve!: (response: BillingCapabilitiesResponse) => void
    read.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    return resolve
  }

  async function startWithPendingRead() {
    const resolve = deferRead()
    read.mockResolvedValue({ ...answer(), denied_reasons: {} })
    const billing = await start()
    return { billing, resolve }
  }

  it('waits for both capability reads before counting the prompt', async () => {
    const ready = ref(false)
    useBillingCapabilities().isReady = computed(() => ready.value)
    const denial = ref<string>()
    useBillingCapabilities().runWorkflowsDenial = runWorkflowsDenialFact(denial)
    const { billing, resolve } = await startWithPendingRead()
    expect(billing.isDeploymentRunPending.value).toBe(true)

    denial.value = 'free_tier_exhausted'
    ready.value = true
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.isDeploymentRunPending.value).toBe(true)

    resolve(answer())
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.isDeploymentRunPending.value).toBe(false)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it('aborts the old workspace read and ignores a late grant while the picker resets', async () => {
    const { billing, resolve } = await startWithPendingRead()
    activateWorkspace('ws-2')
    await vi.advanceTimersByTimeAsync(0)
    expect(useDeploymentPickStore().state.phase).toBe('idle')
    expect(read.mock.calls[0]?.[0]?.aborted).toBe(true)

    resolve(answer())
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).toHaveBeenCalledOnce()
  })

  it('withdraws a current grant as the workspace changes', async () => {
    const billing = await start()
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
    activateWorkspace('ws-2')
    await vi.advanceTimersByTimeAsync(0)
    expect(useDeploymentPickStore().state.phase).toBe('idle')
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).toHaveBeenCalledOnce()
  })

  it('requires a grant for the current workspace on a fresh page with the same pick', async () => {
    read.mockResolvedValueOnce(answer('ws-2'))
    const billing = await start()
    expect(read).toHaveBeenCalledOnce()
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)

    read.mockResolvedValueOnce(answer('ws-1'))
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledTimes(2)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(false)
  })

  it.for([
    { change: 'project', move: () => setSelectedProjectId('another') },
    { change: 'account', move: () => signIn('user-2') },
    { change: 'pick', move: () => select('dep-2') },
    { change: 'default', move: () => select('dep-1', 'dep-1') },
  ])('discards a late reply after a $change switch', async ({ move }) => {
    const { billing, resolve } = await startWithPendingRead()
    move()
    resolve(answer())
    await vi.advanceTimersByTimeAsync(0)
    expect(billing.showsSubscribeToRunPrompt.value).toBe(true)
    expect(read).toHaveBeenCalledTimes(2)
  })
})
