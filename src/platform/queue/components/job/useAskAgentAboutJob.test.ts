import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type {
  ComfyWorkflow,
  LoadedComfyWorkflow,
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { AskAgentOptions } from '@/platform/workflowErrors/askAgentPort'
import { useDialogService } from '@/services/dialogService'

import { useAskAgentAboutJob } from './useAskAgentAboutJob'

const port = vi.hoisted(() => ({
  canAskAgent: { value: true },
  askAgentAboutIssues:
    vi.fn<
      (context: AgentErrorContext, options?: AskAgentOptions) => Promise<void>
    >(),
}))
vi.mock(import('@/platform/workflowErrors/askAgentPort'), () => ({
  useAskAgentPort: () => port as never,
}))
vi.mock(import('@/platform/workflow/management/services/workflowService'))
vi.mock(import('@/services/dialogService'))
const getJobWorkflowMock = vi.hoisted(() => vi.fn())
vi.mock<unknown>(import('@/platform/queue/services/jobOutputCache'), () => ({
  getJobWorkflow: getJobWorkflowMock,
}))

function tab(path: string, id: string): LoadedComfyWorkflow {
  return fromPartial<LoadedComfyWorkflow>({
    path,
    filename: path.split('/').pop()!.replace('.json', ''),
    activeState: { id },
  })
}

const task = fromPartial<TaskItemImpl>({
  jobId: 'job-1',
  workflowId: 'wf-job',
  errorMessage: 'boom',
})

const consent = { granted: true }
const attached: AgentErrorContext[] = []

describe('useAskAgentAboutJob', () => {
  beforeEach(() => {
    port.canAskAgent.value = true
    consent.granted = true
    attached.length = 0
    port.askAgentAboutIssues.mockImplementation(
      async (context: AgentErrorContext, options?: AskAgentOptions) => {
        if (!consent.granted) return
        if (options?.beforeAttach && !(await options.beforeAttach())) return
        if (!port.canAskAgent.value) return
        attached.push({
          ...context,
          workflowName:
            context.workflowName ?? useWorkflowStore().activeWorkflow?.filename,
        })
      },
    )
  })

  it("switches to the job's open workflow tab before asking", async () => {
    const store = useWorkflowStore()
    const jobTab = tab('workflows/portrait.json', 'wf-job')
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open'), jobTab],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    vi.mocked(useWorkflowService().openWorkflow).mockImplementation(
      async (workflow) => {
        store.activeWorkflow = workflow as LoadedComfyWorkflow
        return true
      },
    )

    await useAskAgentAboutJob().ask(task, 'Failed job')

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      jobTab,
      expect.anything(),
    )
    expect(attached).toMatchObject([{ workflowName: 'portrait' }])
  })

  it("opens the job's workflow in a new tab when no tab holds it", async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open')],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    const temp = tab('workflows/Job job-1.json', 'wf-job')
    vi.mocked(store.createTemporary).mockReturnValue(temp)
    getJobWorkflowMock.mockResolvedValue({ nodes: [] })
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValue(true)

    await useAskAgentAboutJob().ask(task, 'Failed job')

    expect(store.createTemporary).toHaveBeenCalledWith('Job job-1.json', {
      nodes: [],
    })
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      temp,
      expect.objectContaining({ initiator: 'user', opening: 'brought_in' }),
    )
    expect(attached).toHaveLength(1)
  })

  it("asks without switching when the job's workflow is already active", async () => {
    const store = useWorkflowStore()
    const jobTab = tab('workflows/portrait.json', 'wf-job')
    Object.assign(store, { openWorkflows: [jobTab], activeWorkflow: jobTab })

    await useAskAgentAboutJob().ask(task, 'Failed job')

    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
    expect(attached).toHaveLength(1)
  })

  it("explains and asks nothing when the job's workflow cannot be found", async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open')],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    getJobWorkflowMock.mockResolvedValue(undefined)

    await useAskAgentAboutJob().ask(task, 'Failed job')

    expect(useDialogService().showErrorDialog).toHaveBeenCalledWith(
      new Error(
        "Couldn't open the workflow this job ran, so the agent can't look at it.",
      ),
      expect.objectContaining({ title: 'Failed to Open Workflow' }),
    )
    expect(attached).toHaveLength(0)
  })

  it("explains and asks nothing when switching to the job's tab fails", async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [
        tab('workflows/open.json', 'wf-open'),
        tab('workflows/portrait.json', 'wf-job'),
      ],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValue(false)

    await useAskAgentAboutJob().ask(task, 'Failed job')

    expect(useDialogService().showErrorDialog).toHaveBeenCalledOnce()
    expect(attached).toHaveLength(0)
  })

  it('opens the job workflow instead of matching an unloaded tab when the job has no workflow id', async () => {
    const store = useWorkflowStore()
    const unloaded = fromPartial<ComfyWorkflow>({
      path: 'workflows/unloaded.json',
      filename: 'unloaded',
      activeState: null,
    })
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open'), unloaded],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    const temp = tab('workflows/Job job-2.json', 'wf-temp')
    vi.mocked(store.createTemporary).mockReturnValue(temp)
    getJobWorkflowMock.mockResolvedValue({ nodes: [] })
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValue(true)

    await useAskAgentAboutJob().ask(
      fromPartial<TaskItemImpl>({ jobId: 'job-2', errorMessage: 'boom' }),
      'Failed job',
    )

    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalledWith(unloaded)
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      temp,
      expect.objectContaining({ initiator: 'user', opening: 'brought_in' }),
    )
  })

  it("explains instead of asking in the current tab when a job without a workflow id can't be opened", async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open')],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    getJobWorkflowMock.mockResolvedValue(undefined)

    await useAskAgentAboutJob().ask(
      fromPartial<TaskItemImpl>({ jobId: 'job-3', errorMessage: 'boom' }),
      'Failed job',
    )

    expect(useDialogService().showErrorDialog).toHaveBeenCalledOnce()
    expect(attached).toHaveLength(0)
  })

  it("shows only the load's own error when the job's workflow fails to load", async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open')],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    vi.mocked(store.createTemporary).mockReturnValue(
      tab('workflows/Job job-4.json', 'wf-temp'),
    )
    getJobWorkflowMock.mockResolvedValue({ nodes: [] })
    vi.mocked(useWorkflowService().openWorkflow).mockImplementation(
      async (_workflow, options) => {
        if (options?.failure) options.failure.reason = 'load_failed'
        return false
      },
    )

    await useAskAgentAboutJob().ask(
      fromPartial<TaskItemImpl>({ jobId: 'job-4', errorMessage: 'boom' }),
      'Failed job',
    )

    expect(useDialogService().showErrorDialog).not.toHaveBeenCalled()
    expect(attached).toHaveLength(0)
  })

  it("shows only the load's own error when switching to the job's tab fails to load", async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [
        tab('workflows/open.json', 'wf-open'),
        tab('workflows/portrait.json', 'wf-job'),
      ],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    vi.mocked(useWorkflowService().openWorkflow).mockImplementation(
      async (_workflow, options) => {
        if (options?.failure) options.failure.reason = 'load_failed'
        return false
      },
    )

    await useAskAgentAboutJob().ask(task, 'Failed job')

    expect(useDialogService().showErrorDialog).not.toHaveBeenCalled()
    expect(attached).toHaveLength(0)
  })

  it('leaves the person on their tab when the agent turns off while the job workflow loads', async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open')],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    getJobWorkflowMock.mockImplementation(async () => {
      port.canAskAgent.value = false
      return { nodes: [] }
    })

    await useAskAgentAboutJob().ask(
      fromPartial<TaskItemImpl>({ jobId: 'job-5', errorMessage: 'boom' }),
      'Failed job',
    )

    expect(store.createTemporary).not.toHaveBeenCalled()
    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
    expect(useDialogService().showErrorDialog).not.toHaveBeenCalled()
    expect(attached).toHaveLength(0)
  })

  it('shows no error when the agent turns off while looking up a job with no workflow', async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open')],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    getJobWorkflowMock.mockImplementation(async () => {
      port.canAskAgent.value = false
      return undefined
    })

    await useAskAgentAboutJob().ask(
      fromPartial<TaskItemImpl>({ jobId: 'job-6', errorMessage: 'boom' }),
      'Failed job',
    )

    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
    expect(useDialogService().showErrorDialog).not.toHaveBeenCalled()
    expect(attached).toHaveLength(0)
  })

  it('finishes opening the job tab and attaches nothing when the agent turns off after the workflow is created', async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [tab('workflows/open.json', 'wf-open')],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    const temp = tab('workflows/Job job-7.json', 'wf-temp')
    vi.mocked(store.createTemporary).mockImplementation(() => {
      port.canAskAgent.value = false
      return temp
    })
    getJobWorkflowMock.mockResolvedValue({ nodes: [] })
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValue(true)

    await useAskAgentAboutJob().ask(
      fromPartial<TaskItemImpl>({ jobId: 'job-7', errorMessage: 'boom' }),
      'Failed job',
    )

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      temp,
      expect.not.objectContaining({ isCurrent: expect.anything() }),
    )
    expect(useDialogService().showErrorDialog).not.toHaveBeenCalled()
    expect(attached).toHaveLength(0)
  })

  it('leaves the person on their tab when they back out of consent', async () => {
    const store = useWorkflowStore()
    Object.assign(store, {
      openWorkflows: [
        tab('workflows/open.json', 'wf-open'),
        tab('workflows/portrait.json', 'wf-job'),
      ],
      activeWorkflow: tab('workflows/open.json', 'wf-open'),
    })
    consent.granted = false

    await useAskAgentAboutJob().ask(task, 'Failed job')

    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
    expect(attached).toHaveLength(0)
  })
})
