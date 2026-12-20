import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from 'reka-ui'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import { fromPartial } from '@total-typescript/shoehorn'

import { i18n } from '@/i18n'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { useQueueStore } from '@/platform/queue/stores/queueStore'

import JobDetailsPopover from './JobDetailsPopover.vue'

function renderFailedJob(canAskAgent = true) {
  Object.assign(useWorkflowStore(), {
    activeWorkflow: fromPartial<LoadedComfyWorkflow>({
      path: 'workflows/portrait.json',
      filename: 'portrait',
      activeState: { id: 'wf-9' },
    }),
  })
  useQueueStore().historyTasks = [
    new TaskItemImpl({
      id: 'job-3',
      status: 'failed',
      priority: 1,
      create_time: 0,
      workflow_id: 'wf-9',
      execution_error: {
        node_id: '4',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        traceback: [],
        current_inputs: {},
        current_outputs: {},
      },
    }),
  ]
  const port = {
    canAskAgent: ref(canAskAgent),
    askAgentAboutIssues: vi.fn(async () => {}),
  }
  render(
    defineComponent({
      setup: () => () =>
        h(TooltipProvider, null, () =>
          h(JobDetailsPopover, { jobId: 'job-3' }),
        ),
    }),
    { global: { plugins: [i18n], provide: { [AskAgentPortKey]: port } } },
  )
  return port
}

describe('JobDetailsPopover on a failed job', () => {
  it('asks the agent about the failure', async () => {
    const port = renderFailedJob()

    await userEvent.click(screen.getByRole('button', { name: 'Ask agent' }))

    expect(port.askAgentAboutIssues).toHaveBeenCalledWith(
      expect.objectContaining({
        entryPoint: 'job_failure',
        label: 'Failed job',
        problems: [
          expect.objectContaining({
            jobId: 'job-3',
            message: 'RuntimeError: boom',
          }),
        ],
      }),
      expect.objectContaining({ beforeAttach: expect.any(Function) }),
    )
  })

  it('keeps Copy and Report as labelled icon buttons', () => {
    renderFailedJob()

    expect(
      screen.getByRole('button', { name: 'Copy error message' }),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Report error' })).toBeVisible()
  })

  it('hides Ask agent when the agent is off', () => {
    renderFailedJob(false)

    expect(screen.queryByRole('button', { name: 'Ask agent' })).toBeNull()
  })
})
