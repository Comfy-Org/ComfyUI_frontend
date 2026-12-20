import { fromPartial } from '@total-typescript/shoehorn'
import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { createI18n } from 'vue-i18n'

import type { FirebaseIdentity } from '@comfyorg/account-core/firebase'
import { reportError } from '@comfyorg/telemetry/reportError'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import {
  readAccountDeletionEligibility,
  requestAccountDeletion,
} from '@/platform/account/deletion/accountDeletionApi'
import type {
  AccountDeletionBlocker,
  DeletionRequestOutcome,
  EligibilityRead,
} from '@/platform/account/deletion/accountDeletionApi'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useDialogStore } from '@/stores/dialogStore'

import { DELETE_ACCOUNT_DIALOG_KEY } from '@/platform/account/deletion/constants'
import DeleteAccountDialogContent from './DeleteAccountDialogContent.vue'

const { askForFreshSignIn } = vi.hoisted(() => ({
  askForFreshSignIn: vi.fn(),
}))

vi.mock(import('@/platform/auth/firebaseIdentity'), () => ({
  firebaseIdentity: fromPartial<FirebaseIdentity>({
    onUserChanged: () => () => {},
    onTokenChanged: () => () => {},
    currentUser: () => null,
  }),
}))

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/account/deletion/accountDeletionApi'), () => ({
  readAccountDeletionEligibility: vi.fn(),
  requestAccountDeletion: vi.fn(),
}))
vi.mock(import('@/platform/auth/composables/useFreshSignIn'), () => ({
  useFreshSignIn: () => ({ askForFreshSignIn }),
}))
vi.mock(import('vue-router'), () => ({
  useRouter: () =>
    ({
      resolve: ({ name }: { name: string }) => ({ href: `/route/${name}` }),
    }) as never,
}))

const EMAIL = 'me@example.com'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function eligibility(
  canDelete: boolean,
  blockers: AccountDeletionBlocker[] = [],
): EligibilityRead {
  return {
    ok: true,
    canDelete: receiveServerFact('can_delete_account', canDelete),
    blockers,
  }
}

async function renderDialog(read: EligibilityRead) {
  vi.mocked(readAccountDeletionEligibility).mockResolvedValue(read)
  const user = userEvent.setup()
  render(DeleteAccountDialogContent, {
    props: { email: EMAIL },
    global: { plugins: [i18n] },
  })
  return user
}

function deleteButton() {
  return screen.getByRole('button', { name: 'Delete account' })
}

async function typeEmailAndDelete(
  user: ReturnType<typeof userEvent.setup>,
  outcome: DeletionRequestOutcome,
  typed = EMAIL,
) {
  vi.mocked(requestAccountDeletion).mockResolvedValue(outcome)
  await user.type(
    await screen.findByLabelText(`Type ${EMAIL} to confirm`),
    typed,
  )
  await user.click(deleteButton())
}

describe('DeleteAccountDialogContent', () => {
  beforeEach(() => {
    vi.spyOn(useAuthStore(), 'logout').mockResolvedValue()
    vi.stubGlobal('location', { assign: vi.fn() })
  })

  it('lists what deletion removes', async () => {
    await renderDialog(eligibility(true))

    expect(
      screen.getByText(
        'Deleting your Comfy account removes it from Comfy Cloud and the Comfy Registry. It removes:',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Workflows and files you made in team workspaces stay with the team, without your name.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Any unused credits')).toBeInTheDocument()
    expect(screen.getByText("You can't undo this.")).toBeInTheDocument()
  })

  it('shows each blocker ingest returned, with its next step, and no way to submit', async () => {
    await renderDialog(
      eligibility(false, [
        'billing_active',
        'team_workspace_owner',
        'self_serve_unavailable',
      ]),
    )

    expect(
      await screen.findByText(
        'Cancel your paid plan and wait for it to end. If a payment is pending or failed, settle it first.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Delete the team workspaces you own.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Contact support@comfy.org to finish deleting your account.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByLabelText(`Type ${EMAIL} to confirm`),
    ).not.toBeInTheDocument()
    expect(deleteButton()).toBeDisabled()
  })

  it('keeps Delete disabled when the eligibility read fails', async () => {
    await renderDialog({ ok: false })

    expect(
      await screen.findByText(
        "We couldn't check whether your account can be deleted. Try again later.",
      ),
    ).toBeInTheDocument()
    expect(deleteButton()).toBeDisabled()
  })

  it('enables Delete only once the email is typed back', async () => {
    const user = await renderDialog(eligibility(true))
    const input = await screen.findByLabelText(`Type ${EMAIL} to confirm`)

    expect(deleteButton()).toBeDisabled()
    await user.type(input, 'me@example.co')
    expect(deleteButton()).toBeDisabled()
    await user.type(input, 'M')
    expect(deleteButton()).toBeEnabled()
  })

  it('signs out and opens the confirmation page after the request', async () => {
    const user = await renderDialog(eligibility(true))

    await typeEmailAndDelete(
      user,
      { status: 'requested' },
      ` ${EMAIL.toUpperCase()} `,
    )

    expect(requestAccountDeletion).toHaveBeenCalledWith(EMAIL.toUpperCase())
    expect(useAuthStore().logout).toHaveBeenCalledOnce()
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'delete-account',
    })
    expect(location.assign).toHaveBeenCalledWith('/route/cloud-account-deleted')
  })

  it('asks for a fresh sign-in when the last one is too old', async () => {
    const user = await renderDialog(eligibility(true))

    await typeEmailAndDelete(user, { status: 'recent_sign_in_required' })

    expect(askForFreshSignIn).toHaveBeenCalledOnce()
    expect(useAuthStore().logout).not.toHaveBeenCalled()
    expect(location.assign).not.toHaveBeenCalled()
  })

  it('shows the blockers ingest found on submit', async () => {
    const user = await renderDialog(eligibility(true))

    await typeEmailAndDelete(user, {
      status: 'blocked',
      blockers: ['team_workspace_owner'],
    })

    expect(
      await screen.findByText('Delete the team workspaces you own.'),
    ).toBeInTheDocument()
    expect(useAuthStore().logout).not.toHaveBeenCalled()
  })

  it('asks a session-only tab to sign in before it sends anything', async () => {
    Object.assign(useCurrentUser(), {
      needsFirebaseSignIn: computed(() => true),
    })
    const user = await renderDialog(eligibility(true))

    await typeEmailAndDelete(user, { status: 'requested' })

    expect(askForFreshSignIn).toHaveBeenCalledOnce()
    expect(requestAccountDeletion).not.toHaveBeenCalled()
  })

  it('leaves the session alone when the tab switches accounts mid-request', async () => {
    const authStore = useAuthStore()
    const logout = vi.spyOn(authStore, 'logout')
    let answer!: (outcome: DeletionRequestOutcome) => void
    vi.mocked(requestAccountDeletion).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    )
    const user = await renderDialog(eligibility(true))

    await user.type(
      await screen.findByLabelText(`Type ${EMAIL} to confirm`),
      EMAIL,
    )
    await user.click(deleteButton())
    vi.spyOn(authStore, 'userId', 'get').mockReturnValue('someone-else')
    answer({ status: 'requested' })

    await vi.waitFor(() =>
      expect(useDialogStore().closeDialog).toHaveBeenCalled(),
    )
    expect(logout).not.toHaveBeenCalled()
    expect(location.assign).not.toHaveBeenCalled()
  })

  it('locks every way out of the dialog while ingest answers', async () => {
    let answer!: (outcome: DeletionRequestOutcome) => void
    vi.mocked(requestAccountDeletion).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    )
    const dialogStore = useDialogStore()
    const update = vi.spyOn(dialogStore, 'updateDialog')
    const user = await renderDialog(eligibility(true))

    await user.type(
      await screen.findByLabelText(`Type ${EMAIL} to confirm`),
      EMAIL,
    )
    await user.click(deleteButton())

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(update).toHaveBeenLastCalledWith({
      key: DELETE_ACCOUNT_DIALOG_KEY,
      dialogComponentProps: {
        closable: false,
        dismissOnPointerDownOutside: false,
      },
    })
    expect(dialogStore.closeDialog).not.toHaveBeenCalled()

    answer({ status: 'email_mismatch' })

    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled(),
    )
    expect(update).toHaveBeenLastCalledWith({
      key: DELETE_ACCOUNT_DIALOG_KEY,
      dialogComponentProps: {
        closable: true,
        dismissOnPointerDownOutside: true,
      },
    })
  })

  it('opens the confirmation page and reports it when sign-out fails', async () => {
    vi.spyOn(useAuthStore(), 'logout').mockRejectedValue(new Error('storage'))
    const user = await renderDialog(eligibility(true))

    await typeEmailAndDelete(user, { status: 'requested' })

    await vi.waitFor(() =>
      expect(location.assign).toHaveBeenCalledWith(
        '/route/cloud-account-deleted',
      ),
    )
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'account_deletion_sign_out_failed',
      }),
    )
  })

  it('sends a Desktop app user to the web, where a fresh sign-in is possible', async () => {
    vi.stubGlobal('__comfyDesktop2', {})
    await renderDialog(eligibility(true))

    expect(
      await screen.findByText(
        "You can't delete your account from the Desktop app. Open cloud.comfy.org in your web browser, sign in, then go to Settings, Account.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByLabelText(`Type ${EMAIL} to confirm`),
    ).not.toBeInTheDocument()
    expect(deleteButton()).toBeDisabled()
    expect(readAccountDeletionEligibility).not.toHaveBeenCalled()
  })

  it('tells a directory-managed user to contact support', async () => {
    await renderDialog(eligibility(false, ['managed_by_organization']))

    expect(
      await screen.findByText(
        'Your company manages this account through single sign-on. Contact support@comfy.org to delete it.',
      ),
    ).toBeInTheDocument()
  })

  it('says so when ingest rejects the email', async () => {
    const user = await renderDialog(eligibility(true))

    await typeEmailAndDelete(user, { status: 'email_mismatch' })

    expect(
      await screen.findByText("That email doesn't match your account."),
    ).toBeInTheDocument()
    expect(useAuthStore().logout).not.toHaveBeenCalled()
  })
})
