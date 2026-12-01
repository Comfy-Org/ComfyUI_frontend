import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import { AGENT_ENTRY_POINTS } from '@/platform/workflowErrors/agentEntryPoint'

import { entryPointAskKey } from './agentEntryPoints'

describe('entryPointAskKey', () => {
  it.for(AGENT_ENTRY_POINTS)('has an English ask for %s', (entryPoint) => {
    expect(i18n.global.te(entryPointAskKey(entryPoint, 'local'), 'en')).toBe(
      true
    )
    expect(i18n.global.te(entryPointAskKey(entryPoint, 'cloud'), 'en')).toBe(
      true
    )
  })

  it('uses the Cloud ask where Cloud cannot install', () => {
    expect(entryPointAskKey('node_search', 'cloud')).toBe(
      'agent.entryPoints.node_search.askCloud'
    )
    expect(entryPointAskKey('model_search', 'cloud')).toBe(
      'agent.entryPoints.model_search.askCloud'
    )
    expect(entryPointAskKey('job_failure', 'cloud')).toBe(
      'agent.entryPoints.job_failure.ask'
    )
  })

  it('asks about one failed download or several', () => {
    const key = entryPointAskKey('download_failure', 'local')

    expect(i18n.global.t(key, 1)).toBe('Why did this download fail?')
    expect(i18n.global.t(key, 2)).toBe('Why did these downloads fail?')
  })

  it('asks to fix one issue or several', () => {
    const key = entryPointAskKey('workflow_issues', 'local')

    expect(i18n.global.t(key, 1)).toBe('Fix this issue.')
    expect(i18n.global.t(key, 3)).toBe('Fix these issues.')
  })
})
