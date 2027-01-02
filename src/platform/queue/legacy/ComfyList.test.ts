import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import userEvent from '@testing-library/user-event'
import { within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'

import { ComfyList } from './ComfyList'
import type { LegacyQueueHost } from './types'

vi.mock(import('@/scripts/app'))

function createList(type = 'queue') {
  const host: LegacyQueueHost = {
    restoreOutputs: vi.fn(),
  }
  const list = new ComfyList(app, host, type, type)
  document.body.append(list.element)
  onTestFinished(() => list.element.remove())
  return { list, host }
}

const job: JobListItem = {
  id: 'job-1',
  status: 'completed',
  create_time: 1,
  priority: 1,
}

const workflow: ComfyWorkflowJSON = {
  last_node_id: 0,
  last_link_id: 0,
  nodes: [],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

function queueEntry(id: string, extraData: object) {
  return [1, id, {}, extraData, []]
}

describe('legacy queue and history lists', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getHistory').mockResolvedValue([])
    vi.spyOn(api, 'getQueue').mockResolvedValue({ Running: [], Pending: [] })
    vi.spyOn(api, 'getJobDetail').mockResolvedValue(undefined)
    vi.spyOn(api, 'fetchApi').mockResolvedValue(Response.json({}))
    vi.spyOn(api, 'interrupt').mockResolvedValue(undefined)
    vi.spyOn(api, 'deleteItem').mockResolvedValue(true)
  })

  it('loads with legacy view flags and restores outputs after the workflow finishes loading', async () => {
    const outputs = { '1': { images: [{ filename: 'image.png' }] } }
    vi.mocked(api.getHistory).mockResolvedValue([job])
    vi.mocked(api.getJobDetail).mockResolvedValue({
      ...job,
      workflow: { extra_data: { extra_pnginfo: { workflow } } },
      outputs,
    })
    let finishLoading!: () => void
    vi.mocked(app.loadGraphData).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishLoading = () => resolve(undefined)
        }),
    )
    const { list, host } = createList('history')
    await list.show()

    await userEvent.click(
      within(list.element).getByRole('button', { name: 'Load' }),
    )
    await vi.waitFor(() =>
      expect(app.loadGraphData).toHaveBeenCalledWith(
        workflow,
        true,
        false,
        null,
        {
          initiator: 'user',
        },
      ),
    )
    expect(host.restoreOutputs).not.toHaveBeenCalled()
    finishLoading()

    await vi.waitFor(() =>
      expect(host.restoreOutputs).toHaveBeenCalledExactlyOnceWith(outputs),
    )
    expect(api.getJobDetail).toHaveBeenCalledExactlyOnceWith('job-1')
  })

  it('does not restore outputs when loading the workflow is refused', async () => {
    vi.mocked(api.getHistory).mockResolvedValue([job])
    vi.mocked(api.getJobDetail).mockResolvedValue({
      ...job,
      workflow: { extra_data: { extra_pnginfo: { workflow } } },
      outputs: { '1': { images: [{ filename: 'image.png' }] } },
    })
    vi.mocked(app.loadGraphData).mockResolvedValueOnce(false)
    const { list, host } = createList('history')
    await list.show()

    await userEvent.click(
      within(list.element).getByRole('button', { name: 'Load' }),
    )

    await vi.waitFor(() => expect(app.loadGraphData).toHaveBeenCalledOnce())
    expect(host.restoreOutputs).not.toHaveBeenCalled()
  })

  it.for([
    { section: 'Running', status: 'in_progress', entries: 'queue_running' },
    { section: 'Pending', status: 'pending', entries: 'queue_pending' },
  ] as const)(
    'loads the workflow of a $section job, which its job detail leaves out',
    async ({ section, status, entries }) => {
      const activeJob = { ...job, status }
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        [section]: [activeJob],
      })
      vi.mocked(api.getJobDetail).mockResolvedValue(activeJob)
      vi.mocked(api.fetchApi).mockResolvedValue(
        Response.json({
          queue_running: [],
          queue_pending: [],
          [entries]: [
            queueEntry('another-job', {}),
            queueEntry('job-1', { extra_pnginfo: { workflow } }),
          ],
        }),
      )
      const { list } = createList()
      await list.show()

      await userEvent.click(
        within(list.element).getByRole('button', { name: 'Load' }),
      )

      await vi.waitFor(() =>
        expect(app.loadGraphData).toHaveBeenCalledExactlyOnceWith(
          workflow,
          true,
          false,
          null,
          { initiator: 'user' },
        ),
      )
      expect(useToast().toasts).toEqual([])
    },
  )

  it.for([
    {
      problem: 'a finished job stores no workflow',
      type: 'history',
      status: 'completed',
      queue: () => Response.json({}),
    },
    {
      problem: 'a running job was submitted without a workflow',
      type: 'queue',
      status: 'in_progress',
      queue: () => Response.json({ queue_running: [queueEntry('job-1', {})] }),
    },
    {
      problem: 'the queue answers with an error status',
      type: 'queue',
      status: 'in_progress',
      queue: () =>
        Response.json(
          {
            queue_running: [
              queueEntry('job-1', { extra_pnginfo: { workflow } }),
            ],
          },
          { status: 500 },
        ),
    },
    {
      problem: 'the queue request fails',
      type: 'queue',
      status: 'in_progress',
      queue: () => Promise.reject(new TypeError('Failed to fetch')),
    },
  ] as const)(
    'keeps the canvas and warns when $problem',
    async ({ type, status, queue }) => {
      const listedJob = { ...job, status }
      vi.mocked(api.getHistory).mockResolvedValue([listedJob])
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [listedJob],
        Pending: [],
      })
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...listedJob,
        outputs: { '1': { images: [{ filename: 'image.png' }] } },
      })
      vi.mocked(api.fetchApi).mockImplementation(async () => queue())
      const { list, host } = createList(type)
      await list.show()

      await userEvent.click(
        within(list.element).getByRole('button', { name: 'Load' }),
      )

      await vi.waitFor(() =>
        expect({
          canvasLoads: vi.mocked(app.loadGraphData).mock.calls,
          toasts: useToast().toasts,
        }).toEqual({
          canvasLoads: [],
          toasts: [
            expect.objectContaining({
              kind: 'warning',
              description:
                "Couldn't open this job as a workflow. Try again in a moment.",
            }),
          ],
        }),
      )
      expect(host.restoreOutputs).not.toHaveBeenCalled()
    },
  )

  it.for([
    {
      type: 'queue',
      section: 'Running',
      button: 'Cancel',
      interrupts: 1,
      deletes: [],
    },
    {
      type: 'queue',
      section: 'Pending',
      button: 'Delete',
      interrupts: 0,
      deletes: [['queue', 'job-1']],
    },
    {
      type: 'history',
      section: 'history',
      button: 'Delete',
      interrupts: 0,
      deletes: [['history', 'job-1']],
    },
  ])(
    '$button removes a $section job with the legacy $type action',
    async ({ type, section, button, interrupts, deletes }) => {
      vi.mocked(api.getHistory).mockResolvedValue([job])
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        [section]: [job],
      })
      const { list } = createList(type)
      await list.show()

      await userEvent.click(
        within(list.element).getByRole('button', { name: button }),
      )

      expect(api.interrupt).toHaveBeenCalledTimes(interrupts)
      expect(vi.mocked(api.deleteItem).mock.calls).toEqual(deletes)
    },
  )
})
