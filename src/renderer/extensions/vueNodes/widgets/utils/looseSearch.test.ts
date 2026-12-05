import { describe, expect, it } from 'vitest'

import {
  matchesSearchTerms,
  toSearchTerms,
  toSearchText
} from '@/renderer/extensions/vueNodes/widgets/utils/looseSearch'

describe('matchesSearchTerms', () => {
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
    { query: '_', fields: ['flux1-dev.safetensors'], matches: false }
  ])(
    '"$query" against $fields matches: $matches',
    ({ query, fields, matches }) => {
      expect(
        matchesSearchTerms(toSearchTerms(query), fields.map(toSearchText))
      ).toBe(matches)
    }
  )
})
