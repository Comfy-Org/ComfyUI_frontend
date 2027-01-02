import { beforeEach, describe, expect, it } from 'vitest'

import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type {
  AgentErrorContext,
  AgentErrorProblem,
} from '@/platform/workflowErrors/agentErrorContext'

import {
  takePendingSignInAccept,
  writePendingSignInAccept,
} from './pendingSignInAccept'

const STORAGE_KEY = 'Comfy.AgentPanel.PendingSignInAccept'

const ENVELOPE: Omit<AgentErrorContext, 'problems'> = {
  scope: 'single',
  count: 1,
  label: 'Out of memory',
  severity: 'error',
}

function contextWithProblem(problem: AgentErrorProblem): AgentErrorContext {
  return { ...ENVELOPE, problems: [problem] }
}

function storeProblem(problem: Record<string, unknown>): void {
  window.sessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      draft: 'help',
      errorContext: { ...ENVELOPE, problems: [problem] },
      savedAt: Date.now(),
    }),
  )
}

beforeEach(() => {
  window.sessionStorage.clear()
})

describe('pendingSignInAccept error context', () => {
  it('round-trips a problem carrying catalogId and jobId', () => {
    const errorContext = contextWithProblem({
      category: 'execution_failure',
      catalogId: 'server_out_of_memory',
      jobId: 'prompt-123',
      message: 'CUDA out of memory',
    })

    writePendingSignInAccept({ draft: 'help', errorContext })

    expect(takePendingSignInAccept()).toEqual({ draft: 'help', errorContext })
  })

  it('round-trips a context that says no workflow was open', () => {
    const errorContext = {
      ...buildEntryPointContext('node_search', {
        label: 'upscaler',
        problems: [{ message: 'No node found' }],
      }),
      workflowPath: null,
    }
    writePendingSignInAccept({ draft: '', errorContext })

    expect(takePendingSignInAccept()).toEqual({ draft: '', errorContext })
  })

  it('round-trips an entry point context without scope or severity', () => {
    const errorContext = buildEntryPointContext('node_search', {
      label: 'ipadapter',
      problems: [{ message: 'Query: ipadapter' }],
    })

    writePendingSignInAccept({ draft: '', errorContext })

    expect(takePendingSignInAccept()).toEqual({ draft: '', errorContext })
  })

  it.for([
    ['catalogId', 42],
    ['jobId', { id: 'prompt-123' }],
  ])('drops the error context when %s is not a string', ([field, value]) => {
    storeProblem({
      category: 'execution_failure',
      message: 'CUDA out of memory',
      [field as string]: value,
    })

    expect(takePendingSignInAccept()).toEqual({ draft: 'help' })
  })
})
