import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { useDialogStore } from '@/stores/dialogStore'

import BudgetCheckUnavailableDialog from './components/BudgetCheckUnavailableDialog.vue'
import OwnerBudgetRefusalDialog from './components/OwnerBudgetRefusalDialog.vue'
import {
  showBudgetCheckUnavailableDialog,
  showOwnerBudgetRefusalDialog
} from './budgetRefusalDialog'

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

const memberRefusal: OwnerBudgetRefusal = {
  cap: 'user',
  scopeKind: 'member',
  spentCredits: 1000,
  limitCredits: 1000,
  resetsAt: '2026-12-15T12:00:00Z',
  otherBudgets: []
}

const workspaceRefusal: OwnerBudgetRefusal = {
  ...memberRefusal,
  cap: 'workspace',
  scopeKind: 'workspace',
  spentCredits: 5000,
  limitCredits: 5000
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

describe('a budget refusal arriving while another is shown', () => {
  it('replaces an open outage dialog with the Owner refusal', () => {
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 30,
      onTryAgain: vi.fn()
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
      onTryAgain: vi.fn()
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
      onTryAgain: vi.fn()
    })
    vi.setSystemTime(40_000)
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 5,
      onTryAgain: vi.fn()
    })

    expect(shownDialogs()[0].contentProps.availableAt).toBe(45_000)
  })

  it('wires Try again to the latest outage', () => {
    const earlierRetry = vi.fn()
    const latestRetry = vi.fn()
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 30,
      onTryAgain: earlierRetry
    })
    showBudgetCheckUnavailableDialog({
      retryAfterSeconds: 5,
      onTryAgain: latestRetry
    })

    const dialogs = shownDialogs()
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0].contentProps.onTryAgain).toBe(latestRetry)
  })
})
