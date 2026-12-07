import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  listProjectsAtLimit,
  listProjectsByRole
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import CreateProjectButton from '@/platform/workspace/projects/CreateProjectButton.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'
import { stubFirebaseAuthHarness } from '@/utils/__tests__/stubAccountIdentityPort'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('firebase/auth'), { spy: true })
vi.mock(import('@/platform/workspace/api/projectsApi'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false
})

async function renderButton(list = listProjectsByRole.owner) {
  vi.mocked(projectsApi.list).mockResolvedValue(list)
  await useProjectsStore().load()
  const user = userEvent.setup()
  render(CreateProjectButton, { global: { plugins: [i18n] } })
  return user
}

beforeEach(() => {
  stubFirebaseAuthHarness()
  vi.mocked(useFeatureFlags().flags).projectsEnabled = true
  vi.mocked(useDialogStore().showDialog).mockImplementation(() => {
    throw new Error('showDialog must be stubbed per test')
  })
})

describe('CreateProjectButton', () => {
  it('loads the quota when projects is turned on after mount', async () => {
    const flags = vi.mocked(useFeatureFlags().flags)
    flags.projectsEnabled = false
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    render(CreateProjectButton, { global: { plugins: [i18n] } })
    expect(projectsApi.list).not.toHaveBeenCalled()

    flags.projectsEnabled = true

    expect(
      await screen.findByRole('button', { name: 'projects.newProject' })
    ).toBeTruthy()
    expect(projectsApi.list).toHaveBeenCalled()
  })

  it('opens the create form when the plan allows another project', async () => {
    vi.mocked(useDialogStore().showDialog).mockReturnValue(undefined!)
    const user = await renderButton()

    await user.click(
      screen.getByRole('button', { name: 'projects.newProject' })
    )

    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'project-form',
        props: expect.objectContaining({ project: undefined })
      })
    )
  })

  it('opens the limit message instead of the form at the limit', async () => {
    vi.mocked(useDialogStore().showDialog).mockReturnValue(undefined!)
    const user = await renderButton(listProjectsAtLimit)

    await user.click(
      screen.getByRole('button', { name: 'projects.newProject' })
    )

    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'project-create-blocked',
        props: { reason: 'limit_reached', maxActive: 25 }
      })
    )
  })

  it('opens the frozen message when the plan no longer includes projects', async () => {
    vi.mocked(useDialogStore().showDialog).mockReturnValue(undefined!)
    const user = await renderButton({
      ...listProjectsAtLimit,
      quota: {
        ...listProjectsAtLimit.quota,
        denied_reasons: { can_create: 'frozen' }
      }
    })

    await user.click(
      screen.getByRole('button', { name: 'projects.newProject' })
    )

    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        props: expect.objectContaining({ reason: 'frozen' })
      })
    )
  })

  it('loads the quota again when the workspace changes', async () => {
    await renderButton()
    vi.mocked(projectsApi.list).mockClear()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })

    await waitFor(() => expect(projectsApi.list).toHaveBeenCalledOnce())
  })

  it('is hidden for someone who cannot create projects', async () => {
    await renderButton(listProjectsByRole.runner)

    expect(
      screen.queryByRole('button', { name: 'projects.newProject' })
    ).not.toBeInTheDocument()
  })

  it('is hidden when projects are turned off', async () => {
    vi.mocked(useFeatureFlags().flags).projectsEnabled = false
    await renderButton()

    expect(
      screen.queryByRole('button', { name: 'projects.newProject' })
    ).not.toBeInTheDocument()
  })
})
