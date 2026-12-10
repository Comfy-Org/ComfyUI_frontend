import axios from 'axios'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import nodeDefs from '@/locales/en/nodeDefs.json' with { type: 'json' }
import { NodeSearchService } from '@/services/nodeSearchService'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'

const nodeFrequencies: Record<string, number> = JSON.parse(
  readFileSync(
    join(process.cwd(), 'public', 'assets', 'sorted-custom-node-map.json'),
    'utf8'
  )
)

const service = new NodeSearchService(
  Object.entries(nodeDefs).map(
    ([name, { display_name }]) =>
      new ComfyNodeDefImpl({
        name,
        display_name,
        category: '',
        description: '',
        input: {},
        output: [],
        output_node: false,
        python_module: 'nodes'
      })
  )
)

const search = (query: string) => service.searchNode(query, [], { limit: 64 })

beforeEach(async () => {
  vi.spyOn(axios, 'get').mockResolvedValue({ data: nodeFrequencies })
  await useNodeFrequencyStore().loadNodeFrequencies()
})

describe('node search ranking for common queries over the core nodes', () => {
  it.for([
    { query: 'ksampler', first: 'KSampler' },
    { query: 'k sampler', first: 'KSampler' },
    { query: 'ksamplr', first: 'KSampler' },
    { query: 'load image', first: 'LoadImage' },
    { query: 'load imge', first: 'LoadImage' },
    { query: 'save image', first: 'SaveImage' },
    { query: 'preview image', first: 'PreviewImage' },
    { query: 'checkpoint', first: 'CheckpointLoaderSimple' },
    { query: 'load checkpoint', first: 'CheckpointLoaderSimple' },
    { query: 'vae', first: 'VAELoader' },
    { query: 'vae decode', first: 'VAEDecode' },
    { query: 'vae decod', first: 'VAEDecode' },
    { query: 'vae encode', first: 'VAEEncode' },
    { query: 'clip text encode', first: 'CLIPTextEncode' },
    { query: 'prompt', first: 'CLIPTextEncode' },
    { query: 'empty latent', first: 'EmptyLatentImage' },
    { query: 'clip loader', first: 'CLIPLoader' },
    { query: 'unet', first: 'UNETLoader' },
    { query: 'load diffusion model', first: 'UNETLoader' },
    { query: 'load lora', first: 'LoraLoaderModelOnly' },
    { query: 'controlnet', first: 'ControlNetApplyAdvanced' },
    { query: 'contrlnet', first: 'ControlNetApplyAdvanced' },
    { query: 'laoder', first: 'UNETLoader' },
    { query: 'apply controlnet', first: 'ControlNetApplyAdvanced' },
    { query: 'upscale image', first: 'ImageScale' },
    { query: 'conditioning combine', first: 'ConditioningCombine' },
    { query: 'image blend', first: 'ImageBlend' },
    { query: 'text', first: 'PrimitiveString' },
    { query: 'int', first: 'PrimitiveInt' },
    { query: 'float', first: 'PrimitiveFloat' },
    { query: 'load video', first: 'LoadVideo' },
    { query: 'save video', first: 'SaveVideo' },
    { query: 'switch', first: 'ComfySwitchNode' }
  ])('"$query" lists $first first', ({ query, first }) => {
    expect(search(query)[0]?.name).toBe(first)
  })

  it.for(['crop image', 'batch', 'resize image'])(
    '"%s" keeps deprecated nodes out of the top two',
    (query) => {
      expect(
        search(query)
          .slice(0, 2)
          .filter(({ display_name }) => display_name.includes('DEPRECATED'))
      ).toEqual([])
    }
  )
})
