import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { describe, expect, it } from 'vitest'

import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'

import { jobFailureAgentContext } from './jobFailureAgentContext'

function failedTask(
  execution_error?: JobListItem['execution_error'],
  workflow_id?: string,
) {
  return new TaskItemImpl({
    id: 'job-7',
    status: 'failed',
    create_time: 0,
    priority: 0,
    execution_error,
    workflow_id,
  })
}

describe('jobFailureAgentContext', () => {
  it('describes the failed job as a job_failure entry point', () => {
    const context = jobFailureAgentContext(
      failedTask({
        node_id: '12',
        node_type: 'KSampler',
        exception_message: 'GPU out of memory',
        exception_type: 'RuntimeError',
        traceback: ['line 1\n', 'line 2\n'],
        current_inputs: {},
        current_outputs: {},
      }),
      'Failed job',
    )

    expect(context).toEqual({
      entryPoint: 'job_failure',
      label: 'Failed job',
      count: 1,
      problems: [
        {
          category: 'execution_failure',
          jobId: 'job-7',
          message: 'RuntimeError: GPU out of memory',
          nodeId: '12',
          nodeType: 'KSampler',
          details: 'line 1\nline 2\n',
        },
      ],
    })
  })

  it('still names the job when the failure has no error details', () => {
    const context = jobFailureAgentContext(failedTask(), 'Failed job')

    expect(context.problems).toEqual([
      {
        category: 'execution_failure',
        jobId: 'job-7',
        message: 'The job failed without an error message.',
      },
    ])
  })
})
