import { describe, expect, it } from 'vitest'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'

import { getExecutionStatusMessage } from './getExecutionStatusMessage'

const keyAsTranslation = (key: string) => key

describe('getExecutionStatusMessage', () => {
  describe('custom messages', () => {
    it('returns custom message from properties when set', () => {
      expect(
        getExecutionStatusMessage(keyAsTranslation, 'KSampler', null, {
          'Execution Message': 'custom status',
        }),
      ).toBe('custom status')
    })

    it('ignores empty or whitespace-only custom message', () => {
      expect(
        getExecutionStatusMessage(keyAsTranslation, 'KSampler', null, {
          'Execution Message': '  ',
        }),
      ).toBe('execution.generating')
    })
  })

  describe('API nodes', () => {
    it('returns processing for API nodes', () => {
      const apiDef = { api_node: true } as ComfyNodeDefImpl
      expect(
        getExecutionStatusMessage(keyAsTranslation, 'SomeApiNode', apiDef),
      ).toBe('execution.processing')
    })

    it('a node type rule takes precedence over the api_node flag', () => {
      const apiDef = { api_node: true } as ComfyNodeDefImpl
      expect(
        getExecutionStatusMessage(keyAsTranslation, 'KSampler', apiDef),
      ).toBe('execution.generating')
    })
  })

  describe('Node type matching', () => {
    it('does not match partial PascalCase words', () => {
      expect(getExecutionStatusMessage(keyAsTranslation, 'Loads')).toBeNull()
    })

    it('matches identifier mid-string at PascalCase boundary', () => {
      expect(
        getExecutionStatusMessage(keyAsTranslation, 'CompositeSaveImage'),
      ).toBe('execution.saving')
    })

    it('matches identifier followed by non-letter characters', () => {
      expect(getExecutionStatusMessage(keyAsTranslation, 'Save_V2')).toBe(
        'execution.saving',
      )
      expect(getExecutionStatusMessage(keyAsTranslation, 'LoadImage🐍')).toBe(
        'execution.loading',
      )
    })

    const testNodeTypes: [string, string[]][] = [
      ['generating', ['KSampler', 'SamplerCustomAdvanced']],
      [
        'saving',
        ['SaveImage', 'SaveAnimatedWEBP', 'PreviewImage', 'MaskPreview'],
      ],
      ['loading', ['LoadImage', 'VAELoader', 'CheckpointLoaderSimple']],
      [
        'encoding',
        ['VAEEncode', 'StableCascade_StageC_VAEEncode', 'CLIPTextEncode'],
      ],
      ['decoding', ['VAEDecode', 'VAEDecodeHunyuan3D']],
      [
        'resizing',
        ['ImageUpscaleWithModel', 'LatentUpscale', 'ResizeImageMaskNode'],
      ],
      [
        'processing',
        ['TorchCompileModel', 'SVD_img2vid_Conditioning', 'ModelMergeSimple'],
      ],
      ['generatingVideo', ['WanImageToVideo', 'WanFunControlToVideo']],
      ['processingVideo', ['Video Slice', 'CreateVideo']],
      ['training', ['TrainLoraNode']],
    ]

    it.for(
      testNodeTypes.flatMap(([status, nodes]) =>
        nodes.map((node) => [status, node] as const),
      ),
    )('%s ← %s', ([status, nodeType]) => {
      expect(getExecutionStatusMessage(keyAsTranslation, nodeType)).toBe(
        `execution.${status}`,
      )
    })
  })

  it('returns null for nodes matching no pattern', () => {
    expect(
      getExecutionStatusMessage(keyAsTranslation, 'PrimitiveString'),
    ).toBeNull()
  })
})
