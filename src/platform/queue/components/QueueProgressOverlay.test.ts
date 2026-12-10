import { getActivePinia } from 'pinia'
import { render, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent } from 'vue'

import QueueProgressOverlay from '@/platform/queue/components/QueueProgressOverlay.vue'
import type { JobListItem as JobListViewItem } from '@/platform/queue/presentation/queueDisplay'
import { i18n } from '@/i18n'
import { useAssetSelectionStore } from '@/platform/assets/stores/useAssetSelectionStore'
import type { JobStatus } from '@comfyorg/api-client/jobs/jobTypes'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { api } from '@/scripts/api'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false
}))

let itemToView: JobListViewItem | undefined

const QueueOverlayExpandedStub = defineComponent({
  name: 'QueueOverlayExpanded',
  props: {
    headerTitle: {
      type: String,
      required: true
    }
  },
  emits: ['viewItem'],
  setup(_, { emit }) {
    return {
      viewItem: () => itemToView && emit('viewItem', itemToView)
    }
  },
  template: `
    <div>
      <div data-testid="expanded-title">{{ headerTitle }}</div>
      <button data-testid="show-assets-button" @click="$emit('show-assets')" />
      <button data-testid="view-item-button" @click="viewItem" />
    </div>
  `
})

function createTask(id: string, status: JobStatus): TaskItemImpl {
  return new TaskItemImpl({
    id,
    status,
    create_time: 0,
    priority: 0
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
      type: 'output'
    }
  })
  return {
    id,
    meta: '',
    showClear: false,
    state: 'completed',
    taskRef: task,
    title: id
  }
}

function renderComponent(
  runningTasks: TaskItemImpl[],
  pendingTasks: TaskItemImpl[],
  expanded = true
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
      expanded
    },
    global: {
      plugins: [pinia, i18n],
      stubs: {
        QueueOverlayExpanded: QueueOverlayExpandedStub,
        QueueOverlayActive: defineComponent({
          emits: ['interruptAll'],
          template: `<button @click="$emit('interruptAll')">Interrupt all</button>`
        }),
        MediaLightbox: true
      }
    }
  })

  return { assetSelectionStore, sidebarTabStore, user }
}

describe('QueueProgressOverlay', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    itemToView = undefined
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
      cancelled: [confirmed]
    })
    vi.spyOn(useQueueStore(), 'update').mockResolvedValue(undefined)
    const { user } = renderComponent(
      [
        createTask(confirmed, 'in_progress'),
        createTask(unconfirmed, 'in_progress')
      ],
      [],
      false
    )

    await user.click(screen.getByRole('button', { name: 'Interrupt all' }))

    expect(cancelJobs).toHaveBeenCalledWith([confirmed, unconfirmed])
    expect(confirmedEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'resolved', outcome: 'cancelled' })
    )
    expect(unconfirmedEvents).toHaveBeenCalledTimes(1)
  })

  it('shows expanded header with running and queued labels', () => {
    renderComponent(
      [
        createTask('running-1', 'in_progress'),
        createTask('running-2', 'in_progress')
      ],
      [createTask('pending-1', 'pending')]
    )

    expect(screen.getByTestId('expanded-title')).toHaveTextContent(
      '2 running, 1 queued'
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
      []
    )

    await user.click(screen.getByTestId('view-item-button'))

    await waitFor(() =>
      expect(assetSelectionStore.selectedIdsArray).toEqual(['target-job'])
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
      []
    )

    await user.click(screen.getByTestId('view-item-button'))

    await waitFor(() =>
      expect(loadOutputAsset).toHaveBeenCalledWith('missing-job')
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
      expect(loadOutputAsset).toHaveBeenCalledWith('older-request')
    )

    itemToView = createCompletedJobView('latest-request')
    await user.click(screen.getByTestId('view-item-button'))
    await waitFor(() =>
      expect(assetSelectionStore.selectedIdsArray).toEqual(['latest-request'])
    )

    resolveFirst(true)
    await firstLoad
    await Promise.resolve()

    expect(assetSelectionStore.selectedIdsArray).toEqual(['latest-request'])
  })
})
