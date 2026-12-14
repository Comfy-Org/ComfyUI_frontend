import { describe, expect, it } from 'vitest'

import { createTermMatcher, createTermSearch } from './termSearch'

const nodes = ['Load VAE', 'Load CLIP Vision', 'CLIP Loader', 'VAE Decode']

describe('createTermSearch', () => {
  it.for([
    { query: 'clip load', expected: ['Load CLIP Vision', 'CLIP Loader'] },
    { query: 'VAE  dec', expected: ['VAE Decode'] },
    { query: 'clip vae', expected: [] },
    { query: '  ', expected: nodes }
  ])('matches "$query" against every term', ({ query, expected }) => {
    const search = createTermSearch(nodes, (node) => [node])

    expect(search(query)).toEqual(expected)
  })

  it('lists exact matches before typo-tolerant ones', () => {
    const search = createTermSearch(
      ['Decade Counter', 'VAE Decode'],
      (node) => [node]
    )

    expect(search('decode')).toEqual(['VAE Decode', 'Decade Counter'])
  })
})

describe('createTermMatcher', () => {
  it.for([
    { query: 'Qwen35', fields: ['qwen_3.5_vl.safetensors'], matches: true },
    { query: 'qwen3.5', fields: ['qwen_3.5_vl.safetensors'], matches: true },
    { query: 'qwen3 VL', fields: ['qwen_3.5_vl.safetensors'], matches: true },
    { query: 'flux1dev', fields: ['flux1-dev-fp8.safetensors'], matches: true },
    {
      query: 'stablediffusion15',
      fields: ['sd_v15.safetensors', 'Stable Diffusion 1.5'],
      matches: true
    },
    { query: 'qwen25', fields: ['qwen_3.5_vl.safetensors'], matches: false },
    { query: 'fp8dev', fields: ['flux1-dev-fp8.safetensors'], matches: false },
    {
      query: 'safetensorsstable',
      fields: ['sd_v15.safetensors', 'Stable Diffusion 1.5'],
      matches: false
    },
    { query: '_', fields: ['qwen_3.5.safetensors'], matches: true },
    { query: '_', fields: ['flux1-dev.safetensors'], matches: false },
    { query: 'resume', fields: ['Résumé Builder'], matches: true },
    { query: 'contrlnet', fields: ['ControlNet Loader'], matches: true },
    { query: 'laoder', fields: ['CLIP Loader'], matches: true },
    { query: 'controlnte apply', fields: ['Apply ControlNet'], matches: true },
    { query: 'lod', fields: ['Load VAE'], matches: false },
    { query: 'upscale', fields: ['Scale Image'], matches: false },
    { query: 'image', fields: ['Mage Tool'], matches: false },
    { query: 'chekpo', fields: ['Checkpoint Loader'], matches: true },
    { query: 'sampel', fields: ['Sampler Custom'], matches: true },
    { query: 'model', fields: ['Link Render Mode'], matches: false },
    { query: 'model', fields: ['Modern Node Design'], matches: false },
    { query: 'sampler', fields: ['Sample Images'], matches: false },
    { query: 'image', fields: ['Imagine'], matches: false },
    { query: 'latent', fields: ['Latency'], matches: false },
    { query: 'wan22', fields: ['wan21_t2v.safetensors'], matches: false }
  ])(
    '"$query" against $fields matches: $matches',
    ({ query, fields, matches }) => {
      const matcher = createTermMatcher(query)

      expect(matcher?.(fields)).toBe(matches)
    }
  )

  it('returns no matcher for a blank query', () => {
    expect(createTermMatcher('   ')).toBeUndefined()
  })
})
