import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useInterruptibleJob } from '@/platform/queue/composables/useInterruptibleJob'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useExecutionStore } from '@/stores/executionStore'

function createJob(
  id: string,
  status: JobListItem['status'],
  overrides: Partial<JobListItem> = {},
): TaskItemImpl {
  return new TaskItemImpl({
    id,
    status,
    create_time: 1,
    outputs_count: 0,
    previewable_outputs_count: 0,
    priority: 1,
    ...overrides,
  })
}

describe('useInterruptibleJob', () => {
  afterEach(() => {
    setSelectedProjectId(undefined)
  })

  it('returns null when activeJobId is found only in pendingTasks with can_cancel false', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.editor,
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')

    const executionStore = useExecutionStore()
    const queueStore = useQueueStore()
    executionStore.activeJobId = 'job-pending-other'
    queueStore.runningTasks = []
    queueStore.pendingTasks = [
      createJob('job-pending-other', 'pending', { can_cancel: false }),
    ]

    const { interruptibleJobId, canInterrupt } = useInterruptibleJob()

    expect(interruptibleJobId.value).toBeNull()
    expect(canInterrupt.value).toBe(false)
  })

  it('keeps activeJobId when it is absent from runningTasks and pendingTasks', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.editor,
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')

    const executionStore = useExecutionStore()
    const queueStore = useQueueStore()
    executionStore.activeJobId = 'job-unlisted'
    queueStore.runningTasks = []
    queueStore.pendingTasks = []

    const { interruptibleJobId, canInterrupt } = useInterruptibleJob()

    expect(interruptibleJobId.value).toBe('job-unlisted')
    expect(canInterrupt.value).toBe(true)
  })

  it('keeps activeJobId unchanged when Projects is unavailable and can_cancel is absent', () => {
    const executionStore = useExecutionStore()
    const queueStore = useQueueStore()
    executionStore.activeJobId = 'job-pending-local'
    queueStore.runningTasks = []
    queueStore.pendingTasks = [createJob('job-pending-local', 'pending')]

    const { interruptibleJobId, canInterrupt } = useInterruptibleJob()

    expect(interruptibleJobId.value).toBe('job-pending-local')
    expect(canInterrupt.value).toBe(true)
  })

  it('honors explicit can_cancel false even when Projects is unavailable', () => {
    const executionStore = useExecutionStore()
    const queueStore = useQueueStore()
    executionStore.activeJobId = 'job-pending-denied'
    queueStore.runningTasks = []
    queueStore.pendingTasks = [
      createJob('job-pending-denied', 'pending', { can_cancel: false }),
    ]

    const { interruptibleJobId, canInterrupt } = useInterruptibleJob()

    expect(interruptibleJobId.value).toBeNull()
    expect(canInterrupt.value).toBe(false)
  })
})
