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
            'Searched the model library for "juggernaut" and found no matching model.',
        },
      ],
    })
  })

  it('names the folder it searched', () => {
    const [problem] = modelSearchAgentContext('juggernaut', {
      folder: 'checkpoints',
    }).problems

    expect(problem.details).toBe('Folder: checkpoints')
  })

  it('leaves out the generic models fallback, which names no folder', () => {
    const [problem] = modelSearchAgentContext('juggernaut', {
      folder: 'models',
    }).problems

    expect(problem.details).toBeUndefined()
  })

  it('carries the node widget the person was picking for, so the agent can set it', () => {
    const [problem] = modelSearchAgentContext('juggernaut', {
      folder: 'checkpoints',
      pick: {
        nodeId: '12',
        nodeType: 'CheckpointLoaderSimple',
        nodeTitle: 'Load Checkpoint',
        widgetName: 'ckpt_name',
      },
    }).problems

    expect(problem).toEqual({
      category: 'search_no_results',
      message:
        'Searched for a model for the "ckpt_name" input of this node and found no match for "juggernaut". Find one, download it if needed, and set it on that input.',
      nodeId: '12',
      nodeType: 'CheckpointLoaderSimple',
      nodeTitle: 'Load Checkpoint',
      details: 'Folder: checkpoints\nWidget: ckpt_name',
    })
  })
})
