import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { i18n } from '@/i18n'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

import QueueOverlayHeader from './QueueOverlayHeader.vue'

const renderHeader = (props = {}) =>
  render(QueueOverlayHeader, {
    props: {
      headerTitle: 'Job queue',
      queuedCount: 3,
      ...props,
    },
    global: {
      plugins: [i18n],
    },
  })

describe('QueueOverlayHeader', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    useSidebarTabStore().activeSidebarTabId = null
    useSettingStore().$patch({
      settingValues: {
        'Comfy.Queue.QPOV2': true,
        'Comfy.Queue.ShowRunProgressBar': true,
      },
    })
    vi.mocked(useSettingStore().set).mockResolvedValue({ status: 'saved' })
    vi.mocked(useSettingStore().setMany).mockResolvedValue(undefined)
  })

  it('renders header title', () => {
    renderHeader()
    expect(screen.getByText('Job queue')).toBeInTheDocument()
  })

  it('shows clear queue text and emits clear queued', async () => {
    const user = userEvent.setup()
    const clearQueuedSpy = vi.fn()

    renderHeader({ queuedCount: 4, onClearQueued: clearQueuedSpy })

    expect(screen.getByText('Clear queue')).toBeInTheDocument()
    expect(screen.queryByText('4 queued')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Clear queued' }))
    expect(clearQueuedSpy).toHaveBeenCalledOnce()
  })

  it('disables clear queued button when queued count is zero', () => {
    renderHeader({ queuedCount: 0 })

    expect(screen.getByRole('button', { name: 'Clear queued' })).toBeDisabled()
    expect(screen.getByText('Clear queue')).toBeInTheDocument()
  })

  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true,
    ],
    ['projects off', null, null, true],
  ] as const)(
    'gates Clear queue header control by project.queue permission for %s',
    async ([, response, projectId, expected]) => {
      onTestFinished(() => setSelectedProjectId(undefined))
      if (response) {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }

      renderHeader({ queuedCount: 4 })

      expect(
        screen.queryByRole('button', { name: 'Clear queued' }) !== null,
      ).toBe(expected)
      expect(screen.queryByText('Clear queue') !== null).toBe(expected)
    },
  )

  it('emits clear history from the menu', async () => {
    const user = userEvent.setup()
    const clearHistorySpy = vi.fn()

    renderHeader({ onClearHistory: clearHistorySpy })

    expect(
      screen.getByRole('button', { name: 'More options' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'More options' }))
    await user.click(
      screen.getByRole('menuitem', { name: 'Clear job history' }),
    )
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(clearHistorySpy).toHaveBeenCalledOnce()
  })

  it('opens floating queue progress overlay when disabling from the menu', async () => {
    const user = userEvent.setup()

    renderHeader()

    await user.click(screen.getByRole('button', { name: 'More options' }))
    await user.click(
      screen.getByRole('menuitemcheckbox', { name: 'Docked Job History' }),
    )

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(useSettingStore().setMany).toHaveBeenCalledTimes(1)
    expect(useSettingStore().setMany).toHaveBeenCalledWith({
      'Comfy.Queue.QPOV2': false,
      'Comfy.Queue.History.Expanded': true,
    })
    expect(useSettingStore().set).not.toHaveBeenCalled()
    expect(useSidebarTabStore().activeSidebarTabId).toBe(null)
  })

  it('opens docked job history sidebar when enabling from the menu', async () => {
    const user = userEvent.setup()
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false

    renderHeader()

    await user.click(screen.getByRole('button', { name: 'More options' }))
    await user.click(
      screen.getByRole('menuitemcheckbox', { name: 'Docked Job History' }),
    )

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(useSettingStore().set).toHaveBeenCalledTimes(1)
    expect(useSettingStore().set).toHaveBeenCalledWith(
      'Comfy.Queue.QPOV2',
      true,
    )
    expect(useSettingStore().setMany).not.toHaveBeenCalled()
    expect(useSidebarTabStore().activeSidebarTabId).toBe('job-history')
  })

  it('keeps docked target open even when enabling persistence fails', async () => {
    const user = userEvent.setup()
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false
    vi.mocked(useSettingStore().set).mockRejectedValueOnce(
      new Error('persistence failed'),
    )

    renderHeader()

    await user.click(screen.getByRole('button', { name: 'More options' }))
    await user.click(
      screen.getByRole('menuitemcheckbox', { name: 'Docked Job History' }),
    )

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(useSettingStore().set).toHaveBeenCalledWith(
      'Comfy.Queue.QPOV2',
      true,
    )
    expect(useSidebarTabStore().activeSidebarTabId).toBe('job-history')
  })

  it('closes the menu when disabling persistence fails', async () => {
    const user = userEvent.setup()
    vi.mocked(useSettingStore().setMany).mockRejectedValueOnce(
      new Error('persistence failed'),
    )

    renderHeader()

    await user.click(screen.getByRole('button', { name: 'More options' }))
    await user.click(
      screen.getByRole('menuitemcheckbox', { name: 'Docked Job History' }),
    )

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(useSettingStore().setMany).toHaveBeenCalledWith({
      'Comfy.Queue.QPOV2': false,
      'Comfy.Queue.History.Expanded': true,
    })
  })

  it('toggles show run progress bar setting from the menu', async () => {
    const user = userEvent.setup()

    renderHeader()

    await user.click(screen.getByRole('button', { name: 'More options' }))
    await user.click(
      screen.getByRole('menuitemcheckbox', { name: 'Show run progress bar' }),
    )

    expect(useSettingStore().setInBackground).toHaveBeenCalledTimes(1)
    expect(useSettingStore().setInBackground).toHaveBeenCalledWith(
      'Comfy.Queue.ShowRunProgressBar',
      false,
    )
  })
})
