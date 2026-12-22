import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { capturePreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { useDialogStore } from '@/stores/dialogStore'

import InviteWrongAccountDialogContent from './InviteWrongAccountDialogContent.vue'

vi.mock(import('firebase/auth'), { spy: true })

vi.mock(import('@/platform/auth/composables/useAuthActions'))

vi.mock(import('@/platform/navigation/preservedQueryManager'), {
  spy: true,
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

function renderComponent() {
  return render(InviteWrongAccountDialogContent, {
    props: { inviteToken: 'tok-403' },
    global: { plugins: [i18n] },
  })
}

describe('InviteWrongAccountDialogContent', () => {
  beforeEach(() => {
    stubFirebaseAuthHarness()
  })

  it('re-stashes the invite token before the app-level sign-out on Switch account', async () => {
    renderComponent()

    await userEvent.click(
      screen.getByRole('button', {
        name: 'workspacePanel.inviteLinks.switchAccount',
      }),
    )

    expect(capturePreservedQuery).toHaveBeenCalledWith(
      'invite',
      { invite: 'tok-403' },
      ['invite'],
    )
    expect(useAuthActions().logout).toHaveBeenCalled()
    expect(
      vi.mocked(capturePreservedQuery).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(useAuthActions().logout).mock.invocationCallOrder[0],
    )
    expect(useAuthStore().logout).not.toHaveBeenCalled()
  })

  it('renders the generic body when no signed-in email is available', () => {
    renderComponent()

    expect(
      screen.getByText('workspacePanel.inviteLinks.wrongAccountBodyGeneric'),
    ).toBeInTheDocument()
  })

  it('disables Switch account while the sign-out is pending', async () => {
    let resolveLogout!: (signedOut: boolean) => void
    vi.mocked(useAuthActions().logout).mockImplementation(
      () => new Promise<boolean>((resolve) => (resolveLogout = resolve)),
    )
    renderComponent()

    const switchButton = screen.getByRole('button', {
      name: 'workspacePanel.inviteLinks.switchAccount',
    })
    await userEvent.click(switchButton)

    expect(switchButton).toBeDisabled()
    expect(switchButton).toHaveAttribute('aria-busy', 'true')

    resolveLogout(true)
    await waitFor(() => expect(switchButton).not.toBeDisabled())
  })

  it('dismisses without signing out on Got it', async () => {
    renderComponent()

    await userEvent.click(
      screen.getByRole('button', {
        name: 'workspacePanel.inviteLinks.invalidDismiss',
      }),
    )

    expect(useAuthActions().logout).not.toHaveBeenCalled()
    expect(capturePreservedQuery).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'invite-wrong-account',
    })
  })
})
