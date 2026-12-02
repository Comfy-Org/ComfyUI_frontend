import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'

import { i18n } from '@/i18n'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'

import OwnerBudgetRefusalDialog from './OwnerBudgetRefusalDialog.vue'

const workspaceRefusal: OwnerBudgetRefusal = {
  reason: 'workspace_cap_exceeded',
  cap: 'workspace',
  scopeKind: 'workspace',
  spentCredits: 5000,
  limitCredits: 5000,
  resetsAt: '2026-12-15T12:00:00Z',
  otherBudgets: []
}

function renderDialog(
  refusal: OwnerBudgetRefusal,
  onClose = vi.fn(),
  canSetBudgets = true
) {
  return {
    onClose,
    ...render(OwnerBudgetRefusalDialog, {
      props: {
        refusal,
        canSetBudgets: receiveServerFact('can_set_budgets', canSetBudgets),
        onClose
      },
      global: { plugins: [i18n] }
    })
  }
}

function recordBillingEvents() {
  const trackBillingEvent = vi.fn()
  const registry = new TelemetryRegistry()
  registry.registerProvider({ trackBillingEvent })
  setTelemetryRegistry(registry)
  onTestFinished(() => setTelemetryRegistry(null))
  return trackBillingEvent
}

describe('OwnerBudgetRefusalDialog', () => {
  it('names the amounts and the reset date the Owner was served', () => {
    renderDialog(workspaceRefusal)

    expect(
      screen.getByRole('heading', { name: "Your workflow didn't run" })
    ).toBeVisible()
    expect(
      screen.getByText(
        "This workspace has used its budget: 5,000 of 5,000 credits this month. Raise the budget to run now, or wait until Dec 15. Jobs that are already running may also stop if they need more of this budget. Buying credits doesn't raise a budget."
      )
    ).toBeVisible()
  })

  it.for([
    [
      'user',
      "You've used your budget: 5,000 of 5,000 credits this month. Raise it to run now, or wait until Dec 15."
    ],
    [
      'deployment',
      "This deployment has used its budget: 5,000 of 5,000 credits this month, so it's paused. Raise the budget, then start the deployment again."
    ]
  ] as const)('words the %s cap for the Owner', ([cap, sentence]) => {
    renderDialog({ ...workspaceRefusal, cap })

    expect(screen.getByText(sentence, { exact: false })).toBeVisible()
  })

  it('links Raise budget to the platform Budgets tab in a new tab and closes', async () => {
    const { onClose } = renderDialog(workspaceRefusal)
    const link = screen.getByRole('link', { name: 'Raise budget' })
    link.addEventListener('click', (event) => event.preventDefault())

    const url = new URL(link.getAttribute('href') ?? '')
    expect(url.pathname).toBe('/profile/billing')
    expect(url.searchParams.get('tab')).toBe('budgets')
    expect(link).toHaveAttribute('target', '_blank')

    await userEvent.click(link)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('reports Raise budget as a platform handoff to Budgets carrying the link correlation id', async () => {
    const trackBillingEvent = recordBillingEvents()
    renderDialog(workspaceRefusal)
    const link = screen.getByRole('link', { name: 'Raise budget' })
    link.addEventListener('click', (event) => event.preventDefault())
    const correlationId = new URL(
      link.getAttribute('href') ?? ''
    ).searchParams.get('correlation_id')

    await userEvent.click(link)

    expect(correlationId).toBeTruthy()
    expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
      operation: 'platform_handoff',
      stage: 'opened',
      outcome: 'pending',
      correlation_id: correlationId,
      target: 'budgets'
    })
  })

  it('reports nothing when the Owner closes without raising the budget', async () => {
    const trackBillingEvent = recordBillingEvents()
    renderDialog(workspaceRefusal)

    const closeButtons = screen.getAllByRole('button', { name: 'Close' })
    await userEvent.click(closeButtons[closeButtons.length - 1])

    expect(trackBillingEvent).not.toHaveBeenCalled()
  })

  it('reports opening the other budgets once, and nothing when they collapse', async () => {
    const trackBillingEvent = recordBillingEvents()
    renderDialog({
      ...workspaceRefusal,
      otherBudgets: [
        { scopeKind: 'member', spentCredits: 1200, limitCredits: 1000 }
      ]
    })
    const toggle = screen.getByRole('button', {
      name: 'View 1 more budget at its limit'
    })

    await userEvent.click(toggle)
    await userEvent.click(toggle)

    expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
      operation: 'budget_refusal',
      stage: 'other_budgets_expanded',
      outcome: 'pending',
      reason: 'workspace_cap_exceeded'
    })
  })

  it('shows no other-budgets toggle when only one budget is at its limit', () => {
    renderDialog(workspaceRefusal)

    expect(screen.queryByRole('button', { name: /more budget/ })).toBeNull()
  })

  it('lists the other budgets at their limit behind the toggle', async () => {
    renderDialog({
      ...workspaceRefusal,
      otherBudgets: [
        { scopeKind: 'member', spentCredits: 1200, limitCredits: 1000 },
        { scopeKind: 'api_key', spentCredits: 300, limitCredits: 250 }
      ]
    })
    const toggle = screen.getByRole('button', {
      name: 'View 2 more budgets at their limit'
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Member')).toBeNull()
    expect(
      screen.queryByText("Buying credits doesn't raise a budget.", {
        exact: false
      })
    ).toBeNull()

    await userEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const [member, apiKey] = screen.getAllByRole('listitem')
    expect(within(member).getByText('Member')).toBeVisible()
    expect(within(member).getByText('1,200')).toBeVisible()
    expect(within(member).getByText('of 1,000 credits')).toBeVisible()
    expect(within(apiKey).getByText('API key')).toBeVisible()
    expect(within(apiKey).getByText('300')).toBeVisible()
    expect(within(apiKey).getByText('of 250 credits')).toBeVisible()
  })

  it('words the toggle for a single other budget', () => {
    renderDialog({
      ...workspaceRefusal,
      otherBudgets: [
        { scopeKind: 'member', spentCredits: 1200, limitCredits: 1000 }
      ]
    })

    expect(
      screen.getByRole('button', { name: 'View 1 more budget at its limit' })
    ).toBeVisible()
  })

  it('closes from Close', async () => {
    const { onClose } = renderDialog(workspaceRefusal)

    const closeButtons = screen.getAllByRole('button', { name: 'Close' })
    await userEvent.click(closeButtons[closeButtons.length - 1])

    expect(onClose).toHaveBeenCalledOnce()
  })

  it('replaces the shown budget when a later refusal arrives', async () => {
    const { rerender } = renderDialog({ ...workspaceRefusal, cap: 'user' })

    await rerender({
      refusal: {
        ...workspaceRefusal,
        spentCredits: 9000,
        limitCredits: 9000
      }
    })

    expect(
      screen.getByText('This workspace has used its budget: 9,000 of 9,000', {
        exact: false
      })
    ).toBeVisible()
    expect(
      screen.queryByText("You've used your budget", { exact: false })
    ).toBeNull()
  })

  it.for([
    [
      'workspace',
      'This workspace has used its budget: 5,000 of 5,000 credits this month. It can run again on Dec 15.'
    ],
    [
      'user',
      "You've used your budget: 5,000 of 5,000 credits this month. You can run again on Dec 15."
    ],
    [
      'apiKey',
      "The API key you're using has used its budget: 5,000 of 5,000 credits this month. It can run again on Dec 15."
    ],
    [
      'deployment',
      "This deployment has used its budget: 5,000 of 5,000 credits this month, so it's paused. Start it again on Dec 15."
    ]
  ] as const)(
    'offers no Raise budget for the %s cap when Cloud serves can_set_budgets false',
    ([cap, sentence]) => {
      renderDialog({ ...workspaceRefusal, cap }, vi.fn(), false)

      expect(screen.getByText(sentence, { exact: false })).toBeVisible()
      expect(screen.queryByRole('link', { name: 'Raise budget' })).toBeNull()
      expect(screen.queryByText(/Raise/)).toBeNull()
    }
  )
})
