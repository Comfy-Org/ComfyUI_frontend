import { describe, expect, it } from 'vitest'

import { nodeSearchAgentContext } from './nodeSearchAgentContext'

describe('nodeSearchAgentContext', () => {
  it('describes an empty node search as a node_search entry point', () => {
    expect(nodeSearchAgentContext('  ipadapter ', 'node library')).toEqual({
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
})
