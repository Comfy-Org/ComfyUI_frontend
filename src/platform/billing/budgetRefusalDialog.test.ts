import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'

import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

import BudgetCheckUnavailableDialog from './components/BudgetCheckUnavailableDialog.vue'
import OwnerBudgetRefusalDialog from './components/OwnerBudgetRefusalDialog.vue'
import {
  showBudgetCheckUnavailableDialog,
  showOwnerBudgetRefusalDialog,
  showServedBudgetRefusal,
  trackMemberBudgetRefusalViewed,
} from './budgetRefusalDialog'

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('firebase/auth'))

const memberRefusal: OwnerBudgetRefusal = {
  reason: 'user_cap_exceeded',
  cap: 'user',
  scopeKind: 'member',
  spentCredits: 1000,
  limitCredits: 1000,
  resetsAt: '2026-12-15T12:00:00Z',
  otherBudgets: [],
}

const workspaceRefusal: OwnerBudgetRefusal = {
  ...memberRefusal,
  reason: 'workspace_cap_exceeded',
  cap: 'workspace',
  scopeKind: 'workspace',
  spentCredits: 5000,
  limitCredits: 5000,
}

const resubmits = () => 'resubmitted' as const

function clickTryAgain() {
  const onTryAgain = shownDialogs()[0]?.contentProps.onTryAgain
  if (typeof onTryAgain !== 'function')
    throw new Error('The outage dialog offers no Try again')
  onTryAgain()
}

function shownDialogs() {
  return useDialogStore().dialogStack.filter((d) => d.key === 'budget-refusal')
}

describe('showOwnerBudgetRefusalDialog', () => {
  it('shows the latest refusal when a second one arrives while the first is open', () => {
    showOwnerBudgetRefusalDialog(memberRefusal)
    showOwnerBudgetRefusalDialog(workspaceRefusal)

    const dialogs = shownDialogs()
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0].contentProps.refusal).toEqual(workspaceRefusal)
  })

  it('opens without subscribing to billing capabilities outside the dialog', () => {
    showOwnerBudgetRefusalDialog(workspaceRefusal)

    expect(useBillingCapabilities).not.toHaveBeenCalled()
  })
})

describe('a budget refusal shown when its account or workspace changes', () => {
  it.for([
    {
      change: 'the account changes',
      move: () => useTeamWorkspaceStore().resetForIdentityChange(),
    },
    {
      change: 'the workspace switches',
      move: () =>
        Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' }),
    },
  ])('closes the Owner refusal when $change', async ({ move }) => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })
    showOwnerBudgetRefusalDialog(workspaceRefusal)
    expect(shownDialogs()).toHaveLength(1)

    move()
    await nextTick()

    expect(shownDialogs()).toEqual([])
  })

  it('closes the outage dialog on a Run when the account changes', async () => {
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 1,
      onTryAgain: resubmits,
    })
    expect(shownDialogs()).toHaveLength(1)

    useTeamWorkspaceStore().resetForIdentityChange()
    await nextTick()

    expect(shownDialogs()).toEqual([])
  })

  it('keeps the refusal open while the account and workspace stay the same', async () => {
    showOwnerBudgetRefusalDialog(workspaceRefusal)

    await nextTick()

    expect(shownDialogs()).toHaveLength(1)
  })
})

describe('showServedBudgetRefusal', () => {
  const deploymentBudget = {
    scope_kind: 'deployment',
    resets_at: '2026-12-15T12:00:00Z',
    set_by: 'user-owner',
  }
  const deploymentCapRefusal = {
    error_type: 'budget_exceeded',
    denied_reason: 'deployment_cap_exceeded',
    error: { type: 'PAYMENT_REQUIRED', reason: 'budget_exceeded' },
  }

  it.for([
    {
      served: "an Owner's amounts",
      budget: { ...deploymentBudget, limit_credits: 1000, spent_credits: 1250 },
      shown: [{ cap: 'deployment', spentCredits: 1250, limitCredits: 1000 }],
    },
    {
      served: "a member's view",
      budget: deploymentBudget,
      shown: [],
    },
  ])(
    'opens the Owner refusal only when Cloud served $served',
    ({ budget, shown }) => {
      showServedBudgetRefusal({ ...deploymentCapRefusal, budget })

      expect(
        shownDialogs().map((dialog) => dialog.contentProps.refusal),
      ).toEqual(shown.map((refusal) => expect.objectContaining(refusal)))
    },
  )
})

describe('a budget refusal arriving while another is shown', () => {
  it('replaces an open outage dialog with the Owner refusal', () => {
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 30,
      onTryAgain: resubmits,
    })
    showOwnerBudgetRefusalDialog(workspaceRefusal)

    const dialogs = shownDialogs()
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0].component).toBe(OwnerBudgetRefusalDialog)
    expect(dialogs[0].contentProps.refusal).toEqual(workspaceRefusal)
    expect(dialogs[0].contentProps).not.toHaveProperty('onTryAgain')
  })

  it('replaces an open Owner refusal with the outage dialog', () => {
    showOwnerBudgetRefusalDialog(workspaceRefusal)
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 30,
      onTryAgain: resubmits,
    })

    const dialogs = shownDialogs()
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0].component).toBe(BudgetCheckUnavailableDialog)
    expect(dialogs[0].contentProps).not.toHaveProperty('refusal')
  })

  it('starts a new Try again deadline for each outage', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 0 })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 30,
      onTryAgain: vi.fn(),
    })
    vi.setSystemTime(40_000)
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 5,
      onTryAgain: vi.fn(),
    })

    expect(shownDialogs()[0].contentProps.availableAt).toBe(45_000)
  })

  it('wires Try again to the latest outage', () => {
    const earlierRetry = vi.fn(resubmits)
    const latestRetry = vi.fn(resubmits)
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 30,
      onTryAgain: earlierRetry,
    })
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 5,
      onTryAgain: latestRetry,
    })

    const dialogs = shownDialogs()
    expect(dialogs).toHaveLength(1)
    clickTryAgain()
    expect(latestRetry).toHaveBeenCalledOnce()
    expect(earlierRetry).not.toHaveBeenCalled()
  })
})

describe('budget refusal telemetry', () => {
  function recordBillingEvents() {
    const trackBillingEvent = vi.fn()
    const registry = new TelemetryRegistry()
    registry.registerProvider({ trackBillingEvent })
    setTelemetryRegistry(registry)
    onTestFinished(() => setTelemetryRegistry(null))
    return trackBillingEvent
  }

  const memberCapRefusal = {
    error_type: 'budget_exceeded',
    denied_reason: 'user_cap_exceeded',
    error: { type: 'PAYMENT_REQUIRED', reason: 'budget_exceeded' },
  }

  it.for([
    [
      'with a reset date',
      { budget: { resets_at: '2026-12-15T12:00:00Z' } },
      true,
    ],
    ['without a reset date', {}, false],
  ] as const)(
    'reports the member refusal viewed %s',
    ([, budget, hasResetDate]) => {
      const trackBillingEvent = recordBillingEvents()

      trackMemberBudgetRefusalViewed({ ...memberCapRefusal, ...budget })

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'budget_refusal',
        stage: 'viewed',
        outcome: 'pending',
        reason: 'user_cap_exceeded',
        view: 'member',
        has_reset_date: hasResetDate,
      })
    },
  )

  it.for([
    ['an outage', { error_type: 'budget_check_unavailable' }],
    [
      'an unknown denied_reason',
      { ...memberCapRefusal, denied_reason: 'project_cap_exceeded' },
    ],
    [
      'a refusal that is not a budget cap',
      { error_type: 'subscription_inactive' },
    ],
    ['no refusal', undefined],
  ] as const)('reports nothing for %s', ([, response]) => {
    const trackBillingEvent = recordBillingEvents()

    trackMemberBudgetRefusalViewed(response)

    expect(trackBillingEvent).not.toHaveBeenCalled()
  })

  it('reports the outage viewed once and nothing more until Try again', () => {
    const trackBillingEvent = recordBillingEvents()

    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 30,
      onTryAgain: resubmits,
    })

    expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
      operation: 'budget_check_unavailable',
      stage: 'viewed',
      outcome: 'pending',
    })
  })

  it.for(['resubmitted', 'workflow_changed'] as const)(
    'reports Try again as %s',
    (result) => {
      const trackBillingEvent = recordBillingEvents()
      const onTryAgain = vi.fn(() => result)
      showBudgetCheckUnavailableDialog({ retryAfterSeconds: 0, onTryAgain })
      trackBillingEvent.mockClear()

      clickTryAgain()

      expect(onTryAgain).toHaveBeenCalledOnce()
      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'budget_check_unavailable',
        stage: 'retried',
        outcome: 'pending',
        result,
      })
    },
  )

  it('still resubmits on Try again where no telemetry is registered', () => {
    const onTryAgain = vi.fn(resubmits)
    showBudgetCheckUnavailableDialog({ retryAfterSeconds: 0, onTryAgain })

    clickTryAgain()

    expect(onTryAgain).toHaveBeenCalledOnce()
  })
})
