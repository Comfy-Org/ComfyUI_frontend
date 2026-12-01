import { describe, expect, it } from 'vitest'

import { modelSearchAgentContext } from './modelSearchAgentContext'

describe('modelSearchAgentContext', () => {
  it('describes an empty model search as a model_search entry point', () => {
    expect(modelSearchAgentContext(' juggernaut ')).toEqual({
      entryPoint: 'model_search',
      label: 'juggernaut',
      count: 1,
      problems: [
        {
          category: 'search_no_results',
          message:
            'Searched the model library for "juggernaut" and found no matching model.'
        }
      ]
    })
  })
})
