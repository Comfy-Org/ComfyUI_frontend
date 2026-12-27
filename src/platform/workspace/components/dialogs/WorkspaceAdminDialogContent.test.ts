import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

import WorkspaceAdminDialogContent from './WorkspaceAdminDialogContent.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

function renderDialog(grant: boolean) {
  const user = userEvent.setup()
  const result = render(WorkspaceAdminDialogContent, {
    props: { memberId: 'mem-1', memberName: 'Jane', grant },
    global: { plugins: [i18n] },
  })
  return { ...result, user }
}

beforeEach(() => {
  vi.mocked(useTeamWorkspaceStore().setMemberWorkspaceAdmin).mockResolvedValue({
    ok: true,
    member: {
      id: 'mem-1',
      name: 'Jane',
      email: 'jane@example.com',
      joinDate: new Date(0),
      role: 'member',
      isOriginalOwner: false,
    },
  })
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
})

describe('WorkspaceAdminDialogContent', () => {
  it('confirms making a member a Workspace admin', async () => {
    const { user } = renderDialog(true)

    expect(
      screen.getByText('workspacePanel.workspaceAdminDialog.grantTitle'),
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'workspacePanel.workspaceAdminDialog.grantConfirm',
      }),
    )

    expect(
      useTeamWorkspaceStore().setMemberWorkspaceAdmin,
    ).toHaveBeenCalledWith('mem-1', true)
    await waitFor(() =>
      expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
        key: 'workspace-admin',
      }),
    )
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'success',
        title: 'workspacePanel.workspaceAdminDialog.grantSuccess',
      }),
    ])
  })

  it('confirms removing the Workspace admin flag', async () => {
    const { user } = renderDialog(false)

    expect(
      screen.getByText('workspacePanel.workspaceAdminDialog.revokeTitle'),
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'workspacePanel.workspaceAdminDialog.revokeConfirm',
      }),
    )

    expect(
      useTeamWorkspaceStore().setMemberWorkspaceAdmin,
    ).toHaveBeenCalledWith('mem-1', false)
  })

  it('keeps the dialog open and shows a text error on failure', async () => {
    vi.mocked(
      useTeamWorkspaceStore().setMemberWorkspaceAdmin,
    ).mockResolvedValue({ ok: false, failure: 'request-failed' })
    const { user } = renderDialog(true)

    await user.click(
      screen.getByRole('button', {
        name: 'workspacePanel.workspaceAdminDialog.grantConfirm',
      }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'error',
          title: 'workspacePanel.workspaceAdminDialog.error',
        }),
      ]),
    )
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
  })

  it('ignores Cancel while the request is pending', async () => {
    vi.mocked(useTeamWorkspaceStore().setMemberWorkspaceAdmin).mockReturnValue(
      new Promise(() => {}),
    )
    const { user } = renderDialog(true)

    await user.click(
      screen.getByRole('button', {
        name: 'workspacePanel.workspaceAdminDialog.grantConfirm',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'g.cancel' }))

    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
  })

  it('does not close a replacement dialog when a late request succeeds', async () => {
    const member = {
      id: 'mem-1',
      name: 'Jane',
      email: 'jane@example.com',
      joinDate: new Date(0),
      role: 'member' as const,
      isOriginalOwner: false,
    }
    let finish!: (outcome: { ok: true; member: typeof member }) => void
    vi.mocked(
      useTeamWorkspaceStore().setMemberWorkspaceAdmin,
    ).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const first = renderDialog(true)
    await first.user.click(
      screen.getByRole('button', {
        name: 'workspacePanel.workspaceAdminDialog.grantConfirm',
      }),
    )
    first.unmount()
    const second = renderDialog(true)

    finish({ ok: true, member })
    await waitFor(() => expect(useToast().toasts).toHaveLength(1))

    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
    second.unmount()
  })
})
