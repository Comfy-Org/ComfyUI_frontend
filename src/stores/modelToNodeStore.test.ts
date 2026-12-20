import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  ModelNodeProvider,
  useModelToNodeStore,
} from '@/stores/modelToNodeStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'

const EXPECTED_DEFAULT_TYPES = [
  'checkpoints',
  'loras',
  'vae',
  'controlnet',
  'diffusion_models',
  'upscale_models',
  'style_models',
  'gligen',
  'clip_vision',
  'text_encoders',
  'audio_encoders',
  'model_patches',
  'animatediff_models',
  'animatediff_motion_lora',
  'chatterbox/chatterbox',
  'chatterbox/chatterbox_turbo',
  'chatterbox/chatterbox_multilingual',
  'chatterbox/chatterbox_vc',
  'latent_upscale_models',
  'sam2',
  'sams',
  'ipadapter',
  'nlf',
  'FlashVSR',
  'FlashVSR-v1.1',
  'background_removal',
  'frame_interpolation',
  'film',
] as const

function createMockNodeDef(name: string): ComfyNodeDefImpl {
  return fromPartial({ name })
}

const MOCK_NODE_NAMES = [
  'CheckpointLoaderSimple',
  'ImageOnlyCheckpointLoader',
  'LoraLoader',
  'LoraLoaderModelOnly',
  'LoadLoraModel',
  'LoadLoraTextEncoder',
  'VAELoader',
  'ControlNetLoader',
  'UNETLoader',
  'UpscaleModelLoader',
  'StyleModelLoader',
  'GLIGENLoader',
  'CLIPVisionLoader',
  'CLIPLoader',
  'AudioEncoderLoader',
  'ModelPatchLoader',
  'ADE_LoadAnimateDiffModel',
  'ADE_AnimateDiffLoRALoader',
  'FL_ChatterboxTTS',
  'FL_ChatterboxTurboTTS',
  'FL_ChatterboxMultilingualTTS',
  'FL_ChatterboxVC',
  'LatentUpscaleModelLoader',
  'DownloadAndLoadSAM2Model',
  'SAMLoader',
  'IPAdapterModelLoader',
  'LoadNLFModel',
  'FlashVSRNode',
  'LTXICLoRALoaderModelOnly',
  'LoadBackgroundRemovalModel',
  'FrameInterpolationModelLoader',
  'FILM VFI',
] as const

const mockNodeDefsByName = Object.fromEntries(
  MOCK_NODE_NAMES.map((name) => [name, createMockNodeDef(name)]),
)

describe('useModelToNodeStore', () => {
  beforeEach(() => {
    useNodeDefStore().nodeDefsByName = mockNodeDefsByName
  })

  describe('modelToNodeMap', () => {
    it('should initialize as empty', () => {
      const modelToNodeStore = useModelToNodeStore()
      expect(Object.keys(modelToNodeStore.modelToNodeMap)).toHaveLength(0)
    })

    it('should populate after registration', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()
      expect(Object.keys(modelToNodeStore.modelToNodeMap)).toEqual(
        expect.arrayContaining(['checkpoints', 'diffusion_models']),
      )
    })
  })

  describe('getNodeProvider', () => {
    it('should return provider for registered model type', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      const provider = modelToNodeStore.getNodeProvider('checkpoints')
      expect(provider).toBeDefined()
      expect(provider?.nodeDef.name).toBe('CheckpointLoaderSimple')
      expect(provider?.key).toBe('ckpt_name')
    })

    it('should return undefined for unregistered model type', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()
      expect(modelToNodeStore.getNodeProvider('nonexistent')).toBeUndefined()
    })

    it('should trigger lazy registration when called before registerDefaults', () => {
      const modelToNodeStore = useModelToNodeStore()

      const provider = modelToNodeStore.getNodeProvider('checkpoints')
      expect(provider).toBeDefined()
    })

    it('should fallback to top-level folder for hierarchical model types', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      const provider = modelToNodeStore.getNodeProvider('checkpoints/subfolder')
      expect(provider).toBeDefined()
      expect(provider?.nodeDef.name).toBe('CheckpointLoaderSimple')
    })

    it('should return undefined for hierarchical type with unregistered top-level', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      expect(
        modelToNodeStore.getNodeProvider('UnknownType/subfolder'),
      ).toBeUndefined()
    })

    describe('progressive hierarchical fallback', () => {
      it('should resolve 1-level path via exact match', () => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.quickRegister('level1', 'UNETLoader', 'key1')

        const provider = modelToNodeStore.getNodeProvider('level1')
        expect(provider?.nodeDef.name).toBe('UNETLoader')
      })

      it('should resolve 2-level path to registered parent', () => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.quickRegister('level1', 'UNETLoader', 'key1')

        const provider = modelToNodeStore.getNodeProvider('level1/child')
        expect(provider?.nodeDef.name).toBe('UNETLoader')
      })

      it('should resolve 3-level path to nearest registered ancestor', () => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.quickRegister('level1', 'UNETLoader', 'key1')
        modelToNodeStore.quickRegister('level1/level2', 'VAELoader', 'key2')

        // 3 levels: should match level1/level2 (nearest), not level1
        const provider = modelToNodeStore.getNodeProvider('level1/level2/child')
        expect(provider?.nodeDef.name).toBe('VAELoader')
      })

      it('should resolve 4-level path to nearest registered ancestor', () => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.quickRegister('a', 'UNETLoader', 'k1')
        modelToNodeStore.quickRegister('a/b', 'VAELoader', 'k2')
        modelToNodeStore.quickRegister('a/b/c', 'StyleModelLoader', 'k3')

        // 4 levels: should match a/b/c (nearest), not a/b or a
        const provider = modelToNodeStore.getNodeProvider('a/b/c/d')
        expect(provider?.nodeDef.name).toBe('StyleModelLoader')
      })

      it('should skip intermediate unregistered levels', () => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.quickRegister('a', 'UNETLoader', 'k1')
        // a/b is NOT registered

        // 3 levels: a/b not found, falls back to a
        const provider = modelToNodeStore.getNodeProvider('a/b/c')
        expect(provider?.nodeDef.name).toBe('UNETLoader')
      })

      it('should prefer exact match over any fallback', () => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.quickRegister('a', 'UNETLoader', 'k1')
        modelToNodeStore.quickRegister('a/b/c', 'VAELoader', 'k2')

        const provider = modelToNodeStore.getNodeProvider('a/b/c')
        expect(provider?.nodeDef.name).toBe('VAELoader')
      })

      it('should return undefined when no ancestor is registered', () => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.quickRegister('x', 'UNETLoader', 'k1')

        expect(modelToNodeStore.getNodeProvider('y/z/w')).toBeUndefined()
      })
    })

    it('should return provider for chatterbox nodes with empty key', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      const provider = modelToNodeStore.getNodeProvider(
        'chatterbox/chatterbox_vc',
      )
      expect(provider).toBeDefined()
      expect(provider?.nodeDef.name).toBe('FL_ChatterboxVC')
      expect(provider?.key).toBe('')
    })

    it.for([
      ['sam2', 'DownloadAndLoadSAM2Model', 'model'],
      ['sams', 'SAMLoader', 'model_name'],
      ['ipadapter', 'IPAdapterModelLoader', 'ipadapter_file'],
      ['FlashVSR', 'FlashVSRNode', ''],
      ['FlashVSR-v1.1', 'FlashVSRNode', ''],
      ['background_removal', 'LoadBackgroundRemovalModel', 'bg_removal_name'],
      ['frame_interpolation', 'FrameInterpolationModelLoader', 'model_name'],
      ['film', 'FILM VFI', 'ckpt_name'],
    ])(
      'should return correct provider for %s',
      ([modelType, expectedNodeName, expectedKey]) => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.registerDefaults()

        const provider = modelToNodeStore.getNodeProvider(modelType)
        expect(provider?.nodeDef.name).toBe(expectedNodeName)
        expect(provider?.key).toBe(expectedKey)
      },
    )

    it.for([
      ['unet', 'UNETLoader', 'unet_name'],
      ['unet/flux', 'UNETLoader', 'unet_name'],
      ['clip', 'CLIPLoader', 'clip_name'],
      ['t2i_adapter', 'ControlNetLoader', 'control_net_name'],
    ])(
      'resolves the legacy %s folder to the loader of the folder ComfyUI maps it to',
      ([modelType, expectedNodeName, expectedKey]) => {
        const modelToNodeStore = useModelToNodeStore()

        const provider = modelToNodeStore.getNodeProvider(modelType)
        expect(provider?.nodeDef.name).toBe(expectedNodeName)
        expect(provider?.key).toBe(expectedKey)
      },
    )

    it('prefers a provider registered under a legacy folder name over its mapped folder', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.quickRegister('clip', 'CLIPVisionLoader', 'clip_name')

      expect(modelToNodeStore.getNodeProvider('clip')?.nodeDef.name).toBe(
        'CLIPVisionLoader',
      )
    })

    it.for(['ultralytics', 'ultralytics/bbox', 'ultralytics/segm'])(
      'should not register %s as a default provider, so the node falls back to its static combo (regression for #8468)',
      (modelType) => {
        const modelToNodeStore = useModelToNodeStore()
        modelToNodeStore.registerDefaults()

        expect(modelToNodeStore.getNodeProvider(modelType)).toBeUndefined()
      },
    )
  })

  it('does not treat an auto-loading provider as an asset widget', () => {
    expect(useModelToNodeStore().isModelWidget('FL_ChatterboxVC', '')).toBe(
      false,
    )
  })

  it('supports repeated model fields registered outside the default mappings', () => {
    const store = useModelToNodeStore()
    store.registerNodeProvider(
      'vae',
      new ModelNodeProvider(
        createMockNodeDef('MultiVAE'),
        /^items\.\d+\.file$/,
      ),
    )

    expect(store.isModelWidget('MultiVAE', 'items.3.file')).toBe(true)
    expect(store.isModelWidget('MultiVAE', 'items.3.strength')).toBe(false)
    expect(store.getCategoryForNodeType('MultiVAE')).toBe('vae')
  })

  it('matches string selectors literally, including regex characters', () => {
    const store = useModelToNodeStore()
    store.quickRegister('vae', 'VAELoader', 'items.*.file')

    expect(store.isModelWidget('VAELoader', 'items.*.file')).toBe(true)
    expect(store.isModelWidget('VAELoader', 'items.3.file')).toBe(false)
  })

  it.for(['g', 'y'])(
    'keeps repeated widget checks stable with the %s flag',
    (flags) => {
      const store = useModelToNodeStore()
      store.registerNodeProvider(
        'vae',
        new ModelNodeProvider(
          createMockNodeDef('MultiVAE'),
          new RegExp(/^items\.\d+\.file$/, flags),
        ),
      )

      expect(store.isModelWidget('MultiVAE', 'items.1.file')).toBe(true)
      expect(store.isModelWidget('MultiVAE', 'items.1.file')).toBe(true)
      expect(store.isModelWidget('MultiVAE', 'items.2.file')).toBe(true)
      expect(store.isModelWidget('MultiVAE', 'items.2.strength')).toBe(false)
    },
  )

  describe('getAllNodeProviders', () => {
    it('should return all providers for model type with multiple nodes', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      const checkpointProviders =
        modelToNodeStore.getAllNodeProviders('checkpoints')
      expect(checkpointProviders).toHaveLength(2)
      expect(checkpointProviders).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            nodeDef: expect.objectContaining({
              name: 'CheckpointLoaderSimple',
            }),
          }),
          expect.objectContaining({
            nodeDef: expect.objectContaining({
              name: 'ImageOnlyCheckpointLoader',
            }),
          }),
        ]),
      )

      const loraProviders = modelToNodeStore.getAllNodeProviders('loras')
      expect(loraProviders).toHaveLength(5)
      expect(loraProviders).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            nodeDef: expect.objectContaining({ name: 'LoraLoader' }),
          }),
          expect.objectContaining({
            nodeDef: expect.objectContaining({ name: 'LoraLoaderModelOnly' }),
          }),
          expect.objectContaining({
            nodeDef: expect.objectContaining({
              name: 'LTXICLoRALoaderModelOnly',
            }),
          }),
        ]),
      )
    })

    it('should return single provider for model type with one node', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      const diffusionModelProviders =
        modelToNodeStore.getAllNodeProviders('diffusion_models')
      expect(diffusionModelProviders).toHaveLength(1)
      expect(diffusionModelProviders[0].nodeDef.name).toBe('UNETLoader')
    })

    it('should return empty array for unregistered model type', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()
      expect(modelToNodeStore.getAllNodeProviders('nonexistent')).toEqual([])
    })

    it('should trigger lazy registration when called before registerDefaults', () => {
      const modelToNodeStore = useModelToNodeStore()

      const providers = modelToNodeStore.getAllNodeProviders('checkpoints')
      expect(providers.length).toBeGreaterThan(0)
    })

    it('should fallback to top-level folder for hierarchical model types', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      const providers = modelToNodeStore.getAllNodeProviders(
        'checkpoints/subfolder',
      )
      expect(providers).toHaveLength(2)
      expect(providers[0].nodeDef.name).toBe('CheckpointLoaderSimple')
    })
  })

  describe('registerNodeProvider', () => {
    it('should not register provider when nodeDef is undefined', () => {
      const modelToNodeStore = useModelToNodeStore()
      const providerWithoutNodeDef = { nodeDef: undefined, key: 'custom_key' }

      modelToNodeStore.registerNodeProvider(
        'custom_type',
        providerWithoutNodeDef,
      )

      const retrieved = modelToNodeStore.getNodeProvider('custom_type')
      expect(retrieved).toBeUndefined()
    })

    it('should register provider directly', () => {
      const modelToNodeStore = useModelToNodeStore()
      const nodeDefStore = useNodeDefStore()
      const customProvider = new ModelNodeProvider(
        nodeDefStore.nodeDefsByName['UNETLoader'],
        'custom_key',
      )

      modelToNodeStore.registerNodeProvider('custom_type', customProvider)

      const retrieved = modelToNodeStore.getNodeProvider('custom_type')
      expect(retrieved).toStrictEqual(customProvider)
      expect(retrieved?.key).toBe('custom_key')
    })

    it('should handle multiple providers for same model type and return first as primary', () => {
      const modelToNodeStore = useModelToNodeStore()
      const nodeDefStore = useNodeDefStore()
      const provider1 = new ModelNodeProvider(
        nodeDefStore.nodeDefsByName['UNETLoader'],
        'key1',
      )
      const provider2 = new ModelNodeProvider(
        nodeDefStore.nodeDefsByName['VAELoader'],
        'key2',
      )

      modelToNodeStore.registerNodeProvider('multi_type', provider1)
      modelToNodeStore.registerNodeProvider('multi_type', provider2)

      const allProviders = modelToNodeStore.getAllNodeProviders('multi_type')
      expect(allProviders).toHaveLength(2)
      expect(modelToNodeStore.getNodeProvider('multi_type')).toStrictEqual(
        provider1,
      )
    })

    it('should initialize new model type when first provider is registered', () => {
      const modelToNodeStore = useModelToNodeStore()
      const nodeDefStore = useNodeDefStore()
      expect(modelToNodeStore.modelToNodeMap['new_type']).toBeUndefined()

      const provider = new ModelNodeProvider(
        nodeDefStore.nodeDefsByName['UNETLoader'],
        'test_key',
      )
      modelToNodeStore.registerNodeProvider('new_type', provider)

      expect(modelToNodeStore.modelToNodeMap['new_type']).toBeDefined()
      expect(modelToNodeStore.modelToNodeMap['new_type']).toHaveLength(1)
    })
  })

  describe('quickRegister', () => {
    it('should connect node class to model type with parameter mapping', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.quickRegister('test_type', 'UNETLoader', 'test_param')

      const provider = modelToNodeStore.getNodeProvider('test_type')
      expect(provider).toBeDefined()
      expect(provider!.nodeDef.name).toBe('UNETLoader')
      expect(provider!.key).toBe('test_param')
    })

    it('should handle registration of non-existent node classes gracefully', () => {
      const modelToNodeStore = useModelToNodeStore()
      expect(() => {
        modelToNodeStore.quickRegister(
          'test_type',
          'NonExistentLoader',
          'test_param',
        )
      }).not.toThrow()

      const provider = modelToNodeStore.getNodeProvider('test_type')
      expect(provider?.nodeDef).toBeUndefined()

      expect(() => modelToNodeStore.getRegisteredNodeTypes()).not.toThrow()
      expect(() =>
        modelToNodeStore.getCategoryForNodeType('NonExistentLoader'),
      ).not.toThrow()

      // Non-existent nodes are filtered out from registered types
      const types = modelToNodeStore.getRegisteredNodeTypes()
      expect(types['NonExistentLoader']).toBe(undefined)

      expect(
        modelToNodeStore.getCategoryForNodeType('NonExistentLoader'),
      ).toBeUndefined()
    })

    it('should allow multiple node classes for same model type', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.quickRegister('multi_type', 'UNETLoader', 'param1')
      modelToNodeStore.quickRegister('multi_type', 'VAELoader', 'param2')

      const providers = modelToNodeStore.getAllNodeProviders('multi_type')
      expect(providers).toHaveLength(2)
    })
  })

  describe('registerDefaults integration', () => {
    it('should register all expected model types based on mock data', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      for (const modelType of EXPECTED_DEFAULT_TYPES) {
        expect.soft(modelToNodeStore.getNodeProvider(modelType)).toBeDefined()
      }
    })

    it('should be idempotent', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()
      const firstCheckpointCount =
        modelToNodeStore.getAllNodeProviders('checkpoints').length

      modelToNodeStore.registerDefaults() // Call again
      const secondCheckpointCount =
        modelToNodeStore.getAllNodeProviders('checkpoints').length

      expect(secondCheckpointCount).toBe(firstCheckpointCount)
    })

    it('registers defaults added after an earlier partial node definition set', () => {
      const nodeDefStore = useNodeDefStore()
      nodeDefStore.nodeDefsByName = {
        CheckpointLoaderSimple: mockNodeDefsByName.CheckpointLoaderSimple,
      }
      const modelToNodeStore = useModelToNodeStore()

      modelToNodeStore.registerDefaults()
      expect(modelToNodeStore.getNodeProvider('vae')).toBeUndefined()

      nodeDefStore.nodeDefsByName = mockNodeDefsByName

      expect(modelToNodeStore.getNodeProvider('vae')?.nodeDef.name).toBe(
        'VAELoader',
      )
    })

    it('should not register when nodeDefStore is empty', () => {
      useNodeDefStore().nodeDefsByName = {}
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()
      expect(modelToNodeStore.getNodeProvider('checkpoints')).toBeUndefined()
    })
  })

  describe('getRegisteredNodeTypes', () => {
    it('should return an object', () => {
      const modelToNodeStore = useModelToNodeStore()
      const result = modelToNodeStore.getRegisteredNodeTypes()
      expect(result).toBeTypeOf('object')
    })

    it('should return empty Record when nodeDefStore is empty', () => {
      useNodeDefStore().nodeDefsByName = {}
      const modelToNodeStore = useModelToNodeStore()

      const result = modelToNodeStore.getRegisteredNodeTypes()
      expect(result).toStrictEqual({})
    })

    it('should contain node types to resolve widget name', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      const result = modelToNodeStore.getRegisteredNodeTypes()

      expect(result['CheckpointLoaderSimple']).toBe('ckpt_name')
      expect(result['LoraLoader']).toBe('lora_name')
      expect(result['NonExistentNode']).toBe(undefined)
    })
  })

  describe('getCategoryForNodeType', () => {
    it('should return category for known node type', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      expect(
        modelToNodeStore.getCategoryForNodeType('CheckpointLoaderSimple'),
      ).toBe('checkpoints')
      expect(modelToNodeStore.getCategoryForNodeType('LoraLoader')).toBe(
        'loras',
      )
      expect(modelToNodeStore.getCategoryForNodeType('VAELoader')).toBe('vae')
    })

    it('should return undefined for unknown node type', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      expect(
        modelToNodeStore.getCategoryForNodeType('NonExistentNode'),
      ).toBeUndefined()
      expect(modelToNodeStore.getCategoryForNodeType('')).toBeUndefined()
    })

    it('maps the IC-LoRA Loader Model Only node to loras so its lora_name dropdown uses the cloud asset browser (FE-838)', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      expect(
        modelToNodeStore.getCategoryForNodeType('LTXICLoRALoaderModelOnly'),
      ).toBe('loras')
      expect(
        modelToNodeStore.getRegisteredNodeTypes()['LTXICLoRALoaderModelOnly'],
      ).toBe('lora_name')
    })

    it('should return first category when node type exists in multiple categories', () => {
      const modelToNodeStore = useModelToNodeStore()

      // Test with a node that exists in the defaults but add our own first
      // Since defaults register 'StyleModelLoader' in 'style_models',
      // we verify our custom registrations come after defaults in Object.entries iteration
      const result = modelToNodeStore.getCategoryForNodeType('StyleModelLoader')
      expect(result).toBe('style_models') // This proves the method works correctly

      // Now test that custom registrations after defaults also work
      modelToNodeStore.quickRegister(
        'unicorn_styles',
        'StyleModelLoader',
        'param1',
      )
      const result2 =
        modelToNodeStore.getCategoryForNodeType('StyleModelLoader')
      // Should still be style_models since it was registered first by defaults
      expect(result2).toBe('style_models')
    })

    it('should trigger lazy registration when called before registerDefaults', () => {
      const modelToNodeStore = useModelToNodeStore()

      const result = modelToNodeStore.getCategoryForNodeType(
        'CheckpointLoaderSimple',
      )
      expect(result).toBe('checkpoints')
    })

    it('should be performant for repeated lookups', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      // Measure performance without assuming implementation
      const start = performance.now()
      for (let i = 0; i < 1000; i++) {
        modelToNodeStore.getCategoryForNodeType('CheckpointLoaderSimple')
      }
      const end = performance.now()

      // Should be fast enough for UI responsiveness (O(1) map lookup)
      expect(end - start).toBeLessThan(100)
    })

    it('should handle invalid input types gracefully', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      expect(modelToNodeStore.getCategoryForNodeType(null!)).toBeUndefined()
      expect(
        modelToNodeStore.getCategoryForNodeType(undefined!),
      ).toBeUndefined()
      expect(modelToNodeStore.getCategoryForNodeType('123')).toBeUndefined()
    })

    it('should be case-sensitive for node type matching', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      expect(
        modelToNodeStore.getCategoryForNodeType('checkpointloadersimple'),
      ).toBeUndefined()
      expect(
        modelToNodeStore.getCategoryForNodeType('CHECKPOINTLOADERSIMPLE'),
      ).toBeUndefined()
      expect(
        modelToNodeStore.getCategoryForNodeType('CheckpointLoaderSimple'),
      ).toBe('checkpoints')
    })
  })

  describe('edge cases', () => {
    it('should handle empty string model type', () => {
      const modelToNodeStore = useModelToNodeStore()
      expect(modelToNodeStore.getNodeProvider('')).toBeUndefined()
      expect(modelToNodeStore.getAllNodeProviders('')).toEqual([])
    })

    it('should handle invalid input types gracefully', () => {
      const modelToNodeStore = useModelToNodeStore()
      modelToNodeStore.registerDefaults()

      expect(modelToNodeStore.getNodeProvider(null)).toBeUndefined()
      expect(modelToNodeStore.getNodeProvider(undefined)).toBeUndefined()
      expect(modelToNodeStore.getNodeProvider(123)).toBeUndefined()
      expect(modelToNodeStore.getAllNodeProviders(null)).toEqual([])
      expect(modelToNodeStore.getAllNodeProviders(undefined)).toEqual([])
    })
  })
})
