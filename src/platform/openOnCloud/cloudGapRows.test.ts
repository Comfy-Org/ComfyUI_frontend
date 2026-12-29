import { describe, expect, it } from 'vitest'

import { cloudGapRows } from '@/platform/openOnCloud/cloudGapRows'

const packs: Record<string, string> = {
  'Image Comparer (rgthree)': 'rgthree-comfy',
  'Fast Groups Bypasser (rgthree)': 'rgthree-comfy',
  UltimateSDUpscale: 'comfyui_ultimatesdupscale',
}
const packOf = (nodeType: string) => packs[nodeType] ?? null

describe('cloudGapRows', () => {
  it('names each missing node pack once, with the rest as more', () => {
    expect(
      cloudGapRows(
        {
          nodePacks: [
            'Image Comparer (rgthree)',
            'Fast Groups Bypasser (rgthree)',
            'UltimateSDUpscale',
          ],
          models: [],
        },
        packOf,
      ),
    ).toEqual([
      {
        label: '2 missing node packs',
        name: 'rgthree-comfy',
        more: '+1 more',
        others: 'comfyui_ultimatesdupscale',
      },
    ])
  })

  it('adds a row for missing models after the node packs', () => {
    expect(
      cloudGapRows(
        {
          nodePacks: ['UltimateSDUpscale'],
          models: [
            { folder: 'checkpoints', name: 'v1-5-pruned-emaonly.safetensors' },
          ],
        },
        packOf,
      ),
    ).toEqual([
      { label: '1 missing node pack', name: 'comfyui_ultimatesdupscale' },
      { label: '1 missing model', name: 'v1-5-pruned-emaonly.safetensors' },
    ])
  })

  it('lists nodes without a known pack by node type', () => {
    expect(
      cloudGapRows(
        { nodePacks: ['VAESave', 'ImpactWildcard'], models: [] },
        packOf,
      ),
    ).toEqual([
      {
        label: '2 missing nodes',
        name: 'VAESave',
        more: '+1 more',
        others: 'ImpactWildcard',
      },
    ])
  })

  it('names a model once per folder', () => {
    expect(
      cloudGapRows(
        {
          nodePacks: [],
          models: [
            { folder: 'loras', name: 'detail.safetensors' },
            { folder: 'loras', name: 'detail.safetensors' },
            { folder: 'checkpoints', name: 'detail.safetensors' },
          ],
        },
        packOf,
      ),
    ).toEqual([
      {
        label: '2 missing models',
        name: 'detail.safetensors',
        more: '+1 more',
        others: 'detail.safetensors',
      },
    ])
  })
})
