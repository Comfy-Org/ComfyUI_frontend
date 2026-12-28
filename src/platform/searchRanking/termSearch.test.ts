import { describe, expect, it } from 'vitest'

import {
  createTermMatchSearch,
  createTermMatcher,
  createTermSearch,
} from './termSearch'

const nodes = ['Load VAE', 'Load CLIP Vision', 'CLIP Loader', 'VAE Decode']

describe('createTermSearch', () => {
  it.for([
    { query: 'clip load', expected: ['Load CLIP Vision', 'CLIP Loader'] },
    { query: 'VAE  dec', expected: ['VAE Decode'] },
    { query: 'clip vae', expected: [] },
    { query: '  ', expected: nodes },
  ])('matches "$query" against every term', ({ query, expected }) => {
    const search = createTermSearch(nodes, (node) => [node])

    expect(search(query)).toEqual(expected)
  })

  it('lists exact matches before typo-tolerant ones', () => {
    const search = createTermSearch(
      ['Decade Counter', 'VAE Decode'],
      (node) => [node],
    )

    expect(search('decode')).toEqual(['VAE Decode', 'Decade Counter'])
  })
})

describe('createTermMatchSearch with approximate matching', () => {
  const search = (query: string, items: string[], approximate = true) =>
    createTermMatchSearch(items, (item) => [item], { approximate })(query)

  it.for([
    { query: 'ksampler', item: 'SamplerLMS', matches: true },
    { query: 'lora', item: 'LoadImage', matches: true },
    { query: 'lo-ra', item: 'LoadImage', matches: true },
    { query: 'wan22', item: 'Wan21Model', matches: true },
    { query: 'lora', item: 'ImageOutputBatchLoad', matches: false },
    { query: 'lora', item: 'ImageInvert', matches: false },
  ])(
    'matches "$query" against $item within 30% edits near the start: $matches',
    ({ query, item, matches }) => {
      expect(search(query, [item]).map(({ match }) => match)).toEqual(
        matches ? ['approximate'] : [],
      )
    },
  )

  it('lists approximate matches after exact and typo matches', () => {
    expect(
      search('decode', ['Redecider', 'Decade Counter', 'VAE Decode']).map(
        ({ item, match }) => ({ item, match }),
      ),
    ).toEqual([
      { item: 'VAE Decode', match: 'literal' },
      { item: 'Decade Counter', match: 'typo' },
      { item: 'Redecider', match: 'approximate' },
    ])
  })

  it('lists approximate matches that abbreviate a word first', () => {
    expect(
      search('ckpt', ['Audio Capture', 'Checkpoint Save']).map(
        ({ item }) => item,
      ),
    ).toEqual(['Checkpoint Save', 'Audio Capture'])
  })

  it('matches nothing approximately unless asked', () => {
    expect(search('ksampler', ['SamplerLMS'], false)).toEqual([])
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
      matches: true,
    },
    { query: 'qwen25', fields: ['qwen_3.5_vl.safetensors'], matches: false },
    { query: 'fp8dev', fields: ['flux1-dev-fp8.safetensors'], matches: false },
    {
      query: 'safetensorsstable',
      fields: ['sd_v15.safetensors', 'Stable Diffusion 1.5'],
      matches: false,
    },
    { query: '_', fields: ['qwen_3.5.safetensors'], matches: true },
    { query: '_', fields: ['flux1-dev.safetensors'], matches: false },
    { query: 'resume', fields: ['Résumé Builder'], matches: true },
    { query: 'contrlnet', fields: ['ControlNet Loader'], matches: true },
    { query: 'laoder', fields: ['CLIP Loader'], matches: true },
    { query: 'laoder', fields: ['CLIPLoader'], matches: true },
    { query: 'decdoe', fields: ['VAEDecodeTiled'], matches: true },
    { query: 'cliploadr', fields: ['CLIPLoader'], matches: true },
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
    { query: 'wan22', fields: ['wan21_t2v.safetensors'], matches: false },
  ])(
    '"$query" against $fields matches: $matches',
    ({ query, fields, matches }) => {
      const matcher = createTermMatcher(query)

      expect(matcher?.(fields)).toBe(matches)
    },
  )

  it('returns no matcher for a blank query', () => {
    expect(createTermMatcher('   ')).toBeUndefined()
  })
})
