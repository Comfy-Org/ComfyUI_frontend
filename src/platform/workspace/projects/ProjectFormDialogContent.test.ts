import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/composables/auth/useCurrentUser'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  frozenProject,
  projectRoles,
  projectAsOwner
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import ProjectFormDialogContent from '@/platform/workspace/projects/ProjectFormDialogContent.vue'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/composables/auth/useCurrentUser'))
vi.mock(import('@/platform/workspace/api/projectsApi'))

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog')
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false
})

function member(id: string, name: string, email: string) {
  return {
    id,
    name,
    email,
    joinDate: new Date(),
    role: 'member' as const,
    isOriginalOwner: false
  }
}

function renderForm(props: Record<string, unknown> = {}) {
  const user = userEvent.setup()
  const result = render(ProjectFormDialogContent, {
    props,
    global: { plugins: [i18n] }
  })
  return { ...result, user }
}

function refuse(
  status: number,
  code: string,
  details?: Record<string, unknown>
) {
  return new WorkspaceApiError(
    'refused',
    status,
    code,
    undefined,
    undefined,
    undefined,
    details
  )
}

beforeEach(() => {
  vi.mocked(useFeatureFlags().flags).projectsEnabled = true
  Object.assign(useCurrentUser(), {
    userDisplayName: computed(() => 'Alice C'),
    userEmail: computed(() => 'alice@coach.com')
  })
  Object.assign(useTeamWorkspaceStore(), {
    workspaceName: 'COACH',
    members: [
      member('u-alice', 'Alice C', 'alice@coach.com'),
      member('u-ben', 'Ben Ortiz', 'ben@coach.com'),
      member('u-cara', 'Cara Singh', 'cara.singh@coach.com')
    ]
  })
  vi.mocked(useTeamWorkspaceStore().ensureMembersLoaded).mockResolvedValue()
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
})

describe('ProjectFormDialogContent create', () => {
  it('names the project Untitled when the name is left empty', async () => {
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' })
    )

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenCalledWith({
        name: 'Untitled',
        description: '',
        shared_cloud_allowed: true,
        members: []
      })
    )
  })

  it('creates with the typed name, an invited member and own machines only', async () => {
    const onSaved = vi.fn()
    const { user } = renderForm({ onSaved })

    await user.type(
      screen.getByLabelText('projects.form.name'),
      ' Product shots '
    )
    await user.type(
      screen.getByLabelText('projects.members.searchLabel'),
      'ben'
    )
    await user.click(screen.getByRole('button', { name: /Ben Ortiz/ }))
    await user.click(
      screen.getByRole('button', { name: 'projects.members.invite' })
    )
    await user.click(
      screen.getByRole('combobox', { name: 'projects.form.runOn' })
    )
    await user.click(
      await screen.findByRole('option', { name: 'projects.form.runOnOwn' })
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' })
    )

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenCalledWith({
        name: 'Product shots',
        description: '',
        shared_cloud_allowed: false,
        members: [{ user_id: 'u-ben', role: projectRoles.viewer }]
      })
    )
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Product shots' })
    )
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'project-form'
    })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ title: 'projects.create.created' })
    ])
  })

  it('lists the current user as owner and offers only other members', async () => {
    const { user } = renderForm()

    expect(screen.getByText('projects.members.owner')).toBeInTheDocument()
    await user.type(screen.getByLabelText('projects.members.searchLabel'), 'a')

    expect(
      screen.queryByRole('button', { name: /alice@coach.com/ })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Cara Singh/ })).toBeVisible()
  })

  it('keeps Invite disabled until someone is picked', () => {
    renderForm()

    expect(
      screen.getByRole('button', { name: 'projects.members.invite' })
    ).toBeDisabled()
  })

  it('removes an invited member from the list', async () => {
    const { user } = renderForm()
    await user.type(
      screen.getByLabelText('projects.members.searchLabel'),
      'cara'
    )
    await user.click(screen.getByRole('button', { name: /Cara Singh/ }))
    await user.click(
      screen.getByRole('button', { name: 'projects.members.invite' })
    )

    expect(screen.getByText('cara.singh@coach.com')).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'projects.members.remove' })
    )

    expect(screen.queryByText('cara.singh@coach.com')).not.toBeInTheDocument()
  })
})

describe('ProjectFormDialogContent create refusals', () => {
  async function submitRefused(error: WorkspaceApiError) {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(error)
    const view = renderForm()
    await view.user.type(screen.getByLabelText('projects.form.name'), 'Studio')
    await view.user.click(
      screen.getByRole('button', { name: 'projects.create.submit' })
    )
    return view
  }

  it.for<[string, number, string]>([
    ['permission_denied', 403, 'projects.errors.permissionDenied'],
    ['project_name_taken', 409, 'projects.errors.nameTaken'],
    ['invalid_request', 400, 'projects.errors.invalidRequest'],
    ['not_found', 404, 'projects.errors.notFound'],
    ['something_new', 500, 'projects.errors.unknown']
  ])(
    'shows the $0 state as text and keeps the form',
    async ([code, status, text]) => {
      await submitRefused(refuse(status, code))

      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
      expect(screen.getByLabelText('projects.form.name')).toHaveValue('Studio')
    }
  )

  it('marks the name field invalid when the name is taken', async () => {
    await submitRefused(refuse(409, 'project_name_taken'))

    await waitFor(() =>
      expect(screen.getByLabelText('projects.form.name')).toBeInvalid()
    )
  })

  it('names the people who left the workspace', async () => {
    await submitRefused(
      refuse(422, 'not_workspace_member', { user_ids: ['u-ben'] })
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'projects.errors.notWorkspaceMember'
    )
  })

  it('shows the project limit with an upgrade action', async () => {
    const { user } = await submitRefused(refuse(409, 'project_limit_reached'))

    const notice = await screen.findByRole('status')
    expect(within(notice).getByText('projects.limit.title')).toBeVisible()
    await user.click(
      within(notice).getByRole('button', { name: 'projects.limit.upgrade' })
    )
    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalled()
  })

  it('shows the frozen state when the plan no longer includes projects', async () => {
    await submitRefused(refuse(403, 'projects_not_available'))

    const notice = await screen.findByRole('status')
    expect(
      within(notice).getByText('projects.frozen.workspaceTitle')
    ).toBeVisible()
  })

  it('renders server text as text, never as markup', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      new WorkspaceApiError('<img src=x onerror=alert(1)>', 500, 'oops')
    )
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' })
    )

    await screen.findByRole('alert')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })
})

describe('ProjectFormDialogContent edit', () => {
  it('saves the changed name and settings on that project', async () => {
    const onSaved = vi.fn()
    const { user } = renderForm({ project: projectAsOwner, onSaved })

    const name = screen.getByLabelText('projects.form.name')
    await user.clear(name)
    await user.type(name, 'Renamed')
    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' })
    )

    await waitFor(() =>
      expect(projectsApi.update).toHaveBeenCalledWith('proj-studio', {
        name: 'Renamed',
        description: '',
        shared_cloud_allowed: true
      })
    )
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Renamed' })
    )
    expect(screen.queryByText('projects.form.members')).not.toBeInTheDocument()
  })

  it('does not save an empty name', async () => {
    const { user } = renderForm({ project: projectAsOwner })

    await user.clear(screen.getByLabelText('projects.form.name'))

    expect(
      screen.getByRole('button', { name: 'projects.edit.submit' })
    ).toBeDisabled()
  })

  it('shows a frozen project read-only with the frozen message', () => {
    renderForm({ project: frozenProject })

    expect(screen.getByText('projects.frozen.title')).toBeVisible()
    expect(screen.getByLabelText('projects.form.name')).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'projects.edit.submit' })
    ).toBeDisabled()
  })

  it('shows the frozen message when the server refuses the save', async () => {
    vi.mocked(projectsApi.update).mockRejectedValueOnce(
      refuse(403, 'project_frozen')
    )
    const { user } = renderForm({ project: projectAsOwner })

    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' })
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'projects.frozen.message'
    )
  })

  it('does not let someone without write access edit', () => {
    renderForm({
      project: {
        ...projectAsOwner,
        permissions: { ...projectAsOwner.permissions, project: 'read' }
      }
    })

    expect(screen.getByLabelText('projects.form.name')).toBeDisabled()
  })
})
