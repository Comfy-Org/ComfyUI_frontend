import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  listProjectsAtLimit,
  listProjectsByRole,
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import CreateProjectButton from '@/platform/workspace/projects/CreateProjectButton.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@/platform/workspace/api/projectsApi'))
const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

async function renderButton(list = listProjectsByRole.owner) {
  vi.mocked(projectsApi.list).mockResolvedValue(list)
  await useProjectsStore().load()
  const user = userEvent.setup()
  render(CreateProjectButton, { global: { plugins: [i18n] } })
  return user
}

beforeEach(() => {
  distribution.isCloud = true
  vi.mocked(useDialogStore().showDialog).mockImplementation(() => {
    throw new Error('showDialog must be stubbed per test')
  })
})

describe('CreateProjectButton', () => {
  it('asks the server on mount and shows the button when projects are available', async () => {
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    render(CreateProjectButton, { global: { plugins: [i18n] } })

    expect(
      await screen.findByRole('button', { name: 'projects.newProject' }),
    ).toBeTruthy()
    expect(projectsApi.list).toHaveBeenCalledOnce()
  })

  it('does not ask for projects outside Cloud', async () => {
    distribution.isCloud = false
    render(CreateProjectButton, { global: { plugins: [i18n] } })
    await nextTick()

    expect(projectsApi.list).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('button', { name: 'projects.newProject' }),
    ).toBeNull()
  })

  it('stays hidden, without reporting an error, when the server says projects are not available', async () => {
    vi.mocked(projectsApi.list).mockRejectedValue(
      new WorkspaceApiError('refused', 403, 'projects_not_available'),
    )
    render(CreateProjectButton, { global: { plugins: [i18n] } })

    await waitFor(() => expect(projectsApi.list).toHaveBeenCalled())
    expect(
      screen.queryByRole('button', { name: 'projects.newProject' }),
    ).not.toBeInTheDocument()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('opens the create form when the plan allows another project', async () => {
    vi.mocked(useDialogStore().showDialog).mockReturnValue(undefined!)
    const user = await renderButton()

    await user.click(
      screen.getByRole('button', { name: 'projects.newProject' }),
    )

    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'project-form',
        props: expect.objectContaining({ project: undefined }),
      }),
    )
  })

  it('opens the limit message instead of the form at the limit', async () => {
    vi.mocked(useDialogStore().showDialog).mockReturnValue(undefined!)
    const user = await renderButton(listProjectsAtLimit)

    await user.click(
      screen.getByRole('button', { name: 'projects.newProject' }),
    )

    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'project-create-blocked',
        props: { reason: 'limit_reached', maxActive: 25 },
      }),
    )
  })

  it('opens the frozen message when the plan no longer includes projects', async () => {
    vi.mocked(useDialogStore().showDialog).mockReturnValue(undefined!)
    const user = await renderButton({
      ...listProjectsAtLimit,
      quota: {
        ...listProjectsAtLimit.quota,
        denied_reasons: { can_create: 'frozen' },
      },
    })

    await user.click(
      screen.getByRole('button', { name: 'projects.newProject' }),
    )

    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        props: expect.objectContaining({ reason: 'frozen' }),
      }),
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
      screen.queryByRole('button', { name: 'projects.newProject' }),
    ).not.toBeInTheDocument()
  })
})
