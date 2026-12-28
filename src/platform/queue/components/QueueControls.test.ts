import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  frozenProject,
  listProjectsAtLimit,
  listProjectsByRole,
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

import QueueControls from './QueueControls.vue'

function pendingTask(id: string) {
  return new TaskItemImpl({
    id,
    status: 'pending',
    create_time: 0,
    priority: 0,
  })
}

function renderControls(queueOverlayExpanded = false) {
  return render(QueueControls, {
    props: { queueOverlayExpanded },
    global: { plugins: [i18n] },
  })
}

describe('QueueControls', () => {
  it('interrupts the active job and disables interrupt when no job is active', async () => {
    const executionStore = useExecutionStore()
    executionStore.activeJobId = 'active-job'
    const execute = vi
      .spyOn(useCommandStore(), 'execute')
      .mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderControls()

    await user.click(screen.getByRole('button', { name: 'Cancel current run' }))

    expect(execute).toHaveBeenCalledWith('Comfy.Interrupt', {
      metadata: { jobId: 'active-job' },
    })
    executionStore.activeJobId = null
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Cancel current run' }),
      ).toBeDisabled(),
    )
  })

  it('toggles job history with the queue panel enabled', async () => {
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = true
    const sidebarStore = useSidebarTabStore()
    const user = userEvent.setup()
    renderControls()

    await user.click(screen.getByTestId('queue-overlay-toggle'))

    expect(sidebarStore.activeSidebarTabId).toBe('job-history')
    expect(screen.getByTestId('queue-overlay-toggle')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByTestId('queue-overlay-toggle'))
    expect(sidebarStore.activeSidebarTabId).toBeNull()
  })

  it('keeps the localized active-jobs label accessible on mobile', () => {
    Object.assign(useQueueStore(), { activeJobsCount: 1234 })
    renderControls()

    const button = screen.getByTestId('queue-overlay-toggle')
    expect(button).toHaveAccessibleName(/1,234 active/)
    expect(
      screen.getByText('1,234', { selector: '[aria-hidden="true"]' }),
    ).toBeInTheDocument()
  })

  it('toggles the legacy overlay and reflects its expanded prop', async () => {
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false
    const execute = vi
      .spyOn(useCommandStore(), 'execute')
      .mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderControls(true)

    expect(screen.getByTestId('queue-overlay-toggle')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByTestId('queue-overlay-toggle'))
    expect(execute).toHaveBeenCalledWith('Comfy.Queue.ToggleOverlay')
  })

  it('clears pending jobs through the registered command', async () => {
    const queueStore = useQueueStore()
    queueStore.pendingTasks = [pendingTask('pending-job')]
    const execute = vi
      .spyOn(useCommandStore(), 'execute')
      .mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderControls()

    await fireEvent.contextMenu(screen.getByTestId('queue-overlay-toggle'))
    await user.click(
      await screen.findByText(
        i18n.global.t('sideToolbar.queueProgressOverlay.clearQueueTooltip'),
      ),
    )

    expect(execute).toHaveBeenCalledWith('Comfy.ClearPendingTasks')
  })

  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true,
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true,
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true,
    ],
    ['frozen project', listProjectsAtLimit, frozenProject.id, true],
    ['projects off', null, null, true],
  ] as const)(
    'gates interrupt button by project.queue permission for %s',
    async ([, response, projectId, expected]) => {
      try {
        if (response) {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select(projectId)
        }
        renderControls()
        const interrupt = screen.queryByRole('button', {
          name: i18n.global.t('menu.interrupt'),
        })
        expect(interrupt !== null).toBe(expected)
      } finally {
        setSelectedProjectId(undefined)
      }
    },
  )
})
