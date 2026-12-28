import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import { AGENT_ENTRY_POINTS } from '@/platform/workflowErrors/agentEntryPoint'

import {
  entryPointAskDistribution,
  entryPointAskKey,
  entryPointRowKeys,
} from './agentEntryPoints'

describe('entryPointAskKey', () => {
  it.for(AGENT_ENTRY_POINTS)('has an English ask for %s', (entryPoint) => {
    expect(i18n.global.te(entryPointAskKey(entryPoint, 'local'), 'en')).toBe(
      true,
    )
    expect(i18n.global.te(entryPointAskKey(entryPoint, 'cloud'), 'en')).toBe(
      true,
    )
  })

  it('uses the Cloud ask where Cloud cannot install', () => {
    expect(entryPointAskKey('node_search', 'cloud')).toBe(
      'agent.entryPoints.node_search.askCloud',
    )
    expect(entryPointAskKey('model_search', 'cloud')).toBe(
      'agent.entryPoints.model_search.askCloud',
    )
    expect(entryPointAskKey('workflow_issues', 'cloud')).toBe(
      'agent.entryPoints.workflow_issues.ask',
    )
    expect(entryPointAskKey('job_failure', 'cloud')).toBe(
      'agent.entryPoints.job_failure.ask',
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

  it('uses the Cloud ask when the context asks for an alternative', () => {
    expect(
      entryPointAskDistribution(
        { prefersAlternative: true },
        { isCloud: false },
      ),
    ).toBe('cloud')
    expect(entryPointAskDistribution({}, { isCloud: false })).toBe('local')
    expect(entryPointAskDistribution({}, { isCloud: true })).toBe('cloud')
  })
})

describe('entryPointRowKeys', () => {
  it('words the node search row for installing or for an alternative', () => {
    expect(entryPointRowKeys('node_search', 'local')).toEqual({
      label: 'nodeSearch.askAgent.findAndInstall',
      description: 'nodeSearch.askAgent.findAndInstallDescription',
    })
    expect(entryPointRowKeys('node_search', 'cloud')).toEqual({
      label: 'nodeSearch.askAgent.findAlternative',
      description: 'nodeSearch.askAgent.findAlternativeDescription',
    })
  })

  it('words the model search row and link for downloading or a similar model', () => {
    expect(entryPointRowKeys('model_search', 'local')).toEqual({
      label: 'modelSearch.askAgent.findAndDownload',
      link: 'assetBrowser.askAgent.findAndDownload',
    })
    expect(entryPointRowKeys('model_search', 'cloud')).toEqual({
      label: 'modelSearch.askAgent.findSimilar',
      link: 'assetBrowser.askAgent.findSimilar',
    })
  })

  it.for(['node_search', 'model_search'] as const)(
    'has English row copy for %s',
    (entryPoint) => {
      for (const distribution of ['local', 'cloud'] as const)
        for (const key of Object.values(
          entryPointRowKeys(entryPoint, distribution),
        ))
          expect(i18n.global.te(key, 'en')).toBe(true)
    },
  )
})
