import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import { isLoadVaeModel } from './loadVaeModels'

describe(isLoadVaeModel, () => {
  it.for([
    ['a vae file', ['vae'], 'ae.safetensors', true],
    ['a video TAE', ['vae_approx'], 'taeh3.safetensors', true],
    ['another vae_approx file', ['vae_approx'], 'taew2_1.safetensors', false],
    ['a file in both', ['vae', 'vae_approx'], 'taew2_1.safetensors', true],
    ['a nested TAE', ['vae_approx'], 'wan/taehv.safetensors', false],
  ] as const)('%s', ([, folders, loaderPath, expected]) => {
    const asset = fromPartial<AssetItem>({
      name: loaderPath.split('/').at(-1),
      loader_path: loaderPath,
      tags: ['models', ...folders],
    })
    expect(isLoadVaeModel(asset)).toBe(expected)
  })
})
