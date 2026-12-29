import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { useDeploymentStartStore } from './deploymentStartStore'

vi.mock(import('@/platform/workspace/api/workspaceApi'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('firebase/auth'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const DEPLOYMENT = 'dep-1'
const BUDGET_MESSAGE = "This deployment's budget has been reached."
const RESETS_AT = '2027-01-01T00:00:00Z'

const memberBudget = {
  scope_kind: 'deployment',
  resets_at: RESETS_AT,
  set_by: 'user-owner',
}
const ownerBudget = {
  ...memberBudget,
  limit_credits: 1000,
  spent_credits: 1250,
}

function budgetRefusal(fields: Record<string, unknown>) {
  return {
    code: 'PAYMENT_REQUIRED',
    message: BUDGET_MESSAGE,
    error_type: 'budget_exceeded',
    denied_reason: 'deployment_cap_exceeded',
    error: {
      message: BUDGET_MESSAGE,
      type: 'PAYMENT_REQUIRED',
      reason: 'budget_exceeded',
    },
    budget: memberBudget,
    ...fields,
  }
}

function refusedWith(body: unknown) {
  return new WorkspaceApiError(
    BUDGET_MESSAGE,
    402,
    'PAYMENT_REQUIRED',
    undefined,
    'startDeployment',
    undefined,
    undefined,
    body,
  )
}

describe('useDeploymentStartStore', () => {
  beforeEach(() => {
    Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
    Object.assign(useFeatureFlags().flags, {
      workspaceBudgetsHardCapsEnabled: true,
      billingNewUxEnabled: true,
    })
  })

  it.for([
    {
      served: 'a member view of a deployment budget',
      body: budgetRefusal({}),
      refused: {
        reason: 'budget',
        budgetLine: { key: 'subscription.plansLink.budgetRefused.deployment' },
      },
      handsBack: true,
    },
    {
      served: "an Owner's amounts for a deployment budget",
      body: budgetRefusal({
        budget: ownerBudget,
        blocking_budgets: [ownerBudget],
      }),
      refused: {
        reason: 'budget',
        budgetLine: {
          owner: {
            reason: 'deployment_cap_exceeded',
            cap: 'deployment',
            scopeKind: 'deployment',
            spentCredits: 1250,
            limitCredits: 1000,
            resetsAt: RESETS_AT,
            otherBudgets: [],
          },
        },
      },
      handsBack: true,
    },
    {
      served: 'a workspace budget with its reset date',
      body: budgetRefusal({
        denied_reason: 'workspace_cap_exceeded',
        budget: { ...memberBudget, scope_kind: 'workspace' },
      }),
      refused: {
        reason: 'budget',
        budgetLine: {
          key: 'subscription.plansLink.budgetRefused.workspace',
          resetsAt: RESETS_AT,
        },
      },
      handsBack: true,
    },
    {
      served: 'a manual block',
      body: {
        code: 'PAYMENT_REQUIRED',
        message: 'deployment spend cap reached',
      },
      refused: { reason: 'noCredits' },
      handsBack: false,
    },
    {
      served: 'a budget refusal while budget caps are not read',
      body: budgetRefusal({}),
      flags: { workspaceBudgetsHardCapsEnabled: false },
      refused: { reason: 'noCredits' },
      handsBack: false,
    },
    {
      served: 'a budget refusal outside the new billing UX',
      body: budgetRefusal({}),
      flags: { billingNewUxEnabled: false },
      refused: {
        reason: 'budget',
        budgetLine: { key: 'subscription.plansLink.budgetRefused.deployment' },
      },
      handsBack: false,
    },
  ])(
    'refuses a Start that the server answers with $served',
    async ({ body, flags, refused, handsBack }) => {
      Object.assign(useFeatureFlags().flags, flags)
      vi.mocked(workspaceApi.startDeployment).mockRejectedValue(
        refusedWith(body),
      )
      const store = useDeploymentStartStore()
      const handedOn = vi.fn()
      store.onBudgetRefused(handedOn)

      await store.start(DEPLOYMENT)

      expect(store.starts.get(DEPLOYMENT)).toEqual({
        phase: 'refused',
        message: BUDGET_MESSAGE,
        ...refused,
      })
      expect(handedOn.mock.calls).toEqual(handsBack ? [[body]] : [])
    },
  )

  it.for([
    {
      change: 'the account changes',
      move: () => useTeamWorkspaceStore().resetForIdentityChange(),
    },
    {
      change: 'the workspace changes',
      move: () =>
        Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-2' }),
    },
  ])(
    "drops an Owner's budget refusal that arrives after $change",
    async ({ move }) => {
      let refuse: (err: unknown) => void = () => {}
      vi.mocked(workspaceApi.startDeployment).mockReturnValue(
        new Promise((_resolve, reject) => {
          refuse = reject
        }),
      )
      const store = useDeploymentStartStore()
      const handedOn = vi.fn()
      store.onBudgetRefused(handedOn)

      const started = store.start(DEPLOYMENT)
      move()
      refuse(
        refusedWith(
          budgetRefusal({
            budget: ownerBudget,
            blocking_budgets: [ownerBudget],
          }),
        ),
      )
      await started

      expect(handedOn).not.toHaveBeenCalled()
      expect(store.starts.has(DEPLOYMENT)).toBe(false)
    },
  )

  it('still delivers the refusal for its workspace after a switch to another workspace fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    vi.mocked(workspaceApi.startDeployment).mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject
      }),
    )
    const store = useDeploymentStartStore()
    const handedOn = vi.fn()
    store.onBudgetRefused(handedOn)
    const body = budgetRefusal({
      budget: ownerBudget,
      blocking_budgets: [ownerBudget],
    })

    const workspaceStore = useTeamWorkspaceStore()
    const transitionBefore = workspaceStore.workspaceTransitionGeneration

    const started = store.start(DEPLOYMENT)
    await expect(workspaceStore.switchWorkspace('ws-missing')).rejects.toThrow()
    expect(workspaceStore.workspaceTransitionGeneration).toBeGreaterThan(
      transitionBefore,
    )
    refuse(refusedWith(body))
    await started

    expect(handedOn).toHaveBeenCalledExactlyOnceWith(body)
    expect(store.starts.get(DEPLOYMENT)).toMatchObject({
      phase: 'refused',
      reason: 'budget',
    })
  })
})
