import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import ProjectCreateBlockedDialogContent from '@/platform/workspace/projects/ProjectCreateBlockedDialogContent.vue'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

function renderDialog(
  reason: 'limit_reached' | 'frozen',
  maxActive: number | undefined = 3,
) {
  const user = userEvent.setup()
  render(ProjectCreateBlockedDialogContent, {
    props: { reason, maxActive },
    global: { plugins: [i18n] },
  })
  return user
}

describe('ProjectCreateBlockedDialogContent', () => {
  it('explains the project limit and offers the upgrade', async () => {
    vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
    useDialogStore().showDialog({
      key: 'project-create-blocked',
      component: defineComponent({ template: '<div />' }),
    })
    const user = renderDialog('limit_reached')

    expect(screen.getByText('projects.limit.title')).toBeVisible()
    expect(screen.queryByText('projects.create.title')).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'projects.limit.upgrade' }),
    )

    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'project-create-blocked',
    })
  })

  it('never shows a zero limit', () => {
    renderDialog('limit_reached', 0)

    expect(screen.getByText('projects.limit.messageNoCount')).toBeVisible()
  })

  it('explains that projects are read-only on a plan without them', () => {
    renderDialog('frozen')

    expect(screen.getByText('projects.frozen.workspaceTitle')).toBeVisible()
    expect(screen.queryByText('projects.limit.title')).not.toBeInTheDocument()
  })

  it('closes on Not now without opening the plans', async () => {
    vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
    const user = renderDialog('limit_reached')

    await user.click(
      screen.getByRole('button', { name: 'projects.limit.notNow' }),
    )

    expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalled()
  })
})

describe('opening the plans from the blocked dialog', () => {
  it('keeps the dialog and says so when the plans do not open', async () => {
    vi.mocked(useSubscriptionDialog().showPricingTable).mockResolvedValueOnce(
      false,
    )
    vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
    const user = renderDialog('limit_reached')

    await user.click(
      screen.getByRole('button', { name: 'projects.limit.upgrade' }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          title: 'The plans could not be opened. Try again.',
        }),
      ]),
    )
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
  })
})
