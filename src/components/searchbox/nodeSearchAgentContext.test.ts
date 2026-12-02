import { describe, expect, it } from 'vitest'

import {
  nodeSearchAgentContext,
  nodeSearchAskKeys
} from './nodeSearchAgentContext'

describe('nodeSearchAgentContext', () => {
  it('describes an empty node search as a node_search entry point', () => {
    expect(
      nodeSearchAgentContext('  ipadapter ', 'node library', {
        canInstallPacks: true
      })
    ).toEqual({
      entryPoint: 'node_search',
      label: 'ipadapter',
      count: 1,
      problems: [
        {
          category: 'search_no_results',
          message:
            'Searched the node library for "ipadapter" and found no matching node.'
        }
      ]
    })
  })

  it('asks for an alternative where packs cannot be installed', () => {
    expect(
      nodeSearchAgentContext('ipadapter', 'node search', {
        canInstallPacks: false
      })
    ).toMatchObject({ prefersAlternative: true })
    expect(nodeSearchAskKeys({ canInstallPacks: false }).label).toBe(
      'nodeSearch.askAgent.findAlternative'
    )
    expect(nodeSearchAskKeys({ canInstallPacks: true }).label).toBe(
      'nodeSearch.askAgent.findAndInstall'
    )
  })
})
