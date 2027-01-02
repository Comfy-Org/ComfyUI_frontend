import type { JobDetail, JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { useTelemetry } from '@comfyorg/telemetry'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { LOCAL_MCP_USAGE_SOURCE } from '@/platform/localMcp/localMcpConnection'
import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'
import { getJobDetail } from '@/platform/queue/services/jobOutputCache'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/queue/services/jobOutputCache'), { spy: true })

const NOW = 1_000_000

const task = (
  id: string,
  createTime = NOW + 10,
  status: JobListItem['status'] = 'completed',
) =>
  new TaskItemImpl({
    id,
    status,
    create_time: createTime,
    outputs_count: 0,
    previewable_outputs_count: 0,
    priority: 1,
  } satisfies JobListItem)

const detailWithSource = (source?: string) =>
  ({
    id: 'x',
    status: 'completed',
    create_time: NOW + 10,
    outputs_count: 0,
    previewable_outputs_count: 0,
    workflow: { extra_data: source ? { comfy_usage_source: source } : {} },
  }) as JobDetail

const flush = async () => {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('useLocalMcpStore', () => {
  const trackLocalMcpEvent = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    trackLocalMcpEvent.mockClear()
    vi.mocked(getJobDetail).mockReset()
    vi.mocked(useTelemetry).mockReturnValue({
      trackLocalMcpEvent,
    } as unknown as ReturnType<typeof useTelemetry>)
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
  })

  it('tracks exposure once per session', () => {
    const store = useLocalMcpStore()
    store.trackExposed()
    store.trackExposed()

    expect(trackLocalMcpEvent).toHaveBeenCalledExactlyOnceWith({
      name: TelemetryEvents.LOCAL_MCP_EXPOSED,
      properties: {},
    })
  })

  it('tracks the panel opening once per session', () => {
    const store = useLocalMcpStore()
    store.trackOpened()
    store.trackOpened()

    expect(trackLocalMcpEvent).toHaveBeenCalledExactlyOnceWith({
      name: TelemetryEvents.LOCAL_MCP_OPENED,
      properties: {},
    })
  })

  it('tracks each path selection', () => {
    const store = useLocalMcpStore()
    store.trackPathSelected('cursor', 'copy_config')
    store.trackPathSelected(undefined, 'open_docs')

    expect(trackLocalMcpEvent).toHaveBeenNthCalledWith(1, {
      name: TelemetryEvents.LOCAL_MCP_PATH_SELECTED,
      properties: { client: 'cursor', action: 'copy_config' },
    })
    expect(trackLocalMcpEvent).toHaveBeenNthCalledWith(2, {
      name: TelemetryEvents.LOCAL_MCP_PATH_SELECTED,
      properties: { client: undefined, action: 'open_docs' },
    })
  })

  it('tracks why Desktop could not provide the MCP tools', () => {
    const store = useLocalMcpStore()
    store.trackDesktopToolsFailed('unavailable')
    store.trackDesktopToolsFailed('rejected')

    expect(trackLocalMcpEvent).toHaveBeenNthCalledWith(1, {
      name: TelemetryEvents.LOCAL_MCP_DESKTOP_TOOLS_FAILED,
      properties: { reason: 'unavailable' },
    })
    expect(trackLocalMcpEvent).toHaveBeenNthCalledWith(2, {
      name: TelemetryEvents.LOCAL_MCP_DESKTOP_TOOLS_FAILED,
      properties: { reason: 'rejected' },
    })
  })

  describe('connection watcher', () => {
    it('reports connected when a new job carries the MCP usage source', async () => {
      vi.mocked(getJobDetail).mockResolvedValue(
        detailWithSource(LOCAL_MCP_USAGE_SOURCE),
      )
      const store = useLocalMcpStore()
      store.trackOpened()
      trackLocalMcpEvent.mockClear()
      store.startWatching()

      useQueueStore().historyTasks = [task('job-1')]
      await flush()

      expect(store.connected).toBe(true)
      expect(trackLocalMcpEvent).toHaveBeenCalledExactlyOnceWith({
        name: TelemetryEvents.LOCAL_MCP_CONNECTED,
        properties: {
          usage_source: LOCAL_MCP_USAGE_SOURCE,
          panel_opened_this_session: true,
        },
      })
    })

    it('waits for a running MCP job to finish before reading its source', async () => {
      vi.mocked(getJobDetail).mockImplementation(async (id) =>
        id === 'job-1'
          ? detailWithSource(LOCAL_MCP_USAGE_SOURCE)
          : detailWithSource(),
      )
      const store = useLocalMcpStore()
      store.startWatching()

      const queueStore = useQueueStore()
      queueStore.runningTasks = [task('job-1', NOW + 10, 'in_progress')]
      await flush()
      expect(getJobDetail).not.toHaveBeenCalled()

      queueStore.runningTasks = []
      queueStore.historyTasks = [task('job-1')]
      await flush()

      expect(getJobDetail).toHaveBeenCalledExactlyOnceWith('job-1')
      expect(store.connected).toBe(true)
    })

    it('ignores jobs from other sources', async () => {
      vi.mocked(getJobDetail).mockResolvedValue(
        detailWithSource('comfyui-frontend'),
      )
      const store = useLocalMcpStore()
      store.startWatching()

      useQueueStore().historyTasks = [task('job-1')]
      await flush()

      expect(store.connected).toBe(false)
      expect(trackLocalMcpEvent).not.toHaveBeenCalled()
    })

    it('ignores jobs created before the watcher started', async () => {
      const store = useLocalMcpStore()
      store.startWatching()

      useQueueStore().historyTasks = [task('old', NOW - 1)]
      await flush()

      expect(getJobDetail).not.toHaveBeenCalled()
      expect(store.connected).toBe(false)
    })

    it('inspects each job once', async () => {
      vi.mocked(getJobDetail).mockResolvedValue(detailWithSource())
      const store = useLocalMcpStore()
      store.startWatching()

      useQueueStore().historyTasks = [task('job-1')]
      await flush()
      useQueueStore().historyTasks = [task('job-1'), task('job-2')]
      await flush()

      expect(getJobDetail).toHaveBeenCalledTimes(2)
    })

    it('reports success at most once', async () => {
      vi.mocked(getJobDetail).mockResolvedValue(
        detailWithSource(LOCAL_MCP_USAGE_SOURCE),
      )
      const store = useLocalMcpStore()
      store.startWatching()
      useQueueStore().historyTasks = [task('job-1')]
      await flush()
      useQueueStore().historyTasks = [task('job-1'), task('job-2')]
      await flush()
      expect(trackLocalMcpEvent).toHaveBeenCalledTimes(1)
    })

    it('never reports again once a previous session already connected', async () => {
      localStorage.setItem('Comfy.LocalMcp.Connected', 'true')
      vi.mocked(getJobDetail).mockResolvedValue(
        detailWithSource(LOCAL_MCP_USAGE_SOURCE),
      )
      const store = useLocalMcpStore()
      expect(store.connected).toBe(true)
      store.startWatching()
      useQueueStore().historyTasks = [task('job-3')]
      await flush()
      expect(trackLocalMcpEvent).not.toHaveBeenCalled()
    })

    it('retries a job whose detail was unavailable', async () => {
      vi.mocked(getJobDetail)
        .mockResolvedValueOnce(undefined)
        .mockImplementation(async (id) =>
          detailWithSource(id === 'job-1' ? LOCAL_MCP_USAGE_SOURCE : undefined),
        )
      const store = useLocalMcpStore()
      store.startWatching()

      useQueueStore().historyTasks = [task('job-1')]
      await flush()
      expect(store.connected).toBe(false)
      useQueueStore().historyTasks = [task('job-1'), task('job-2')]
      await flush()

      expect(getJobDetail).toHaveBeenCalledWith('job-1')
      expect(
        vi.mocked(getJobDetail).mock.calls.filter(([id]) => id === 'job-1'),
      ).toHaveLength(2)
      expect(store.connected).toBe(true)
    })

    describe('queue refreshes', () => {
      beforeEach(() => {
        vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
        vi.mocked(api.getHistory).mockImplementation(async () => [
          task('job-1').job,
        ])
        vi.mocked(getJobDetail).mockResolvedValue(undefined)
      })

      it('retries a failed detail on an equivalent refresh and stops on connection', async () => {
        vi.mocked(getJobDetail)
          .mockResolvedValueOnce(undefined)
          .mockResolvedValue(detailWithSource(LOCAL_MCP_USAGE_SOURCE))
        const store = useLocalMcpStore()
        store.startWatching()
        const queue = useQueueStore()
        await queue.update()
        const tasks = queue.tasks
        expect(store.connected).toBe(false)
        expect(getJobDetail).toHaveBeenCalledExactlyOnceWith('job-1')

        await queue.update()
        expect(queue.tasks).toBe(tasks)
        expect(store.connected).toBe(true)
        await queue.update()
        expect(getJobDetail).toHaveBeenCalledTimes(2)
        expect(trackLocalMcpEvent).toHaveBeenCalledTimes(1)
      })

      it('counts completed queue reads once each, including a queued refresh, up to three attempts', async () => {
        useLocalMcpStore().startWatching()
        const queue = useQueueStore()
        await queue.update()
        const refresh = queue.update()
        await Promise.all([refresh, queue.updateFresh(), queue.update()])
        expect(api.getQueue).toHaveBeenCalledTimes(3)
        expect(getJobDetail).toHaveBeenCalledTimes(3)
        await queue.update()
        expect(getJobDetail).toHaveBeenCalledTimes(3)
      })

      it('skips aborted reads and retries when only the queue succeeds', async () => {
        useLocalMcpStore().startWatching()
        const queue = useQueueStore()
        await queue.update()
        const abort = new DOMException('Aborted', 'AbortError')
        vi.mocked(api.getQueue).mockRejectedValueOnce(abort)
        vi.mocked(api.getHistory).mockRejectedValue(abort)
        await queue.update()
        expect(getJobDetail).toHaveBeenCalledTimes(1)
        await queue.update()
        expect(getJobDetail).toHaveBeenCalledTimes(2)
      })

      it('skips in-flight and successfully inspected jobs independently across restarts', async () => {
        let finishOld: (detail: JobDetail) => void = () => {}
        let finishNew: () => void = () => {}
        const oldRead = new Promise<JobDetail>((resolve) => {
          finishOld = resolve
        })
        const newRead = new Promise<undefined>((resolve) => {
          finishNew = () => resolve(undefined)
        })
        vi.mocked(api.getHistory).mockImplementation(async () => [
          task('job-1').job,
          task('job-2').job,
        ])
        vi.mocked(getJobDetail)
          .mockReturnValueOnce(oldRead)
          .mockResolvedValueOnce(detailWithSource())
          .mockReturnValueOnce(newRead)
        const store = useLocalMcpStore()
        store.startWatching()
        const queue = useQueueStore()
        await queue.update()
        await queue.update()
        expect(vi.mocked(getJobDetail).mock.calls).toEqual([
          ['job-1'],
          ['job-2'],
        ])

        store.stopWatching()
        store.startWatching()
        finishOld(detailWithSource(LOCAL_MCP_USAGE_SOURCE))
        await queue.update()
        expect(store.connected).toBe(false)
        expect(trackLocalMcpEvent).not.toHaveBeenCalled()
        expect(getJobDetail).toHaveBeenCalledTimes(3)

        finishNew()
        await queue.update()
        expect(getJobDetail).toHaveBeenCalledTimes(4)
        expect(getJobDetail).toHaveBeenLastCalledWith('job-1')
      })
    })

    it('ignores an inspection that finishes after stopWatching', async () => {
      let resolveDetail: (detail: JobDetail) => void = () => {}
      vi.mocked(getJobDetail).mockReturnValue(
        new Promise<JobDetail>((resolve) => {
          resolveDetail = resolve
        }),
      )
      const store = useLocalMcpStore()
      store.startWatching()
      useQueueStore().historyTasks = [task('job-1')]
      await flush()

      store.stopWatching()
      resolveDetail(detailWithSource(LOCAL_MCP_USAGE_SOURCE))
      await flush()

      expect(store.connected).toBe(false)
      expect(trackLocalMcpEvent).not.toHaveBeenCalled()
    })

    it('stops inspecting jobs after stopWatching', async () => {
      const store = useLocalMcpStore()
      store.startWatching()
      store.stopWatching()

      useQueueStore().historyTasks = [task('job-1')]
      await flush()

      expect(getJobDetail).not.toHaveBeenCalled()
    })
  })
})
