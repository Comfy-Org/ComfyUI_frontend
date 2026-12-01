import { describe, expect, it } from 'vitest'

import { templateDownloadAgentContext } from './templateDownloadAgent'

describe('templateDownloadAgentContext', () => {
  it('names the one failed model on the chip', () => {
    expect(
      templateDownloadAgentContext('MiniMax H3', 'Model downloads', [
        { name: 'vae.safetensors', reason: 'error' }
      ])
    ).toEqual({
      entryPoint: 'download_failure',
      label: 'vae.safetensors',
      count: 1,
      problems: [
        {
          category: 'download_failure',
          message:
            'Downloading vae.safetensors for the template "MiniMax H3" failed.'
        }
      ]
    })
  })

  it('groups several failures under one chip', () => {
    const context = templateDownloadAgentContext(
      'MiniMax H3',
      'Model downloads',
      [
        { name: 'a.safetensors', reason: 'error' },
        { name: 'b.safetensors', reason: 'cancelled' }
      ]
    )

    expect(context.label).toBe('Model downloads')
    expect(context.count).toBe(2)
    expect(context.problems.map((problem) => problem.message)).toEqual([
      'Downloading a.safetensors for the template "MiniMax H3" failed.',
      'Downloading b.safetensors for the template "MiniMax H3" was cancelled.'
    ])
  })

  it('gives the agent the model URL and target folder when known', () => {
    const [problem] = templateDownloadAgentContext(
      'MiniMax H3',
      'Model downloads',
      [
        {
          name: 'vae.safetensors',
          reason: 'error',
          url: 'https://huggingface.co/org/repo/resolve/main/vae.safetensors',
          directory: 'vae'
        }
      ]
    ).problems

    expect(problem.details).toBe(
      'URL: https://huggingface.co/org/repo/resolve/main/vae.safetensors\nFolder: vae'
    )
  })
})
