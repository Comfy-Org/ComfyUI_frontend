import { describe, expect, it } from 'vitest'

import { seedGroups } from './snippetSeedGroups'

const node = (type: string) => ({ type })

describe('snippet seed groups', () => {
  it('picks the sampler, the prompts, the output and a loader, then fills with any node', () => {
    const graph = [
      node('CheckpointLoaderSimple'),
      node('CLIPTextEncode'),
      node('CLIPTextEncode'),
      node('KSampler'),
      node('VAEDecode'),
      node('SaveImage')
    ]
    expect(
      seedGroups(graph, 4).map((group) => group.map((n) => n.type))
    ).toEqual([
      ['KSampler'],
      ['CLIPTextEncode', 'CLIPTextEncode'],
      ['VAEDecode', 'SaveImage'],
      ['CheckpointLoaderSimple']
    ])
    expect(seedGroups([node('A'), node('B')], 4)).toHaveLength(2)
  })
})
