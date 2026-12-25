import { describe, expect, it } from 'vitest'

import {
  templateDownloadAgentContext,
  withModelSources,
} from './templateDownloadAgent'

describe('templateDownloadAgentContext', () => {
  it('names the one failed model on the chip', () => {
    expect(
      templateDownloadAgentContext('MiniMax H3', 'Model downloads', [
        { id: 'model:vae', name: 'vae.safetensors', reason: 'error' },
      ]),
    ).toEqual({
      entryPoint: 'download_failure',
      label: 'vae.safetensors',
      count: 1,
      problems: [
        {
          category: 'download_failure',
          message:
            'Downloading vae.safetensors for the template "MiniMax H3" failed.',
        },
      ],
    })
  })

  it('groups several failures under one chip', () => {
    const context = templateDownloadAgentContext(
      'MiniMax H3',
      'Model downloads',
      [
        { id: 'model:a', name: 'a.safetensors', reason: 'error' },
        { id: 'model:b', name: 'b.safetensors', reason: 'cancelled' },
      ],
    )

    expect(context.label).toBe('Model downloads')
    expect(context.count).toBe(2)
    expect(context.problems.map((problem) => problem.message)).toEqual([
      'Downloading a.safetensors for the template "MiniMax H3" failed.',
      'Downloading b.safetensors for the template "MiniMax H3" was cancelled.',
    ])
  })

  it('gives the agent the model URL and target folder when known', () => {
    const [problem] = templateDownloadAgentContext(
      'MiniMax H3',
      'Model downloads',
      [
        {
          id: 'model:vae',
          name: 'vae.safetensors',
          reason: 'error',
          url: 'https://huggingface.co/org/repo/resolve/main/vae.safetensors',
          directory: 'vae',
        },
      ],
    ).problems

    expect(problem.details).toBe(
      'URL: https://huggingface.co/org/repo/resolve/main/vae.safetensors\nFolder: vae',
    )
  })
})

describe('withModelSources', () => {
  it('matches each failure to its own row when two models share a filename', () => {
    expect(
      withModelSources(
        [
          {
            id: 'model:loras/x.safetensors',
            name: 'x.safetensors',
            reason: 'error',
          },
        ],
        [
          { id: 'model:vae/x.safetensors', url: 'https://a', directory: 'vae' },
          {
            id: 'model:loras/x.safetensors',
            url: 'https://b',
            directory: 'loras',
          },
        ],
      ),
    ).toEqual([
      {
        id: 'model:loras/x.safetensors',
        name: 'x.safetensors',
        reason: 'error',
        url: 'https://b',
        directory: 'loras',
      },
    ])
  })

  it('keeps a failure without a matching row as it is', () => {
    const failure = { id: 'model:a', name: 'a', reason: 'error' } as const

    expect(withModelSources([failure], [])).toEqual([failure])
  })
})
