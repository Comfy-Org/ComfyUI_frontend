import type { JobStatus } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { i18n } from '@/i18n'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

import QueueStatusToast from './QueueStatusToast.vue'

const task = (id: string, status: JobStatus, canCancel?: boolean) =>
  new TaskItemImpl({
    id,
    status,
    create_time: 0,
    priority: 0,
    can_cancel: canCancel,
  })

function renderToast(running: TaskItemImpl[], pending: TaskItemImpl[] = []) {
  const queueStore = useQueueStore()
  queueStore.runningTasks = running
  queueStore.pendingTasks = pending
  vi.mocked(queueStore.update).mockResolvedValue(undefined)
  const user = userEvent.setup()
  render(QueueStatusToast, {
    global: { plugins: [i18n], stubs: { MediaLightbox: true } },
  })
  return { user, queueStore }
}
const chip = () => screen.getByTestId('queue-status-toast')

/** The server confirms, and the runs leave the queue. */
async function drain(canceled: string[]) {
  const queueStore = useQueueStore()
  queueStore.runningTasks = []
  queueStore.pendingTasks = []
  queueStore.historyTasks = canceled.map((id) => task(id, 'failed'))
  await nextTick()
}

describe('QueueStatusToast', () => {
  beforeEach(() => {
    sessionStorage.clear()
    i18n.global.locale.value = 'en'
  })

  it('lists the runs of the queue and cancels them all', async () => {
    const { user, queueStore } = renderToast(
      [task('a', 'in_progress')],
      [task('b', 'pending')],
    )
    vi.mocked(queueStore.cancelJobs).mockResolvedValue({
      cancelled: ['a', 'b'],
    })

    await user.click(chip())
    expect(screen.getAllByTestId('queue-status-row')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Cancel all' }))

    expect(queueStore.cancelJobs).toHaveBeenCalledWith(['a', 'b'])
    await drain(['a', 'b'])
    expect(chip()).toHaveTextContent('Cancelled')
  })

  it('does not call a run cancelled when the server did not confirm it', async () => {
    const { user, queueStore } = renderToast([task('a', 'in_progress')])
    vi.mocked(queueStore.cancelJob).mockResolvedValue(undefined)

    await user.click(chip())
    await user.click(screen.getByTestId('queue-status-row-cancel'))

    expect(queueStore.cancelJob).toHaveBeenCalledWith('a')
    await drain(['a'])
    expect(chip()).toHaveTextContent('Failed')
  })

  it('leaves out the runs that this person may not cancel', async () => {
    const { user } = renderToast(
      [task('a', 'in_progress', true)],
      [task('b', 'pending', false)],
    )

    await user.click(chip())

    expect(screen.getAllByTestId('queue-status-row')).toHaveLength(2)
    expect(screen.getAllByTestId('queue-status-row-cancel')).toHaveLength(1)
  })

  it('opens Job history', async () => {
    const { user } = renderToast([task('a', 'in_progress')])

    await user.click(chip())
    await user.click(screen.getByRole('button', { name: 'Job history' }))

    expect(useSidebarTabStore().activeSidebarTabId).toBe('job-history')
  })
})
