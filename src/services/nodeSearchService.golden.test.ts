import axios from 'axios'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { NodeSearchService } from '@/services/nodeSearchService'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'

import goldenNodeDefs from './__fixtures__/nodeSearchGoldenNodeDefs.json' with { type: 'json' }

const GOLDEN_QUERIES: { query: string; top: string[] }[] = [
  {
    query: 'load image',
    top: ['LoadImage', 'LoadImageOutput', 'LoadImageMask']
  },
  {
    query: 'ksampler',
    top: ['KSampler', 'KSamplerAdvanced', 'KSamplerSelect']
  },
  {
    query: 'save image',
    top: ['SaveImage', 'SaveImageAdvanced', 'SaveImageWebsocket']
  },
  { query: 'checkpoint', top: ['CheckpointLoaderSimple', 'CheckpointSave'] },
  { query: 'lora', top: ['LoraSave', 'LoraLoaderModelOnly', 'LoraLoader'] },
  { query: 'vae decode', top: ['VAEDecode', 'VAEDecodeTiled'] },
  {
    query: 'clip text encode',
    top: ['CLIPTextEncode', 'CLIPTextEncodeSDXL', 'CLIPTextEncodeSDXLRefiner']
  },
  {
    query: 'upscale',
    top: ['UpscaleModelLoader', 'ImageUpscaleWithModel', 'ImageScale']
  },
  { query: 'preview image', top: ['PreviewImage'] },
  { query: 'empty latent', top: ['EmptyLatentImage'] },
  { query: 'controlnet', top: ['ControlNetApplyAdvanced', 'ControlNetLoader'] },
  { query: 'mask', top: ['MaskPreview', 'MaskToImage', 'MaskComposite'] },
  { query: 'resize', top: ['ResizeImageMaskNode', 'ResizeAndPadImage'] }
]

const KNOWN_GAPS: { query: string; above: string; below: string }[] = [
  {
    query: 'gpt image',
    above: 'OpenAIGPTImageNodeV3',
    below: 'OpenAIGPTImageNodeV2'
  },
  {
    query: 'openai gpt image',
    above: 'OpenAIGPTImageNodeV3',
    below: 'OpenAIGPTImageNodeV2'
  }
]

function createService(): NodeSearchService {
  const defs = (goldenNodeDefs as Partial<ComfyNodeDef>[]).map(
    (def) =>
      new ComfyNodeDefImpl({
        name: '',
        display_name: '',
        category: '',
        python_module: 'nodes',
        description: '',
        output_node: false,
        ...def
      })
  )
  return new NodeSearchService(defs)
}

describe('node search golden queries', () => {
  beforeEach(async () => {
    const frequencies: unknown = JSON.parse(
      readFileSync(resolve('public/assets/sorted-custom-node-map.json'), 'utf8')
    )
    vi.spyOn(axios, 'get').mockResolvedValue({ data: frequencies })
    await useNodeFrequencyStore().loadNodeFrequencies()
  })

  it.for(GOLDEN_QUERIES)('ranks "$query" as expected', ({ query, top }) => {
    const results = createService()
      .searchNode(query)
      .map((node) => node.name)

    expect(results.slice(0, top.length)).toEqual(top)
  })

  it.for(KNOWN_GAPS)(
    'finds both nodes of known gap "$query"',
    ({ query, above, below }) => {
      const results = createService()
        .searchNode(query)
        .map((node) => node.name)

      expect(results).toEqual(expect.arrayContaining([above, below]))
    }
  )

  it.fails.for(KNOWN_GAPS)(
    'known gap: ranks $above above $below for "$query"',
    ({ query, above, below }) => {
      const results = createService()
        .searchNode(query)
        .map((node) => node.name)

      expect(results.indexOf(above)).toBeLessThan(results.indexOf(below))
    }
  )
})
