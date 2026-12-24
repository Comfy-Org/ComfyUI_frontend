import type { Project } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { cloneDeep } from 'es-toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  frozenProject,
  listProjectsByRole,
  projectRoles,
  projectAsOwner,
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import ProjectFormDialogContent from '@/platform/workspace/projects/ProjectFormDialogContent.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  trackProjectCreated,
  trackProjectUpdated,
} from '@/platform/workspace/projects/projectsTelemetry'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/projects/projectsTelemetry'), {
  spy: true,
})

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      projects: {
        form: {
          untitledDefault: 'Untitled {number}',
        },
      },
    },
  },
  missingWarn: false,
  fallbackWarn: false,
})

function member(id: string, name: string, email: string) {
  return {
    id,
    name,
    email,
    joinDate: new Date(),
    role: 'member' as const,
    isOriginalOwner: false,
  }
}

function renderForm(props: Record<string, unknown> = {}) {
  const user = userEvent.setup()
  const result = render(ProjectFormDialogContent, {
    props,
    global: { plugins: [i18n] },
  })
  return { ...result, user }
}

function refuse(
  status: number,
  code: string,
  details?: Record<string, unknown>,
) {
  return new WorkspaceApiError(
    'refused',
    status,
    code,
    undefined,
    undefined,
    undefined,
    details,
  )
}

beforeEach(async () => {
  vi.mocked(projectsApi.list).mockImplementation(async () => {
    const listing = cloneDeep(listProjectsByRole.owner)
    return {
      ...listing,
      projects: [
        ...listing.projects,
        { ...cloneDeep(projectAsOwner), id: 'proj-created' },
      ],
    }
  })
  await useProjectsStore().load()
  vi.mocked(projectsApi.list).mockClear()
  Object.assign(useCurrentUser(), {
    userDisplayName: computed(() => 'Alice C'),
    userEmail: computed(() => 'alice@example.com'),
    resolvedUserInfo: computed(() => ({ id: 'u-alice' })),
  })
  Object.assign(useTeamWorkspaceStore(), {
    workspaceName: 'COACH',
    membersLoaded: true,
    members: [
      member('u-alice', 'Alice C', 'alice@example.com'),
      member('u-ben', 'Ben Ortiz', 'ben@example.com'),
      member('u-cara', 'Cara Singh', 'cara.singh@example.com'),
    ],
  })
  vi.mocked(useTeamWorkspaceStore().ensureMembersLoaded).mockResolvedValue()
  vi.mocked(useTeamWorkspaceStore().fetchMembers).mockResolvedValue([])
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
  vi.mocked(useProjectSwitchStore().switchToOutcome).mockResolvedValue(
    'switched',
  )
})

function memberSearch() {
  return screen.getByRole<HTMLInputElement>('combobox', {
    name: 'projects.members.searchLabel',
  })
}

function chipRemoveButtons() {
  return screen.queryAllByRole('button', { name: 'projects.members.remove' })
}

function chips() {
  return screen.queryAllByTestId('project-member-chip')
}

function chipNames() {
  return chips().map((chip) => chip.textContent.trim())
}

function highlightedChip() {
  return chips().find((chip) => chip.getAttribute('aria-current') === 'true')
}

function highlightedChipName() {
  return highlightedChip()?.textContent.trim()
}

async function pickBenAndCara(user: ReturnType<typeof userEvent.setup>) {
  await user.click(memberSearch())
  await user.click(await screen.findByRole('option', { name: /Ben Ortiz/ }))
  await user.click(screen.getByRole('option', { name: /Cara Singh/ }))
}

function addedMemberEmails() {
  return screen
    .getAllByRole('listitem')
    .filter((item) => item.dataset.testid !== 'project-member-chip')
    .slice(1)
    .map((row) => within(row).getAllByText(/@/)[0].textContent.trim())
}

async function pickMember(
  user: ReturnType<typeof userEvent.setup>,
  query: string,
  name: RegExp,
) {
  await user.type(memberSearch(), query)
  await user.click(await screen.findByRole('option', { name }))
}

async function inviteMember(
  user: ReturnType<typeof userEvent.setup>,
  query: string,
  name: RegExp,
) {
  await pickMember(user, query, name)
  await user.click(
    screen.getByRole('button', { name: 'projects.members.invite' }),
  )
}

describe('ProjectFormDialogContent create', () => {
  it('creates Untitled 1 when the name is left empty', async () => {
    const { user } = renderForm()
    const create = screen.getByRole('button', {
      name: 'projects.create.submit',
    })

    expect(create).toBeEnabled()
    await user.click(create)

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Untitled 1' }),
      ),
    )
  })

  it('fills the lowest free Untitled number gap', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce({
      projects: [
        { ...projectAsOwner, id: 'p-1', name: 'Untitled 1' },
        { ...projectAsOwner, id: 'p-3', name: 'Untitled 3' },
      ],
      projects_in_use: true,
      can_run_in_default_project: true,
      members_run_in_default_project: true,
      can_change_members_run_in_default_project: false,
      quota: listProjectsByRole.owner.quota,
    })
    await useProjectsStore().load()

    const { user } = renderForm()
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Untitled 2' }),
      ),
    )
  })

  it('retries with the next Untitled number on a name conflict', async () => {
    vi.mocked(projectsApi.create)
      .mockRejectedValueOnce(refuse(409, 'project_name_taken'))
      .mockResolvedValueOnce({ ...projectAsOwner, name: 'Untitled 2' })

    const { user } = renderForm()
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ name: 'Untitled 1' }),
      ),
    )
    expect(projectsApi.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ name: 'Untitled 2' }),
    )
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'project-form',
    })
  })

  it('stops retrying Untitled names after 20 conflicts and shows the error', async () => {
    vi.mocked(projectsApi.create).mockRejectedValue(
      refuse(409, 'project_name_taken'),
    )

    const { user } = renderForm()
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'projects.errors.nameTaken',
    )
    expect(projectsApi.create).toHaveBeenCalledTimes(20)
  })

  it('switches into the new project after closing the dialog and toasting', async () => {
    const order: string[] = []
    vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {
      order.push('close')
    })
    vi.mocked(useProjectSwitchStore().switchToOutcome).mockImplementation(
      async () => {
        order.push('switch')
        return 'switched'
      },
    )
    const { user } = renderForm()

    await user.type(screen.getByLabelText('projects.form.name'), 'Winter')
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalledOnce(),
    )
    const created = vi.mocked(projectsApi.create).mock.results[0]
    expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalledWith(
      (await created.value).id,
    )
    expect(order).toEqual(['close', 'switch'])
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ title: 'projects.create.created' }),
    ])
  })

  it('shows no extra toast when the switch stays', async () => {
    vi.mocked(useProjectSwitchStore().switchToOutcome).mockResolvedValue(
      'stayed',
    )
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalled(),
    )
    expect(useToast().toasts).toHaveLength(1)
  })

  it.for<[string, () => Promise<'failed'>]>([
    ['a failed outcome', async () => 'failed'],
    [
      'a thrown error',
      async () => {
        throw new Error('boom')
      },
    ],
  ])('toasts that the project is ready on %s', async ([, impl]) => {
    vi.mocked(useProjectSwitchStore().switchToOutcome).mockImplementation(impl)
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ title: 'projects.create.created' }),
        expect.objectContaining({ title: 'projects.create.switchFailed' }),
      ]),
    )
  })

  it('reports an unexpected switch error but not a failed outcome', async () => {
    const boom = new Error('boom')
    vi.mocked(useProjectSwitchStore().switchToOutcome)
      .mockRejectedValueOnce(boom)
      .mockResolvedValueOnce('failed')
    const first = renderForm()
    await first.user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )
    await waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(
        boom,
        expect.objectContaining({
          errorType: 'failure_switching_to_created_project',
        }),
      ),
    )
    first.unmount()
    vi.mocked(reportError).mockClear()

    const second = renderForm()
    await second.user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )
    await waitFor(() =>
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalledTimes(2),
    )
    expect(reportError).not.toHaveBeenCalled()
  })

  it('stays quiet when the switch is aborted', async () => {
    vi.mocked(useProjectSwitchStore().switchToOutcome).mockRejectedValue(
      new DOMException('aborted', 'AbortError'),
    )
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalled(),
    )
    expect(useToast().toasts).toHaveLength(1)
  })

  it('toasts that the project is ready when the store does not list it', async () => {
    vi.mocked(projectsApi.list).mockImplementation(async () =>
      cloneDeep(listProjectsByRole.owner),
    )
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ title: 'projects.create.created' }),
        expect.objectContaining({ title: 'projects.create.switchFailed' }),
      ]),
    )
    expect(useProjectSwitchStore().switchToOutcome).not.toHaveBeenCalled()
  })

  it('does not switch when create fails', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      refuse(409, 'project_name_taken'),
    )
    const { user } = renderForm()

    await user.type(screen.getByLabelText('projects.form.name'), 'Taken')
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(useProjectSwitchStore().switchToOutcome).not.toHaveBeenCalled()
  })

  it('shows the owners outputs note as a banner in the members section', () => {
    renderForm()

    expect(screen.getByRole('note')).toHaveTextContent(
      'projects.members.ownersSeeOutputs',
    )
  })

  it('hides the owners note on close and moves focus to the member field', async () => {
    const { user } = renderForm()

    await user.click(within(screen.getByRole('note')).getByRole('button'))

    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(memberSearch()).toHaveFocus()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('keeps the member list closed when members load after the note is closed', async () => {
    const workspace = useTeamWorkspaceStore()
    const loadedMembers = workspace.members
    Object.assign(workspace, { membersLoaded: false, members: [] })
    const { user } = renderForm()

    await user.click(within(screen.getByRole('note')).getByRole('button'))
    Object.assign(workspace, { membersLoaded: true, members: loadedMembers })
    await nextTick()

    expect(memberSearch()).toHaveFocus()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('keeps a typed search closed when members load after the note is closed', async () => {
    const workspace = useTeamWorkspaceStore()
    const loadedMembers = workspace.members
    Object.assign(workspace, { membersLoaded: false, members: [] })
    const { user } = renderForm()
    await user.type(memberSearch(), 'ben')

    await user.click(within(screen.getByRole('note')).getByRole('button'))
    Object.assign(workspace, { membersLoaded: true, members: loadedMembers })
    await nextTick()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    await user.keyboard('{Backspace}')
    expect(await screen.findByRole('listbox')).toBeVisible()
  })

  it('names each member option by name and email', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      members: [
        member('u-alice', 'Alice C', 'alice@example.com'),
        member('u-ben', 'Ben Ortiz', 'ben@example.com'),
        member('u-ben-2', 'Ben Ortiz', 'ben.ortiz@example.com'),
      ],
    })
    const { user } = renderForm()

    await user.click(memberSearch())

    expect(
      await screen.findByRole('option', { name: /ben@example\.com/ }),
    ).toBeVisible()
    expect(
      screen.getByRole('option', { name: /ben\.ortiz@example\.com/ }),
    ).toBeVisible()
  })

  it('keeps the keyboard highlight on the member just checked', async () => {
    const { user } = renderForm()
    await user.click(memberSearch())
    await screen.findByRole('option', { name: /Ben Ortiz/ })

    await user.keyboard('{Enter}{ArrowDown}{Enter}')

    const cara = screen.getByRole('option', { name: /Cara Singh/ })
    expect(cara).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(cara).toHaveAttribute('data-highlighted'))
  })

  it('keeps the keyboard highlight on a member checked from a search', async () => {
    const { user } = renderForm()
    await user.type(memberSearch(), 'Cara')
    await screen.findByRole('option', { name: /Cara Singh/ })

    await user.keyboard('{Enter}')
    await screen.findByRole('option', { name: /Ben Ortiz/ })
    await user.keyboard('{Enter}')

    expect(screen.getByRole('option', { name: /Cara Singh/ })).toHaveAttribute(
      'aria-selected',
      'false',
    )
    expect(screen.getByRole('option', { name: /Ben Ortiz/ })).toHaveAttribute(
      'aria-selected',
      'false',
    )
  })

  it('highlights the first match of a new search after a pick', async () => {
    const { user } = renderForm()
    await user.click(memberSearch())
    await user.click(await screen.findByRole('option', { name: /Cara Singh/ }))

    await user.keyboard('@{Enter}')

    expect(screen.getByRole('option', { name: /Ben Ortiz/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('option', { name: /Cara Singh/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('opens the member list on click before anything is typed', async () => {
    const { user } = renderForm()

    await user.click(memberSearch())

    expect(
      await screen.findByRole('option', { name: /Ben Ortiz/ }),
    ).toBeVisible()
    expect(screen.getByRole('option', { name: /Cara Singh/ })).toBeVisible()
  })

  it('toggles a check on a member and keeps the list open', async () => {
    const { user } = renderForm()
    await user.click(memberSearch())
    const ben = await screen.findByRole('option', { name: /Ben Ortiz/ })

    await user.click(ben)
    expect(ben).toHaveAttribute('aria-selected', 'true')
    expect(chipRemoveButtons()).toHaveLength(1)
    expect(screen.getByRole('option', { name: /Cara Singh/ })).toBeVisible()

    await user.click(ben)
    expect(ben).toHaveAttribute('aria-selected', 'false')
    expect(chipRemoveButtons()).toHaveLength(0)
  })

  it('names the chip remove button in a tooltip', async () => {
    const { user } = renderForm()
    await user.click(memberSearch())
    await user.click(await screen.findByRole('option', { name: /Ben Ortiz/ }))

    await user.hover(chipRemoveButtons()[0])

    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'projects.members.remove',
    )
  })

  it('moves a chip highlight with the arrow keys while focus stays in the field', async () => {
    const { user } = renderForm()
    await pickBenAndCara(user)

    await user.keyboard('{ArrowLeft}')
    expect(highlightedChipName()).toBe('Cara Singh')
    await user.keyboard('{ArrowLeft}')
    expect(highlightedChipName()).toBe('Ben Ortiz')
    await user.keyboard('{ArrowLeft}')
    expect(highlightedChipName()).toBe('Ben Ortiz')
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(highlightedChipName()).toBeUndefined()
    expect(memberSearch()).toHaveFocus()
  })

  it('makes the search field own the chip list and point at the named highlighted chip', async () => {
    const { user } = renderForm()
    await pickBenAndCara(user)

    await user.keyboard('{ArrowLeft}{ArrowLeft}')

    expect(highlightedChipName()).toBe('Ben Ortiz')
    const ben = screen.getByRole('listitem', { name: 'Ben Ortiz' })
    expect(ben).toBe(highlightedChip())
    expect(
      screen.getByRole('listitem', { name: 'Cara Singh' }),
    ).toBeInTheDocument()
    expect(memberSearch()).toHaveAttribute(
      'aria-owns',
      screen.getByTestId('project-member-chip-list').id,
    )
    expect(memberSearch()).toHaveAttribute('aria-activedescendant', ben.id)
    expect(ben.id).toBeTruthy()

    await user.keyboard('{ArrowRight}{ArrowRight}')

    expect(highlightedChip()).toBeUndefined()
    expect(memberSearch()).not.toHaveAttribute('aria-owns')
    expect(memberSearch()).not.toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('listitem', { name: 'Ben Ortiz' }).id,
    )
  })

  it('removes the last chip when Backspace is pressed twice in an empty field', async () => {
    const { user } = renderForm()
    await pickBenAndCara(user)

    await user.keyboard('{Backspace}')
    expect(chipNames()).toEqual(['Ben Ortiz', 'Cara Singh'])
    expect(highlightedChipName()).toBe('Cara Singh')

    await user.keyboard('{Backspace}')
    expect(chipNames()).toEqual(['Ben Ortiz'])
    expect(highlightedChipName()).toBe('Ben Ortiz')
    expect(memberSearch()).toHaveFocus()
  })

  it('removes the highlighted chip with Delete', async () => {
    const { user } = renderForm()
    await pickBenAndCara(user)

    await user.keyboard('{ArrowLeft}{ArrowLeft}{Delete}')

    expect(chipNames()).toEqual(['Cara Singh'])
    expect(highlightedChipName()).toBe('Cara Singh')
  })

  it('leaves chips alone when the field has text', async () => {
    const { user } = renderForm()
    await pickBenAndCara(user)
    await user.keyboard('da')

    await user.keyboard('{Backspace}')

    expect(chipNames()).toEqual(['Ben Ortiz', 'Cara Singh'])
    expect(highlightedChipName()).toBeUndefined()
  })

  it('leaves chips alone when the caret is at the start of typed text', async () => {
    const { user } = renderForm()
    await pickBenAndCara(user)
    await user.keyboard('da')
    memberSearch().setSelectionRange(0, 0)

    await user.keyboard('{Backspace}')
    expect(chipNames()).toEqual(['Ben Ortiz', 'Cara Singh'])
    expect(highlightedChipName()).toBeUndefined()

    await user.keyboard('{ArrowLeft}')
    expect(highlightedChipName()).toBeUndefined()
  })

  it('invites every checked member as Editor at once', async () => {
    const { user } = renderForm()
    await user.click(memberSearch())
    await user.click(await screen.findByRole('option', { name: /Ben Ortiz/ }))
    await user.click(screen.getByRole('option', { name: /Cara Singh/ }))
    await user.click(
      screen.getByRole('button', { name: 'projects.members.invite' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          members: [
            { user_id: 'u-ben', role: projectRoles.editor },
            { user_id: 'u-cara', role: projectRoles.editor },
          ],
        }),
      ),
    )
  })

  it('stages selected members as removable chips and adds them on Invite', async () => {
    const { user } = renderForm()
    const invite = screen.getByRole('button', {
      name: 'projects.members.invite',
    })

    expect(invite).toBeDisabled()
    await pickMember(user, 'ben', /Ben Ortiz/)
    await pickMember(user, 'cara', /Cara Singh/)

    expect(invite).toBeEnabled()
    expect(addedMemberEmails()).toEqual([])

    const removeButtons = screen.getAllByRole('button', {
      name: 'projects.members.remove',
    })
    await user.click(removeButtons[0])
    expect(invite).toBeEnabled()

    await user.click(invite)

    expect(invite).toBeDisabled()
    expect(addedMemberEmails()).toEqual(['cara.singh@example.com'])
  })

  it('creates with the typed name, an invited member and own machines only', async () => {
    const onSaved = vi.fn()
    const { user } = renderForm({ onSaved })

    await user.type(
      screen.getByLabelText('projects.form.name'),
      ' Product shots ',
    )
    await inviteMember(user, 'ben', /Ben Ortiz/)
    await user.click(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    )
    await user.click(
      await screen.findByRole('option', { name: 'projects.form.runOnOwn' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenCalledWith({
        name: 'Product shots',
        description: '',
        shared_cloud_allowed: false,
        members: [{ user_id: 'u-ben', role: projectRoles.editor }],
      }),
    )
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Product shots' }),
    )
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'project-form',
    })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ title: 'projects.create.created' }),
    ])
  })

  it('keeps focus in the search field after a pick', async () => {
    const { user } = renderForm()

    await pickMember(user, 'cara', /Cara Singh/)

    expect(
      screen.getByRole('combobox', { name: 'projects.members.searchLabel' }),
    ).toHaveFocus()
  })

  it('lists the current user as owner and offers only other members', async () => {
    const { user } = renderForm()

    expect(screen.getByText('projects.members.owner')).toBeInTheDocument()
    await user.type(
      screen.getByRole('combobox', { name: 'projects.members.searchLabel' }),
      'a',
    )

    expect(
      await screen.findByRole('option', { name: /Cara Singh/ }),
    ).toBeVisible()
    expect(
      screen.queryByRole('option', { name: /Alice C/ }),
    ).not.toBeInTheDocument()
  })

  it('announces when nobody matches', async () => {
    const { user } = renderForm()

    await user.type(
      screen.getByRole('combobox', { name: 'projects.members.searchLabel' }),
      'zzz',
    )

    expect(screen.getByRole('status')).toHaveTextContent(
      'projects.members.noMatches',
    )
  })

  it('removes an invited member from the list', async () => {
    const { user } = renderForm()
    await inviteMember(user, 'cara', /Cara Singh/)

    expect(screen.getByText('cara.singh@example.com')).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'projects.members.remove' }),
    )

    expect(screen.queryByText('cara.singh@example.com')).not.toBeInTheDocument()
  })

  it('never sends the creator as a member', async () => {
    const { user } = renderForm()
    Object.assign(useTeamWorkspaceStore(), {
      members: [member('u-alice', 'Alice C', 'alice@example.com')],
    })
    await user.type(screen.getByLabelText('projects.form.name'), 'Brand')
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ members: [] }),
      ),
    )
  })

  it('drops an invited member who leaves the workspace', async () => {
    const { user } = renderForm()
    await inviteMember(user, 'cara', /Cara Singh/)

    Object.assign(useTeamWorkspaceStore(), {
      members: [member('u-ben', 'Ben Ortiz', 'ben@example.com')],
    })

    await waitFor(() =>
      expect(
        screen.queryByText('cara.singh@example.com'),
      ).not.toBeInTheDocument(),
    )
  })

  it('does not submit while an input method is composing', async () => {
    renderForm()
    const name = screen.getByLabelText('projects.form.name')
    await userEvent.type(name, 'Brand')

    name.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        isComposing: true,
        bubbles: true,
      }),
    )
    expect(projectsApi.create).not.toHaveBeenCalled()

    name.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
      }),
    )
    expect(projectsApi.create).not.toHaveBeenCalled()

    await userEvent.type(name, '{Enter}')
    await waitFor(() => expect(projectsApi.create).toHaveBeenCalled())
  })
})

describe('ProjectFormDialogContent create refusals', () => {
  async function submitRefused(error: WorkspaceApiError) {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(error)
    const view = renderForm()
    await view.user.type(screen.getByLabelText('projects.form.name'), 'Studio')
    await view.user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )
    return view
  }

  it.for<[string, number, string]>([
    ['permission_denied', 403, 'projects.errors.permissionDenied'],
    ['project_name_taken', 409, 'projects.errors.nameTaken'],
    ['invalid_request', 400, 'projects.errors.invalidRequest'],
    ['not_found', 404, 'projects.errors.notFound'],
    ['something_new', 500, 'projects.errors.unknown'],
  ])(
    'shows the $0 state as text and keeps the form',
    async ([code, status, text]) => {
      await submitRefused(refuse(status, code))

      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
      expect(screen.getByLabelText('projects.form.name')).toHaveValue('Studio')
    },
  )

  it('records why a create was refused', async () => {
    await submitRefused(refuse(409, 'project_name_taken'))

    await screen.findByRole('alert')
    expect(trackProjectCreated).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'failed', failureKind: 'name_taken' }),
    )
    expect(trackProjectUpdated).not.toHaveBeenCalled()
  })

  it('marks the name field invalid and links it to the error', async () => {
    await submitRefused(refuse(409, 'project_name_taken'))

    await screen.findByRole('alert')
    const name = screen.getByLabelText('projects.form.name')
    expect(name).toBeInvalid()
    expect(name).toHaveAccessibleDescription('projects.errors.nameTaken')
  })

  it('drops people who left the workspace from the members', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      refuse(422, 'not_workspace_member', { user_ids: ['u-cara'] }),
    )
    const { user } = renderForm()
    await user.type(screen.getByLabelText('projects.form.name'), 'Studio')
    await inviteMember(user, 'cara', /Cara Singh/)
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'projects.errors.notWorkspaceMember',
    )
    expect(screen.queryByText('cara.singh@example.com')).not.toBeInTheDocument()
    expect(useTeamWorkspaceStore().fetchMembers).toHaveBeenCalled()
  })

  it.for<[string, Record<string, unknown>]>([
    ['permission_denied', {}],
    ['project_limit_reached', { max_active: 3 }],
    ['projects_not_available', {}],
  ])('stops offering Create after a %s refusal', async ([code, details]) => {
    const status = code === 'project_limit_reached' ? 409 : 403
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      refuse(status, code, details),
    )
    const { user } = renderForm()
    await user.type(screen.getByLabelText('projects.form.name'), 'Studio')
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'projects.create.submit' }),
      ).toBeDisabled(),
    )
  })

  it('does not close a reopened form when an abandoned save finishes', async () => {
    let finish: (project: Project) => void = () => {}
    vi.mocked(projectsApi.create).mockReturnValueOnce(
      new Promise<Project>((resolve) => {
        finish = resolve
      }),
    )
    const first = renderForm()
    await first.user.type(screen.getByLabelText('projects.form.name'), 'Brand')
    await first.user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )
    first.unmount()

    finish(projectAsOwner)

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ title: 'projects.create.created' }),
      ]),
    )
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
    expect(useProjectSwitchStore().switchToOutcome).not.toHaveBeenCalled()
  })

  it('locks the draft while a save is pending and unlocks it when refused', async () => {
    let refuseSave: (reason: unknown) => void = () => {}
    vi.mocked(projectsApi.create).mockReturnValueOnce(
      new Promise<Project>((_resolve, reject) => {
        refuseSave = reject
      }),
    )
    const { user } = renderForm()
    await user.type(screen.getByLabelText('projects.form.name'), 'Brand')
    await inviteMember(user, 'ben', /Ben Ortiz/)
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    expect(
      screen.getByRole('combobox', { name: 'projects.members.roleFor' }),
    ).toHaveAttribute('data-disabled')
    expect(screen.getByLabelText('projects.form.name')).toBeDisabled()
    expect(screen.getByLabelText('projects.form.description')).toBeDisabled()
    expect(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    ).toHaveAttribute('data-disabled')

    refuseSave(refuse(409, 'name_taken'))

    await waitFor(() =>
      expect(screen.getByLabelText('projects.form.name')).toBeEnabled(),
    )
    expect(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    ).not.toHaveAttribute('data-disabled')
  })

  it('shows no member results that arrive while a save is pending', async () => {
    const store = useTeamWorkspaceStore()
    Object.assign(store, {
      members: [member('u-alice', 'Alice C', 'alice@example.com')],
    })
    let refuseSave: (reason: unknown) => void = () => {}
    vi.mocked(projectsApi.create).mockReturnValueOnce(
      new Promise<Project>((_resolve, reject) => {
        refuseSave = reject
      }),
    )
    const { user } = renderForm()
    await user.type(screen.getByLabelText('projects.form.name'), 'Brand')
    await user.type(
      screen.getByRole('combobox', { name: 'projects.members.searchLabel' }),
      'ben',
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    Object.assign(store, {
      members: [
        member('u-alice', 'Alice C', 'alice@example.com'),
        member('u-ben', 'Ben Ortiz', 'ben@example.com'),
      ],
    })
    await waitFor(() =>
      expect(
        screen.queryByText('projects.members.noMatches'),
      ).not.toBeInTheDocument(),
    )
    expect(
      screen.queryByRole('option', { name: /Ben Ortiz/ }),
    ).not.toBeInTheDocument()

    refuseSave(refuse(409, 'name_taken'))

    await user.click(
      screen.getByRole('combobox', { name: 'projects.members.searchLabel' }),
    )
    await user.click(await screen.findByRole('option', { name: /Ben Ortiz/ }))
    await user.click(
      screen.getByRole('button', { name: 'projects.members.invite' }),
    )
    expect(
      screen.getByRole('combobox', { name: 'projects.members.roleFor' }),
    ).toBeInTheDocument()
  })

  it('names the people who left the workspace', async () => {
    await submitRefused(
      refuse(422, 'not_workspace_member', { user_ids: ['u-ben'] }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'projects.errors.notWorkspaceMember',
    )
  })

  it('shows the project limit and closes the form before opening the plans', async () => {
    useDialogStore().showDialog({
      key: 'project-form',
      component: defineComponent({ template: '<div />' }),
    })
    const { user } = await submitRefused(
      refuse(409, 'project_limit_reached', { max_active: 3 }),
    )

    const notice = await screen.findByText('projects.limit.title')
    expect(notice).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: 'projects.limit.upgrade' }),
    )

    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'project-form',
    })
    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalled()
  })

  it('shows the frozen state when the plan no longer includes projects', async () => {
    await submitRefused(refuse(403, 'projects_not_available'))

    expect(
      await screen.findByText('projects.frozen.workspaceTitle'),
    ).toBeVisible()
  })

  it('renders server text as text, never as markup', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      new WorkspaceApiError('<img src=x onerror=alert(1)>', 500, 'oops'),
    )
    const { user } = renderForm()

    await user.type(screen.getByLabelText('projects.form.name'), 'Studio')
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await screen.findByRole('alert')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })
})

describe('ProjectFormDialogContent edit', () => {
  it('sends only the changed name', async () => {
    const onSaved = vi.fn()
    const { user } = renderForm({ project: projectAsOwner, onSaved })

    const name = screen.getByLabelText('projects.form.name')
    await user.clear(name)
    await user.type(name, 'Renamed')
    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.update).toHaveBeenCalledWith('proj-studio', {
        name: 'Renamed',
      }),
    )
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Renamed' }),
    )
    expect(screen.queryByText('projects.form.members')).not.toBeInTheDocument()
    expect(useProjectSwitchStore().switchToOutcome).not.toHaveBeenCalled()
  })

  it('sends the machines setting when the deployments permission allows it', async () => {
    const { user } = renderForm({ project: projectAsOwner })

    await user.click(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    )
    await user.click(
      await screen.findByRole('option', { name: 'projects.form.runOnOwn' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.update).toHaveBeenCalledWith('proj-studio', {
        shared_cloud_allowed: false,
      }),
    )
  })

  it('lets someone who may edit but not change Run on rename only', async () => {
    const { user } = renderForm({
      project: {
        ...projectAsOwner,
        capabilities: { can_edit: true, can_change_run_on: false },
      },
    })

    expect(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    ).toBeDisabled()
    const name = screen.getByLabelText('projects.form.name')
    await user.clear(name)
    await user.type(name, 'Renamed')
    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    )

    await waitFor(() =>
      expect(projectsApi.update).toHaveBeenCalledWith('proj-studio', {
        name: 'Renamed',
      }),
    )
  })

  it('keeps Save disabled until something changes', () => {
    renderForm({ project: projectAsOwner })

    expect(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    ).toBeDisabled()
  })

  it('does not save an empty name', async () => {
    const { user } = renderForm({ project: projectAsOwner })

    await user.clear(screen.getByLabelText('projects.form.name'))

    expect(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    ).toBeDisabled()
  })

  it('shows a frozen project read-only with the frozen message', () => {
    renderForm({ project: frozenProject })

    expect(screen.getByText('projects.frozen.title')).toBeVisible()
    expect(screen.getByLabelText('projects.form.name')).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    ).toBeDisabled()
  })

  it('turns read-only when the server says the project is frozen', async () => {
    vi.mocked(projectsApi.update).mockRejectedValueOnce(
      refuse(403, 'project_frozen'),
    )
    const { user } = renderForm({ project: projectAsOwner })

    await user.type(screen.getByLabelText('projects.form.name'), '2')
    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    )

    expect(await screen.findByText('projects.frozen.title')).toBeVisible()
    expect(screen.getByLabelText('projects.form.name')).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    ).toBeDisabled()
  })

  it('records a saved edit as projects:project_updated, not a create', async () => {
    const { user } = renderForm({ project: projectAsOwner })

    await user.type(screen.getByLabelText('projects.form.name'), '2')
    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    )

    await waitFor(() =>
      expect(trackProjectUpdated).toHaveBeenCalledWith({
        outcome: 'succeeded',
        failureKind: undefined,
      }),
    )
    expect(trackProjectCreated).not.toHaveBeenCalled()
  })

  it('records why an edit was refused', async () => {
    vi.mocked(projectsApi.update).mockRejectedValueOnce(
      refuse(403, 'project_frozen'),
    )
    const { user } = renderForm({ project: projectAsOwner })

    await user.type(screen.getByLabelText('projects.form.name'), '2')
    await user.click(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    )

    await screen.findByText('projects.frozen.title')
    expect(trackProjectUpdated).toHaveBeenCalledWith({
      outcome: 'failed',
      failureKind: 'project_frozen',
    })
  })

  it('does not treat stored whitespace or a missing machines setting as a change', () => {
    const { shared_cloud_allowed: _omitted, ...withoutSetting } = projectAsOwner
    renderForm({
      project: { ...withoutSetting, name: ' Studio ', description: ' notes ' },
    })

    expect(
      screen.getByRole('button', { name: 'projects.edit.submit' }),
    ).toBeDisabled()
  })

  it('does not let someone the server says may not edit change anything', () => {
    renderForm({
      project: {
        ...projectAsOwner,
        capabilities: { can_edit: false, can_change_run_on: false },
      },
    })

    expect(screen.getByLabelText('projects.form.name')).toBeDisabled()
    expect(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    ).toBeDisabled()
  })

  it('lets someone who may only change Run on save that alone', () => {
    renderForm({
      project: {
        ...projectAsOwner,
        capabilities: { can_edit: false, can_change_run_on: true },
      },
    })

    expect(screen.getByLabelText('projects.form.name')).toBeDisabled()
    expect(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    ).toBeEnabled()
  })
})

describe('ProjectFormDialogContent custom build', () => {
  beforeEach(() => {
    vi.mocked(usePlatformFrameStore().isAvailable).mockReturnValue(true)
    vi.mocked(usePlatformFrameStore().open).mockReturnValue(true)
  })

  it('is offered when creating a project', () => {
    renderForm()
    expect(screen.getByTestId('project-build-field')).toBeInTheDocument()
  })

  it('is not offered when editing a project', () => {
    renderForm({ project: projectAsOwner })
    expect(screen.queryByTestId('project-build-field')).not.toBeInTheDocument()
  })

  it('is not offered when the platform frame is unavailable', () => {
    vi.mocked(usePlatformFrameStore().isAvailable).mockReturnValue(false)
    renderForm()
    expect(screen.queryByTestId('project-build-field')).not.toBeInTheDocument()
  })

  it('shows the hint for the chosen Run on', async () => {
    const { user } = renderForm()
    expect(
      screen.getByText('projects.form.customBuildCloudHint'),
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole('combobox', { name: 'projects.form.runOn' }),
    )
    await user.click(
      await screen.findByRole('option', { name: 'projects.form.runOnOwn' }),
    )

    expect(
      screen.getByText('projects.form.customBuildOwnHint'),
    ).toBeInTheDocument()
  })

  it('creates without a build and opens nothing', async () => {
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalled(),
    )
    expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
  })

  it('can take the intent back', async () => {
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    expect(
      screen.getByText('projects.form.customBuildPending'),
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'projects.form.customBuildRemoveLabel',
      }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalled(),
    )
    expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
  })

  it('opens the new-deployment flow in the new project after creating and switching', async () => {
    const order: string[] = []
    vi.mocked(useProjectSwitchStore().switchToOutcome).mockImplementation(
      async () => {
        order.push('switch')
        return 'switched'
      },
    )
    vi.mocked(usePlatformFrameStore().open).mockImplementation(() => {
      order.push('open')
      return true
    })
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() => expect(usePlatformFrameStore().open).toHaveBeenCalled())
    const created = await vi.mocked(projectsApi.create).mock.results[0].value
    expect(usePlatformFrameStore().open).toHaveBeenCalledWith(
      { step: 'new', projectId: created.id },
      'set_up',
    )
    expect(order).toEqual(['switch', 'open'])
  })

  it('says the build was not added when the switch does not land', async () => {
    vi.mocked(useProjectSwitchStore().switchToOutcome).mockResolvedValue(
      'stayed',
    )
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ title: 'projects.create.buildNotAdded' }),
      ),
    )
    expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
  })

  it('says the build was not added when the frame cannot open', async () => {
    vi.mocked(usePlatformFrameStore().open).mockReturnValue(false)
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ title: 'projects.create.buildNotAdded' }),
      ),
    )
  })

  it('adds no build hint when the switch failure was already reported', async () => {
    vi.mocked(useProjectSwitchStore().switchToOutcome).mockResolvedValue(
      'failed',
    )
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ title: 'projects.create.switchFailed' }),
      ),
    )
    expect(useToast().toasts).not.toContainEqual(
      expect.objectContaining({ title: 'projects.create.buildNotAdded' }),
    )
    expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
  })

  it('opens no frame once the build flow became unavailable after the pick', async () => {
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    vi.mocked(usePlatformFrameStore().isAvailable).mockReturnValue(false)
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ title: 'projects.create.buildNotAdded' }),
      ),
    )
    expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
  })

  it('opens nothing when the form is closed while the project is being created', async () => {
    let finish: (project: Project) => void = () => {}
    vi.mocked(projectsApi.create).mockReturnValueOnce(
      new Promise<Project>((resolve) => {
        finish = resolve
      }),
    )
    const { user, unmount } = renderForm()
    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )
    unmount()

    finish(projectAsOwner)

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ title: 'projects.create.created' }),
      ]),
    )
    expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
  })

  it('opens nothing when the project could not be created', async () => {
    vi.mocked(projectsApi.create).mockRejectedValue(refuse(500, 'internal'))
    const { user } = renderForm()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'projects.create.submit' }),
    )

    await waitFor(() => expect(projectsApi.create).toHaveBeenCalled())
    await nextTick()
    expect(usePlatformFrameStore().open).not.toHaveBeenCalled()
  })
})
