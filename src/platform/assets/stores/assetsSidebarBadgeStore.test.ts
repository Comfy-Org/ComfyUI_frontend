import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

vi.mock(import('@/platform/assets/adapters/outputAssetMappers'))

import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'

import { useAssetsSidebarBadgeStore } from '@/platform/assets/stores/assetsSidebarBadgeStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

const createHistoryTask = ({
  id,
  outputsCount,
  hasPreview = true,
}: {
  id: string
  outputsCount?: number
  hasPreview?: boolean
}) =>
  new TaskItemImpl({
    id,
    status: 'completed',
    create_time: Date.now(),
    priority: 1,
    outputs_count: outputsCount,
    preview_output: hasPreview
      ? {
          filename: `${id}.png`,
          subfolder: '',
          type: 'output',
          nodeId: '1',
          mediaType: 'images',
        }
      : undefined,
  })

describe('useAssetsSidebarBadgeStore', () => {
  it('does not count initial fetched history when store starts before hydration', async () => {
    const queueStore = useQueueStore()
    const assetsSidebarBadgeStore = useAssetsSidebarBadgeStore()

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', outputsCount: 2 }),
    ]
    await nextTick()
    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    queueStore.hasFetchedHistorySnapshot = true
    await nextTick()
    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)
  })

  it('counts new history items after baseline hydration while assets tab is closed', async () => {
    const queueStore = useQueueStore()
    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', outputsCount: 2 }),
    ]
    queueStore.hasFetchedHistorySnapshot = true

    const assetsSidebarBadgeStore = useAssetsSidebarBadgeStore()
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-2', hasPreview: true }),
      ...queueStore.historyTasks,
    ]
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(1)
  })

  it('does not count preview fallback when server outputsCount is zero', async () => {
    const queueStore = useQueueStore()
    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', outputsCount: 2 }),
    ]
    queueStore.hasFetchedHistorySnapshot = true

    const assetsSidebarBadgeStore = useAssetsSidebarBadgeStore()
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-2', outputsCount: 0, hasPreview: true }),
      ...queueStore.historyTasks,
    ]
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)
  })

  it('adds only delta when a seen job gains more outputs', async () => {
    const queueStore = useQueueStore()
    const assetsSidebarBadgeStore = useAssetsSidebarBadgeStore()

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', hasPreview: true }),
    ]
    queueStore.hasFetchedHistorySnapshot = true
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', outputsCount: 3 }),
    ]
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(2)
  })

  it('treats a reappearing job as unseen after it aged out of history', async () => {
    const queueStore = useQueueStore()
    const assetsSidebarBadgeStore = useAssetsSidebarBadgeStore()

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', outputsCount: 2 }),
    ]
    queueStore.hasFetchedHistorySnapshot = true
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-2', outputsCount: 1 }),
    ]
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(1)

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', outputsCount: 1 }),
      createHistoryTask({ id: 'job-2', outputsCount: 1 }),
    ]
    await nextTick()

    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(2)
  })

  it('clears and suppresses count while assets tab is open', async () => {
    const queueStore = useQueueStore()
    const sidebarTabStore = useSidebarTabStore()
    const assetsSidebarBadgeStore = useAssetsSidebarBadgeStore()

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-1', outputsCount: 2 }),
    ]
    queueStore.hasFetchedHistorySnapshot = true
    await nextTick()
    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-2', outputsCount: 4 }),
      ...queueStore.historyTasks,
    ]
    await nextTick()
    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(4)

    sidebarTabStore.activeSidebarTabId = 'assets'
    await nextTick()
    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-3', outputsCount: 4 }),
      ...queueStore.historyTasks,
    ]
    await nextTick()
    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(0)

    sidebarTabStore.activeSidebarTabId = 'node-library'
    await nextTick()

    queueStore.historyTasks = [
      createHistoryTask({ id: 'job-4', outputsCount: 1 }),
      ...queueStore.historyTasks,
    ]
    await nextTick()
    expect(assetsSidebarBadgeStore.unseenAddedAssetsCount).toBe(1)
  })
})
