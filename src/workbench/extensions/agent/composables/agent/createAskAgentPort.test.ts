import { getActivePinia } from 'pinia'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { AskAgentOptions } from '@/platform/workflowErrors/askAgentPort'

import { createAskAgentPort } from './createAskAgentPort'
import { useAskAgentAboutIssues } from './useAskAgentAboutIssues'

vi.mock(import('firebase/auth'))

vi.mock(import('./useAskAgentAboutIssues'), { spy: true })

function instantiatedStores() {
  return Object.keys(getActivePinia()!.state.value)
}

describe('createAskAgentPort', () => {
  it('does not create the composer store, whose draft key is the workspace at creation time', () => {
    const port = createAskAgentPort()

    expect(instantiatedStores()).not.toContain('agentComposer')

    expect(port.canAskAgent.value).toBe(false)
    expect(instantiatedStores()).not.toContain('agentComposer')
  })

  it('passes the report producer through the app-level port', async () => {
    const context: AgentErrorContext = {
      scope: 'all',
      count: 1,
      label: 'Execution failed',
      severity: 'error',
      problems: [{ category: 'execution_failure', message: 'Run failed' }]
    }
    const options: AskAgentOptions = {
      report: async () => ({ status: 'ready', text: '# Diagnostic report' })
    }
    const askAgentAboutIssues = vi.fn(async () => {})
    vi.mocked(useAskAgentAboutIssues).mockReturnValue({
      canAskAgent: computed(() => true),
      askAgentAboutIssues
    })

    await createAskAgentPort().askAgentAboutIssues(context, options)

    expect(askAgentAboutIssues).toHaveBeenCalledWith(context, options)
  })
})
