import type { JobListItem, JobStatus } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { defineComponent } from 'vue'

import { i18n } from '@/i18n'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useAssetSelectionStore } from '@/platform/assets/stores/useAssetSelectionStore'
import QueueProgressOverlay from '@/platform/queue/components/QueueProgressOverlay.vue'
import type { JobListItem as JobListViewItem } from '@/platform/queue/presentation/queueDisplay'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { api } from '@/scripts/api'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

let itemToView: JobListViewItem | undefined

const QueueOverlayExpandedStub = defineComponent({
  name: 'QueueOverlayExpanded',
  props: {
    headerTitle: {
      type: String,
      required: true,
    },
  },
  emits: ['viewItem'],
  setup(_, { emit }) {
    return {
      viewItem: () => itemToView && emit('viewItem', itemToView),
    }
  },
  template: `
    <div>
      <div data-testid="expanded-title">{{ headerTitle }}</div>
      <button data-testid="show-assets-button" @click="$emit('show-assets')" />
      <button data-testid="view-item-button" @click="viewItem" />
    </div>
  `,
})

function createTask(
  id: string,
  status: JobStatus,
  overrides: Partial<JobListItem> = {},
): TaskItemImpl {
  return new TaskItemImpl({
    id,
    status,
    create_time: 0,
    priority: 0,
    ...overrides,
  })
}

function createCompletedJobView(id: string): JobListViewItem {
  const task = new TaskItemImpl({
    id,
    status: 'completed',
    create_time: 0,
    priority: 0,
    preview_output: {
      filename: `${id}.png`,
      mediaType: 'images',
      nodeId: '1',
      subfolder: '',
      type: 'output',
    },
  })
  return {
    id,
    meta: '',
    showClear: false,
    state: 'completed',
    taskRef: task,
    title: id,
  }
}

function renderComponent(
  runningTasks: TaskItemImpl[],
  pendingTasks: TaskItemImpl[],
  expanded = true,
) {
  const pinia = getActivePinia()!
  const queueStore = useQueueStore(pinia)
  const assetSelectionStore = useAssetSelectionStore(pinia)
  const sidebarTabStore = useSidebarTabStore(pinia)
  queueStore.runningTasks = runningTasks
  queueStore.pendingTasks = pendingTasks

  const user = userEvent.setup()

  render(QueueProgressOverlay, {
    props: {
      expanded,
    },
    global: {
      plugins: [pinia, i18n],
      stubs: {
        QueueOverlayExpanded: QueueOverlayExpandedStub,
        QueueOverlayActive: defineComponent({
          emits: ['interruptAll'],
          template: `<button @click="$emit('interruptAll')">Interrupt all</button>`,
        }),
        MediaLightbox: true,
      },
    },
  })

  return { assetSelectionStore, sidebarTabStore, user }
}

function renderActiveOverlay(runningTasks: TaskItemImpl[]) {
  const pinia = getActivePinia()!
  const queueStore = useQueueStore(pinia)
  queueStore.runningTasks = runningTasks
  queueStore.pendingTasks = []
  vi.spyOn(queueStore, 'update').mockResolvedValue()

  const user = userEvent.setup()

  render(QueueProgressOverlay, {
    props: {
      expanded: false,
      menuHovered: true,
    },
    global: {
      plugins: [pinia, i18n],
      stubs: {
        QueueOverlayExpanded: QueueOverlayExpandedStub,
        MediaLightbox: true,
      },
    },
  })

  return { user }
}

describe('QueueProgressOverlay', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    itemToView = undefined
  })

  afterEach(() => {
    setSelectedProjectId(undefined)
  })

  it('settles only the Runs confirmed by Interrupt All without interruption frames', async () => {
    const confirmed = 'confirmed-run'
    const unconfirmed = 'unconfirmed-run'
    const confirmedEvents = vi.fn()
    const unconfirmedEvents = vi.fn()
    const confirmedRun = runImageOutput.start('local', confirmedEvents)
    const unconfirmedRun = runImageOutput.start('local', unconfirmedEvents)
    confirmedRun.beginSubmission(['save-image'])
    confirmedRun.accept(confirmed)
    unconfirmedRun.beginSubmission(['save-image'])
    unconfirmedRun.accept(unconfirmed)
    onTestFinished(() => {
      runImageOutput.observeFailure(confirmed, 'cancelled')
      runImageOutput.observeFailure(unconfirmed, 'cancelled')
    })
    const cancelJobs = vi.spyOn(api, 'cancelJobs').mockResolvedValue({
      cancelled: [confirmed],
    })
    vi.spyOn(useQueueStore(), 'update').mockResolvedValue(undefined)
    const { user } = renderComponent(
      [
        createTask(confirmed, 'in_progress'),
        createTask(unconfirmed, 'in_progress'),
      ],
      [],
      false,
    )

    await user.click(screen.getByRole('button', { name: 'Interrupt all' }))

    expect(cancelJobs).toHaveBeenCalledWith([confirmed, unconfirmed])
    expect(confirmedEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'resolved', outcome: 'cancelled' }),
    )
    expect(unconfirmedEvents).toHaveBeenCalledTimes(1)
  })

  it('shows expanded header with running and waiting labels', () => {
    renderComponent(
      [
        createTask('running-1', 'in_progress'),
        createTask('running-2', 'in_progress'),
      ],
      [createTask('pending-1', 'pending')],
    )

    expect(screen.getByTestId('expanded-title')).toHaveTextContent(
      '2 running, 1 waiting',
    )
  })

  it('shows only running label when queued count is zero', () => {
    renderComponent([createTask('running-1', 'in_progress')], [])

    expect(screen.getByTestId('expanded-title')).toHaveTextContent('1 running')
  })

  it('shows job queue title when there are no active jobs', () => {
    renderComponent([], [])

    expect(screen.getByTestId('expanded-title')).toHaveTextContent('Job Queue')
  })

  it('toggles the assets sidebar tab when show-assets is clicked', async () => {
    const { sidebarTabStore, user } = renderComponent([], [])

    expect(sidebarTabStore.activeSidebarTabId).toBe(null)

    await user.click(screen.getByTestId('show-assets-button'))
    expect(sidebarTabStore.activeSidebarTabId).toBe('assets')

    await user.click(screen.getByTestId('show-assets-button'))
    expect(sidebarTabStore.activeSidebarTabId).toBe(null)
  })

  it('loads older pages before selecting a job asset', async () => {
    itemToView = createCompletedJobView('target-job')
    const loadOutputAsset = vi
      .spyOn(useAssetsStore(), 'loadOutputAsset')
      .mockResolvedValue(true)
    const { assetSelectionStore, sidebarTabStore, user } = renderComponent(
      [],
      [],
    )

    await user.click(screen.getByTestId('view-item-button'))

    await waitFor(() =>
      expect(assetSelectionStore.selectedIdsArray).toEqual(['target-job']),
    )
    expect(loadOutputAsset).toHaveBeenCalledWith('target-job')
    expect(sidebarTabStore.activeSidebarTabId).toBe('assets')
  })

  it('does not select a missing job asset when pagination cannot advance', async () => {
    itemToView = createCompletedJobView('missing-job')
    const loadOutputAsset = vi
      .spyOn(useAssetsStore(), 'loadOutputAsset')
      .mockResolvedValue(false)
    const { assetSelectionStore, sidebarTabStore, user } = renderComponent(
      [],
      [],
    )

    await user.click(screen.getByTestId('view-item-button'))

    await waitFor(() =>
      expect(loadOutputAsset).toHaveBeenCalledWith('missing-job'),
    )
    expect(assetSelectionStore.selectedIdsArray).toEqual([])
    expect(sidebarTabStore.activeSidebarTabId).toBe('assets')
  })

  it('keeps the latest asset selection when an older request finishes last', async () => {
    let resolveFirst!: (found: boolean) => void
    const firstLoad = new Promise<boolean>((resolve) => {
      resolveFirst = resolve
    })
    const loadOutputAsset = vi
      .spyOn(useAssetsStore(), 'loadOutputAsset')
      .mockImplementationOnce(() => firstLoad)
      .mockResolvedValueOnce(true)
    itemToView = createCompletedJobView('older-request')
    const { assetSelectionStore, user } = renderComponent([], [])

    await user.click(screen.getByTestId('view-item-button'))
    await waitFor(() =>
      expect(loadOutputAsset).toHaveBeenCalledWith('older-request'),
    )

    itemToView = createCompletedJobView('latest-request')
    await user.click(screen.getByTestId('view-item-button'))
    await waitFor(() =>
      expect(assetSelectionStore.selectedIdsArray).toEqual(['latest-request']),
    )

    resolveFirst(true)
    await firstLoad
    await Promise.resolve()

    expect(assetSelectionStore.selectedIdsArray).toEqual(['latest-request'])
  })

  it('hides Interrupt All while keeping total running count when project allows cancel but all running jobs have can_cancel false', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.editor,
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')

    renderActiveOverlay([
      createTask('other-1', 'in_progress', { can_cancel: false }),
      createTask('other-2', 'in_progress', { can_cancel: false }),
    ])

    expect(screen.getByText('2')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Interrupt all running jobs' }),
    ).not.toBeInTheDocument()
  })

  it('shows Interrupt All and cancels only eligible runs when project-wide cancel is false but a running job has can_cancel true', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.runner,
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const cancelJobs = vi.spyOn(api, 'cancelJobs').mockResolvedValue(undefined)

    const { user } = renderActiveOverlay([
      createTask('own-running', 'in_progress', { can_cancel: true }),
      createTask('other-running', 'in_progress', { can_cancel: false }),
    ])

    expect(screen.getByText('2')).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Interrupt all running jobs' }),
    )

    expect(cancelJobs).toHaveBeenCalledExactlyOnceWith(['own-running'])
  })

  it('keeps Interrupt All visible and cancels running jobs when Projects is off and can_cancel is absent', async () => {
    const cancelJobs = vi.spyOn(api, 'cancelJobs').mockResolvedValue(undefined)

    const { user } = renderActiveOverlay([
      createTask('local-running', 'in_progress'),
    ])

    expect(screen.getByText('1')).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Interrupt all running jobs' }),
    )

    expect(cancelJobs).toHaveBeenCalledExactlyOnceWith(['local-running'])
  })

  it('hides Interrupt All when Projects is off and every running job has explicit can_cancel false', () => {
    renderActiveOverlay([
      createTask('denied-running', 'in_progress', { can_cancel: false }),
    ])

    expect(screen.getByText('1')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Interrupt all running jobs' }),
    ).not.toBeInTheDocument()
  })
})
