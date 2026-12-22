import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import ComfyActionbar from '@/components/actionbar/ComfyActionbar.vue'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { i18n } from '@/i18n'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useSettingStore } from '@/platform/settings/settingStore'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import type { WorkspaceDeploymentList } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@/platform/workspace/api/workspaceApi'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: { rootGraph: undefined, isGraphReady: false },
}))
vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
  isDesktop: false,
  isNightly: false,
}))
vi.mock(
  import('@/components/actionbar/ComfyRunButton/ComfyRunButton.vue'),
  async () => {
    const { defineComponent } = await import('vue')
    return {
      default: defineComponent({
        template: '<button type="button">Run</button>',
      }),
    }
  },
)

const STOPPED = 'dep-a1a1a1a1-0000-4000-8000-000000000001'
const BUDGET_MESSAGE = "This deployment's budget has been reached."

const listing: WorkspaceDeploymentList = {
  builds_visible: true,
  pick_required: false,
  items: [
    {
      deployment_id: 'dep-a2a2a2a2-0000-4000-8000-000000000002',
      deployment_name: 'production',
      release_id: 'r-2',
      build_id: 'b-1',
      build_name: 'Studio Build',
      release_version: 2,
      status: 'ready',
      can_start: false,
      created_at: '2026-10-01T00:00:00Z',
    },
    {
      deployment_id: STOPPED,
      deployment_name: 'staging',
      release_id: 'r-1',
      build_id: 'b-1',
      build_name: 'Studio Build',
      release_version: 1,
      status: 'stopped',
      can_start: true,
      created_at: '2026-09-20T00:00:00Z',
    },
  ],
}

const ownerBudget = {
  scope_kind: 'deployment',
  resets_at: '2027-01-15T12:00:00Z',
  set_by: 'user-owner',
  limit_credits: 1000,
  spent_credits: 1250,
}

const ownerRefusal = new WorkspaceApiError(
  BUDGET_MESSAGE,
  402,
  'PAYMENT_REQUIRED',
  undefined,
  'startDeployment',
  undefined,
  undefined,
  {
    code: 'PAYMENT_REQUIRED',
    message: BUDGET_MESSAGE,
    error_type: 'budget_exceeded',
    denied_reason: 'deployment_cap_exceeded',
    error: {
      message: BUDGET_MESSAGE,
      type: 'PAYMENT_REQUIRED',
      reason: 'budget_exceeded',
    },
    budget: ownerBudget,
    blocking_budgets: [ownerBudget],
  },
)

function renderActionbar() {
  const dockedProgressContainer = document.createElement('div')
  document.body.appendChild(dockedProgressContainer)
  onTestFinished(() => dockedProgressContainer.remove())
  render(ComfyActionbar, {
    container: document.body.appendChild(document.createElement('div')),
    props: { dockedProgressContainer, queueOverlayExpanded: false },
    global: {
      plugins: [getActivePinia()!, i18n],
      stubs: {
        QueueInlineProgress: true,
        FreeTierQuota: true,
        PartnerNodesRunCaption: true,
      },
    },
  })
  return userEvent.setup({ pointerEventsCheck: 0 })
}

function shownBudgetRefusals() {
  return useDialogStore().dialogStack.filter((d) => d.key === 'budget-refusal')
}

describe('ComfyActionbar, a Start refused by a budget', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    useSettingStore().settingValues = {
      'Comfy.UseNewMenu': 'Top',
      'Comfy.DeploymentSwitcher.Seen': true,
    }
    Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
    Object.assign(useFeatureFlags().flags, {
      deploymentStartEnabled: true,
      workspaceBudgetsHardCapsEnabled: true,
      billingNewUxEnabled: true,
    })
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue(listing)
  })

  it("opens the Owner's budget refusal even when the menu closed before the refusal arrived", async () => {
    let refuse: (err: unknown) => void = () => {}
    vi.mocked(workspaceApi.startDeployment).mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject
      }),
    )
    const user = renderActionbar()
    await user.click(await screen.findByTestId('deployment-switcher-trigger'))
    await user.click(
      await screen.findByRole('menuitemradio', {
        name: 'Start Studio Build · staging',
      }),
    )

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    refuse(ownerRefusal)

    await waitFor(() =>
      expect(
        shownBudgetRefusals().map((dialog) => dialog.contentProps.refusal),
      ).toEqual([
        expect.objectContaining({
          cap: 'deployment',
          spentCredits: 1250,
          limitCredits: 1000,
        }),
      ]),
    )
  })

  it('opens no budget refusal for the previous account when the account changes while Start is pending', async () => {
    let refuse: (err: unknown) => void = () => {}
    vi.mocked(workspaceApi.startDeployment).mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject
      }),
    )
    const user = renderActionbar()
    const start = vi.spyOn(useDeploymentStartStore(), 'start')
    await user.click(await screen.findByTestId('deployment-switcher-trigger'))
    await user.click(
      await screen.findByRole('menuitemradio', {
        name: 'Start Studio Build · staging',
      }),
    )

    useTeamWorkspaceStore().resetForIdentityChange()
    refuse(ownerRefusal)
    await start.mock.results[0].value

    expect(shownBudgetRefusals()).toEqual([])
  })

  it("removes an open Owner's budget refusal when the account changes", async () => {
    vi.mocked(workspaceApi.startDeployment).mockRejectedValue(ownerRefusal)
    const user = renderActionbar()
    await user.click(await screen.findByTestId('deployment-switcher-trigger'))
    await user.click(
      await screen.findByRole('menuitemradio', {
        name: 'Start Studio Build · staging',
      }),
    )
    await waitFor(() => expect(shownBudgetRefusals()).toHaveLength(1))

    useTeamWorkspaceStore().resetForIdentityChange()

    await waitFor(() => expect(shownBudgetRefusals()).toEqual([]))
  })
})
