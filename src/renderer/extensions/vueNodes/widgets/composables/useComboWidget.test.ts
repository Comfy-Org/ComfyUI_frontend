import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import axios from 'axios'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { getComboWidgetInventory } from '@/core/graph/widgets/comboWidgetInventory'
import { addValueControlWidgets } from '@/core/graph/widgets/valueControlWidgets'
import { t } from '@/i18n'
import {
  LGraph,
  LGraphNode,
  isComboWidget,
} from '@/lib/litegraph/src/litegraph'
import { assetService } from '@/platform/assets/services/assetService'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import {
  scanNodeModelCandidates,
  verifyAssetSupportedCandidates,
} from '@/platform/workflowErrors/missingModel/missingModelScan'
import { useComboWidget } from '@/renderer/extensions/vueNodes/widgets/composables/useComboWidget'

function createMockAssetItem(overrides: Partial<AssetItem> = {}): AssetItem {
  return {
    id: 'test-asset-id',
    name: 'test-image.png',
    hash: 'hash123',
    size: 1024,
    mime_type: 'image/png',
    tags: ['input'],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_access_time: new Date().toISOString(),
    ...overrides,
  }
}

const mockDistributionState = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/core/graph/widgets/valueControlWidgets'), () => ({
  addValueControlWidget: vi.fn(),
  addValueControlWidgets: vi.fn(),
  updateControlWidgetLabel: vi.fn(),
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockDistributionState.isCloud
  },
}))

vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@/i18n'))

vi.mock<unknown>(import('@/platform/assets/services/assetService'), () => ({
  assetService: {
    isAssetBrowserEligible: vi.fn(() => false),
    shouldUseWidgetAssetPicker: vi.fn(() => false),
    onAssetsChanged: vi.fn(() => () => {}),
  },
}))

vi.mock<unknown>(
  import('@/platform/assets/composables/useAssetBrowserDialog'),
  () => {
    const mockAssetBrowserDialogShow = vi.fn()
    return {
      useAssetBrowserDialog: vi.fn(() => ({
        show: mockAssetBrowserDialogShow,
      })),
    }
  },
)

function createMockWidget(overrides: Partial<IBaseWidget> = {}): IBaseWidget {
  const mockCallback = vi.fn()
  const widget: IBaseWidget = {
    type: 'combo',
    options: {},
    name: 'testWidget',
    value: undefined,
    callback: mockCallback,
    y: 0,
    ...overrides,
  }
  return widget
}

function createMockNode(comfyClass = 'TestNode'): LGraphNode {
  const node = new LGraphNode('TestNode')
  node.comfyClass = comfyClass

  vi.spyOn(node, 'addWidget').mockImplementation(
    (type, name, value, callback, options = {}) => {
      const normalizedOptions =
        typeof options === 'string' ? { property: options } : options
      const widget = createMockWidget({
        type,
        name,
        value,
        options: normalizedOptions,
      })
      // Store the callback function on the widget for testing
      if (typeof callback === 'function') {
        widget.callback = callback
      }
      return widget
    },
  )

  return node
}

function createMockInputSpec(overrides: Partial<InputSpec> = {}): InputSpec {
  const inputSpec: InputSpec = {
    type: 'COMBO',
    name: 'testInput',
    ...overrides,
  }
  return inputSpec
}

beforeEach(() => {
  vi.mocked(t).mockImplementation((key) =>
    key === 'widgets.selectModel' ? 'Select model' : String(key),
  )
  vi.spyOn(useAssetsStore().inputAssets, 'loadMore').mockImplementation(
    async () => {
      useAssetsStore().inputAssets.hasMore = false
      return true
    },
  )
})

describe('useComboWidget', () => {
  beforeEach(() => {
    vi.mocked(useAssetsStore().getInputName).mockImplementation(
      (hash: string) => hash,
    )
    vi.mocked(useAssetsStore().getAssets).mockImplementation(() => [])
    vi.mocked(assetService.isAssetBrowserEligible).mockReturnValue(false)
    vi.mocked(assetService.shouldUseWidgetAssetPicker).mockReturnValue(false)
    mockDistributionState.isCloud = false
    useAssetsStore().inputAssets.items = []
    useAssetsStore().inputAssets.isLoading = false
    useAssetsStore().inputAssets.hasMore = false
  })

  it('should handle undefined spec', () => {
    const constructor = useComboWidget()
    const mockWidget = createMockWidget()
    const mockNode = createMockNode()
    vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
    const inputSpec = createMockInputSpec({ name: 'inputName' })

    const widget = constructor(mockNode, inputSpec)

    expect(mockNode.addWidget).toHaveBeenCalledWith(
      'combo',
      'inputName',
      undefined,
      expect.any(Function),
      expect.objectContaining({
        values: [],
      }),
    )
    expect(widget).toBe(mockWidget)
  })

  it('settles the first-load lifecycle before judging a restored remote value', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({ data: ['other.safetensors'] })
    const graph = new LGraph()
    const node = createMockNode('RemoteFileNode')
    Object.defineProperty(node, 'type', { value: 'RemoteFileNode' })
    const widget = useComboWidget()(
      node,
      createMockInputSpec({
        name: 'file_name',
        remote: { route: '/remote-files/first-load' },
      }),
    )
    widget.value = 'restored.safetensors'
    node.widgets = [widget]
    graph.add(node)
    const candidates = scanNodeModelCandidates(graph, node, () => false)

    await verifyAssetSupportedCandidates(candidates)

    expect(widget.value).toBe('other.safetensors')
    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('registers a loading inventory for remote combos', () => {
    const node = createMockNode()
    const widget = useComboWidget()(
      node,
      createMockInputSpec({ remote: { route: '/remote-files' } }),
    )

    assert(isComboWidget(widget), 'expected a combo widget')
    expect(getComboWidgetInventory(widget)?.getStatus()).toBe('loading')
  })

  it('should create normal combo widget when the widget asset picker is disabled', () => {
    mockDistributionState.isCloud = true
    vi.mocked(assetService.shouldUseWidgetAssetPicker).mockReturnValue(false)

    const constructor = useComboWidget()
    const mockWidget = createMockWidget()
    const mockNode = createMockNode('CheckpointLoaderSimple')
    vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
    const inputSpec = createMockInputSpec({
      name: 'ckpt_name',
      options: ['model1.safetensors', 'model2.safetensors'],
    })

    const widget = constructor(mockNode, inputSpec)
    expect(widget).toBe(mockWidget)

    expect(mockNode.addWidget).toHaveBeenCalledWith(
      'combo',
      'ckpt_name',
      'model1.safetensors',
      expect.any(Function),
      { values: ['model1.safetensors', 'model2.safetensors'] },
    )
    expect(widget).toBe(mockWidget)
  })

  it('creates an empty list-valued combo for an image picker that declares min and max', () => {
    const widget = useComboWidget()(
      createMockNode(),
      createMockInputSpec({
        options: ['a.png', 'b.png'],
        image_upload: true,
        min: 0,
        max: 2,
      }),
    )

    expect(widget.type).toBe('combo')
    expect(widget.value).toEqual([])
  })

  it.for([
    { saved: '(none)', queued: [] },
    { saved: 'none', queued: [] },
    { saved: 'None', queued: [] },
    { saved: 'photo.png', queued: ['photo.png'] },
    { saved: ['b.png', 'a.png'], queued: ['b.png', 'a.png'] },
  ])(
    'queues a saved $saved as a list on a video picker that declares max',
    async ({ saved, queued }) => {
      const node = createMockNode()
      const widget = useComboWidget()(
        node,
        createMockInputSpec({
          video_upload: true,
          max: 3,
        }),
      )
      widget.value = saved

      expect(await widget.serializeValue?.(node, 0)).toEqual(queued)
    },
  )

  it.for([
    { saved: '(none)', loaded: [] },
    { saved: 'photo.png', loaded: ['photo.png'] },
    { saved: ['b.png', 'a.png'], loaded: ['b.png', 'a.png'] },
  ])(
    'loads a saved $saved as a list on an image picker that declares max',
    ({ saved, loaded }) => {
      const node = new LGraphNode('TestNode')
      const widget = useComboWidget()(
        node,
        createMockInputSpec({ image_upload: true, max: 3 }),
      )

      node.configure({ ...node.serialize(), widgets_values: [saved] })

      expect(widget.value).toEqual(loaded)
    },
  )

  describe('cloud asset browser widget', () => {
    // "Select model" is the fallback from t('widgets.selectModel')
    // in createAssetWidget when defaultValue is undefined.
    const PLACEHOLDER = 'Select model'

    function setupCloudAssetWidget(
      inputSpecOverrides: Partial<InputSpec> = {},
    ) {
      mockDistributionState.isCloud = true
      vi.mocked(assetService.shouldUseWidgetAssetPicker).mockReturnValue(true)

      const constructor = useComboWidget()
      const mockWidget = createMockWidget({
        type: 'asset',
        name: 'ckpt_name',
        value: '',
      })
      const mockNode = createMockNode('CheckpointLoaderSimple')
      vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
      const inputSpec = createMockInputSpec({
        name: 'ckpt_name',
        ...inputSpecOverrides,
      })

      constructor(mockNode, inputSpec)
      return { mockNode }
    }

    function getWidgetDefault(mockNode: ReturnType<typeof createMockNode>) {
      return vi.mocked(mockNode.addWidget).mock.calls[0]?.[2]
    }

    it('should create asset browser widget when API enabled', () => {
      vi.mocked(useAssetsStore().getAssets).mockReturnValue([
        createMockAssetItem({ name: 'cloud_model.safetensors' }),
      ])

      const { mockNode } = setupCloudAssetWidget({
        options: ['model1.safetensors', 'model2.safetensors'],
      })

      expect(assetService.shouldUseWidgetAssetPicker).toHaveBeenCalledWith(
        'CheckpointLoaderSimple',
        'ckpt_name',
      )
      expect(mockNode.addWidget).toHaveBeenCalledWith(
        'asset',
        'ckpt_name',
        expect.anything(),
        expect.any(Function),
        expect.any(Object),
      )
    })

    it('should use first cloud asset as default instead of server combo options', () => {
      vi.mocked(useAssetsStore().getAssets).mockReturnValue([
        createMockAssetItem({ name: 'cloud_model.safetensors' }),
      ])

      const { mockNode } = setupCloudAssetWidget({
        options: ['local_only_model.safetensors'],
      })

      expect(getWidgetDefault(mockNode)).toBe('cloud_model.safetensors')
    })

    it('defaults Load VAE to a vae file when a newer vae_approx file comes first', () => {
      vi.mocked(useAssetsStore().getAssets).mockReturnValue([
        createMockAssetItem({
          name: 'taeh3.safetensors',
          tags: ['models', 'vae_approx'],
        }),
        createMockAssetItem({
          name: 'ae.safetensors',
          tags: ['models', 'vae'],
        }),
      ])
      mockDistributionState.isCloud = true
      vi.mocked(assetService.shouldUseWidgetAssetPicker).mockReturnValue(true)
      const mockNode = createMockNode('VAELoader')
      vi.mocked(mockNode.addWidget).mockReturnValue(
        createMockWidget({ type: 'asset', name: 'vae_name', value: '' }),
      )

      useComboWidget()(
        mockNode,
        createMockInputSpec({ name: 'vae_name', options: [] }),
      )

      expect(getWidgetDefault(mockNode)).toBe('ae.safetensors')
    })

    it('should fallback to assets[0] when inputSpec.default not in cloud assets', () => {
      vi.mocked(useAssetsStore().getAssets).mockReturnValue([
        createMockAssetItem({ name: 'cloud_model.safetensors' }),
      ])

      const { mockNode } = setupCloudAssetWidget({
        default: 'not_in_cloud.safetensors',
      })

      expect(getWidgetDefault(mockNode)).toBe('cloud_model.safetensors')
    })

    it('should prefer inputSpec.default when it exists in cloud assets', () => {
      vi.mocked(useAssetsStore().getAssets).mockReturnValue([
        createMockAssetItem({ name: 'other_model.safetensors' }),
        createMockAssetItem({ name: 'fallback.safetensors' }),
      ])

      const { mockNode } = setupCloudAssetWidget({
        // Note: no options array provided
        default: 'fallback.safetensors',
      })

      expect(getWidgetDefault(mockNode)).toBe('fallback.safetensors')
    })

    it('should create asset browser widget when default value provided without options', () => {
      vi.mocked(useAssetsStore().getAssets).mockReturnValue([])

      const { mockNode } = setupCloudAssetWidget({
        // Note: no options array provided
        default: 'fallback.safetensors',
      })

      expect(getWidgetDefault(mockNode)).toBe(PLACEHOLDER)
    })

    it('should fallback to placeholder when cloud assets not loaded', () => {
      vi.mocked(useAssetsStore().getAssets).mockReturnValue([])

      const { mockNode } = setupCloudAssetWidget({
        options: ['local_model.safetensors'],
      })

      expect(getWidgetDefault(mockNode)).toBe(PLACEHOLDER)
    })
  })

  it('should show Select model when asset widget has undefined current value', () => {
    mockDistributionState.isCloud = true
    vi.mocked(assetService.shouldUseWidgetAssetPicker).mockReturnValue(true)

    const constructor = useComboWidget()
    const mockWidget = createMockWidget({
      type: 'asset',
      name: 'ckpt_name',
      value: 'Select model',
    })
    const mockNode = createMockNode('CheckpointLoaderSimple')
    vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
    const inputSpec = createMockInputSpec({
      name: 'ckpt_name',
      // Note: no default, no options, not remote - getDefaultValue returns undefined
    })

    const widget = constructor(mockNode, inputSpec)

    expect(mockNode.addWidget).toHaveBeenCalledWith(
      'asset',
      'ckpt_name',
      'Select model', // Should fallback to this instead of undefined
      expect.any(Function),
      expect.any(Object),
    )
    expect(widget).toBe(mockWidget)
  })

  describe('cloud input asset mapping', () => {
    const cloudInputScenarios = [
      {
        nodeClass: 'LoadImage',
        inputName: 'image',
        assetName: 'cloud-image.png',
        assetHash: 'cloud-image-hash.png',
        serverOption: 'server-only-image.png',
      },
      {
        nodeClass: 'LoadVideo',
        inputName: 'file',
        assetName: 'cloud-video.mp4',
        assetHash: 'cloud-video-hash.mp4',
        serverOption: 'server-only-video.mp4',
      },
      {
        nodeClass: 'LoadAudio',
        inputName: 'audio',
        assetName: 'cloud-audio.wav',
        assetHash: 'cloud-audio-hash.wav',
        serverOption: 'server-only-audio.wav',
      },
    ] as const

    function setupCloudInputMappingWidget(
      scenario: (typeof cloudInputScenarios)[number],
      inputSpecOverrides: Partial<InputSpec> = {},
      inputAssets: AssetItem[] = [],
    ) {
      mockDistributionState.isCloud = true
      useAssetsStore().inputAssets.items = inputAssets

      const constructor = useComboWidget()
      const mockNode = createMockNode(scenario.nodeClass)
      const inputSpec = createMockInputSpec({
        name: scenario.inputName,
        ...inputSpecOverrides,
      })

      const widget = constructor(mockNode, inputSpec)
      return { mockNode, widget }
    }

    function getInputWidgetDefault(
      mockNode: ReturnType<typeof createMockNode>,
    ) {
      return vi.mocked(mockNode.addWidget).mock.calls[0]?.[2]
    }

    function getInputWidgetOptions(
      mockNode: ReturnType<typeof createMockNode>,
    ) {
      const options = vi.mocked(mockNode.addWidget).mock.calls[0]?.[4]

      if (typeof options !== 'object') {
        throw new Error('Expected options to be an object')
      }

      return options
    }

    function getInputWidgetValues(mockNode: ReturnType<typeof createMockNode>) {
      const options = getInputWidgetOptions(mockNode)

      if (!('values' in options)) {
        throw new Error('Expected options to have values property')
      }

      return options.values
    }

    it.for(cloudInputScenarios)(
      'should use an empty default for $nodeClass when only server combo options exist',
      (scenario) => {
        const { mockNode, widget } = setupCloudInputMappingWidget(scenario, {
          options: [scenario.serverOption],
        })

        expect(getInputWidgetDefault(mockNode)).toBe('')
        expect(widget.value).toBe('')
      },
    )

    it.for(cloudInputScenarios)(
      'should use first matching cloud input asset for $nodeClass instead of server combo options',
      (scenario) => {
        const { mockNode, widget } = setupCloudInputMappingWidget(
          scenario,
          { options: [scenario.serverOption] },
          [
            createMockAssetItem({
              name: scenario.assetName,
              hash: scenario.assetHash,
            }),
          ],
        )

        expect(getInputWidgetDefault(mockNode)).toBe(scenario.assetHash)
        expect(widget.value).toBe(scenario.assetHash)
      },
    )

    it.for(cloudInputScenarios)(
      'should use an empty default for $nodeClass when inputSpec.default is not in cloud input assets',
      (scenario) => {
        const { mockNode, widget } = setupCloudInputMappingWidget(scenario, {
          default: scenario.serverOption,
        })

        expect(getInputWidgetDefault(mockNode)).toBe('')
        expect(widget.value).toBe('')
      },
    )

    it.for(cloudInputScenarios)(
      'should fallback to first matching cloud input asset for $nodeClass when inputSpec.default is not in assets',
      (scenario) => {
        const { mockNode, widget } = setupCloudInputMappingWidget(
          scenario,
          { default: scenario.serverOption },
          [
            createMockAssetItem({
              name: scenario.assetName,
              hash: scenario.assetHash,
            }),
          ],
        )

        expect(getInputWidgetDefault(mockNode)).toBe(scenario.assetHash)
        expect(widget.value).toBe(scenario.assetHash)
      },
    )

    it.for(cloudInputScenarios)(
      'should prefer inputSpec.default for $nodeClass when it matches a cloud input asset hash',
      (scenario) => {
        const fallbackHash = `fallback-${scenario.assetHash}`
        const { mockNode, widget } = setupCloudInputMappingWidget(
          scenario,
          { default: scenario.assetHash },
          [
            createMockAssetItem({
              name: `fallback-${scenario.assetName}`,
              hash: fallbackHash,
            }),
            createMockAssetItem({
              name: scenario.assetName,
              hash: scenario.assetHash,
            }),
          ],
        )

        expect(getInputWidgetDefault(mockNode)).toBe(scenario.assetHash)
        expect(widget.value).toBe(scenario.assetHash)
      },
    )

    it.for(cloudInputScenarios)(
      'should prefer inputSpec.default for $nodeClass when it matches a cloud input asset name',
      (scenario) => {
        const fallbackHash = `fallback-${scenario.assetHash}`
        const { mockNode, widget } = setupCloudInputMappingWidget(
          scenario,
          { default: scenario.assetName },
          [
            createMockAssetItem({
              name: `fallback-${scenario.assetName}`,
              hash: fallbackHash,
            }),
            createMockAssetItem({
              name: scenario.assetName,
              hash: scenario.assetHash,
            }),
          ],
        )

        expect(getInputWidgetDefault(mockNode)).toBe(scenario.assetHash)
        expect(widget.value).toBe(scenario.assetHash)
      },
    )

    it.for(cloudInputScenarios)(
      'should prefer a hash match over an earlier name match for $nodeClass',
      (scenario) => {
        const nameMatchHash = `name-match-${scenario.assetHash}`
        const { mockNode, widget } = setupCloudInputMappingWidget(
          scenario,
          { default: scenario.assetHash },
          [
            createMockAssetItem({
              name: scenario.assetHash,
              hash: nameMatchHash,
            }),
            createMockAssetItem({
              name: scenario.assetName,
              hash: scenario.assetHash,
            }),
          ],
        )

        expect(getInputWidgetDefault(mockNode)).toBe(scenario.assetHash)
        expect(widget.value).toBe(scenario.assetHash)
      },
    )

    it.for(cloudInputScenarios)(
      'should create combo widget options for $nodeClass using cloud input values',
      (scenario) => {
        const { mockNode, widget } = setupCloudInputMappingWidget(scenario, {
          options: [scenario.serverOption],
        })

        expect(mockNode.addWidget).toHaveBeenCalledWith(
          'combo',
          scenario.inputName,
          '',
          expect.any(Function),
          expect.objectContaining({
            values: [],
            getOptionLabel: expect.any(Function),
          }),
        )
        expect(widget.type).toBe('combo')
      },
    )

    it.for(cloudInputScenarios)(
      'should expose only matching cloud input asset values for $nodeClass',
      (scenario) => {
        const { mockNode } = setupCloudInputMappingWidget(
          scenario,
          { options: [scenario.serverOption] },
          [
            createMockAssetItem({
              name: 'wrong-kind.txt',
              hash: 'wrong-kind.txt',
            }),
            createMockAssetItem({
              name: scenario.assetName,
              hash: scenario.assetHash,
            }),
            createMockAssetItem({
              name: `second-${scenario.assetName}`,
              hash: `second-${scenario.assetHash}`,
            }),
          ],
        )

        const values = getInputWidgetValues(mockNode)
        expect(values).toEqual([
          scenario.assetHash,
          `second-${scenario.assetHash}`,
        ])
        expect(values).toContain(getInputWidgetDefault(mockNode))
      },
    )

    it.for(cloudInputScenarios)(
      'should ignore cloud input assets without hashes for $nodeClass',
      (scenario) => {
        const { mockNode, widget } = setupCloudInputMappingWidget(
          scenario,
          { default: scenario.assetName },
          [
            createMockAssetItem({
              name: scenario.assetName,
              hash: '',
            }),
          ],
        )

        expect(getInputWidgetDefault(mockNode)).toBe('')
        expect(widget.value).toBe('')
        expect(getInputWidgetValues(mockNode)).toEqual([])
      },
    )

    it('should keep the original options object for cloud input mappings', () => {
      const scenario = cloudInputScenarios[0]

      const { mockNode, widget } = setupCloudInputMappingWidget(scenario, {
        options: [scenario.serverOption],
      })
      const addWidgetCall = vi.mocked(mockNode.addWidget).mock.calls[0]
      const options = addWidgetCall[4]

      expect(widget.options).toBe(options)
    })

    it("should format option labels using store's getInputName function", () => {
      const scenario = cloudInputScenarios[0]
      vi.mocked(useAssetsStore().getInputName).mockReturnValue(
        'Beautiful Sunset.png',
      )

      const { mockNode } = setupCloudInputMappingWidget(
        scenario,
        { options: [scenario.serverOption] },
        [
          createMockAssetItem({
            name: scenario.assetName,
            hash: scenario.assetHash,
          }),
        ],
      )
      const options = getInputWidgetOptions(mockNode)

      assert(
        'getOptionLabel' in options,
        'Expected options to have getOptionLabel property',
      )

      assert(
        typeof options.getOptionLabel === 'function',
        'Expected getOptionLabel to be a function',
      )

      const result = options.getOptionLabel(scenario.assetHash)
      expect(useAssetsStore().getInputName).toHaveBeenCalledWith(
        scenario.assetHash,
      )
      expect(result).toBe('Beautiful Sunset.png')
    })

    it('should add control widgets for cloud input mappings when requested', () => {
      const scenario = cloudInputScenarios[0]

      const { mockNode, widget } = setupCloudInputMappingWidget(
        scenario,
        { control_after_generate: true },
        [
          createMockAssetItem({
            name: scenario.assetName,
            hash: scenario.assetHash,
          }),
        ],
      )

      expect(addValueControlWidgets).toHaveBeenCalledWith(
        mockNode,
        widget,
        'randomize',
        undefined,
        [
          'COMBO',
          {
            control_after_generate: true,
            name: scenario.inputName,
            type: 'COMBO',
          },
        ],
      )
    })

    it('should create normal combo widget for non-input nodes in cloud', () => {
      const scenario = cloudInputScenarios[0]
      mockDistributionState.isCloud = true

      const constructor = useComboWidget()
      const mockWidget = createMockWidget()
      const mockNode = createMockNode('SomeOtherNode')
      vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
      const inputSpec = createMockInputSpec({
        name: 'option',
        options: [scenario.assetHash, 'other-option'],
      })

      const widget = constructor(mockNode, inputSpec)

      expect(mockNode.addWidget).toHaveBeenCalledWith(
        'combo',
        'option',
        scenario.assetHash,
        expect.any(Function),
        { values: [scenario.assetHash, 'other-option'] },
      )
      expect(widget).toBe(mockWidget)
    })

    it('should create normal combo widget for LoadImage in OSS', () => {
      const scenario = cloudInputScenarios[0]
      mockDistributionState.isCloud = false

      const constructor = useComboWidget()
      const mockWidget = createMockWidget()
      const mockNode = createMockNode('LoadImage')
      vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
      const inputSpec = createMockInputSpec({
        name: 'image',
        options: [scenario.assetHash, 'other-option'],
      })

      const widget = constructor(mockNode, inputSpec)

      expect(mockNode.addWidget).toHaveBeenCalledWith(
        'combo',
        'image',
        scenario.assetHash,
        expect.any(Function),
        {
          values: [scenario.assetHash, 'other-option'],
        },
      )
      expect(widget).toBe(mockWidget)
    })

    it('should trigger lazy load for cloud input nodes', () => {
      const scenario = cloudInputScenarios[0]
      mockDistributionState.isCloud = true
      useAssetsStore().inputAssets.items = []
      useAssetsStore().inputAssets.isLoading = false
      useAssetsStore().inputAssets.hasMore = true

      const constructor = useComboWidget()
      const mockWidget = createMockWidget({ type: 'combo' })
      const mockNode = createMockNode('LoadImage')
      vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
      const inputSpec = createMockInputSpec({
        name: 'image',
        options: [scenario.assetHash],
      })

      constructor(mockNode, inputSpec)

      expect(useAssetsStore().inputAssets.loadMore).toHaveBeenCalledTimes(1)
    })

    it('should stop lazy loading when pagination cannot advance', async () => {
      const scenario = cloudInputScenarios[0]
      mockDistributionState.isCloud = true
      useAssetsStore().inputAssets.items = []
      useAssetsStore().inputAssets.isLoading = false
      useAssetsStore().inputAssets.hasMore = true
      const loadMore = vi.mocked(useAssetsStore().inputAssets.loadMore)
      loadMore.mockResolvedValueOnce(false).mockImplementationOnce(async () => {
        useAssetsStore().inputAssets.hasMore = false
        return true
      })

      const constructor = useComboWidget()
      const mockNode = createMockNode('LoadImage')
      const inputSpec = createMockInputSpec({
        name: 'image',
        options: [scenario.assetHash],
      })

      constructor(mockNode, inputSpec)
      await loadMore.mock.results[0]?.value
      await Promise.resolve()

      expect(loadMore).toHaveBeenCalledTimes(1)
    })

    it('should keep empty cloud input value after lazy-loaded inputs resolve a default', async () => {
      const scenario = cloudInputScenarios[0]
      mockDistributionState.isCloud = true
      await nextTick()
      useAssetsStore().inputAssets.items = []
      useAssetsStore().inputAssets.isLoading = false
      useAssetsStore().inputAssets.hasMore = true
      vi.spyOn(useAssetsStore().inputAssets, 'loadMore').mockImplementationOnce(
        async () => {
          useAssetsStore().inputAssets.items = [
            createMockAssetItem({
              name: scenario.assetName,
              hash: scenario.assetHash,
            }),
          ]
          useAssetsStore().inputAssets.hasMore = false
          return true
        },
      )

      const constructor = useComboWidget()
      const mockNode = createMockNode(scenario.nodeClass)
      const inputSpec = createMockInputSpec({
        name: scenario.inputName,
        default: scenario.assetName,
      })

      const widget = constructor(mockNode, inputSpec)

      expect(useAssetsStore().inputAssets.loadMore).toHaveBeenCalledTimes(1)
      expect(getInputWidgetDefault(mockNode)).toBe('')
      expect(widget.value).toBe('')

      await vi.mocked(useAssetsStore().inputAssets.loadMore).mock.results[0]
        ?.value

      expect(getInputWidgetValues(mockNode)).toEqual([scenario.assetHash])
      expect(widget.value).toBe('')
    })

    it('should not trigger lazy load if assets already loaded', () => {
      const scenario = cloudInputScenarios[0]
      mockDistributionState.isCloud = true
      useAssetsStore().inputAssets.items = [
        createMockAssetItem({
          id: 'asset-123',
          name: scenario.assetName,
          hash: scenario.assetHash,
        }),
      ]
      useAssetsStore().inputAssets.isLoading = false

      const constructor = useComboWidget()
      const mockWidget = createMockWidget({ type: 'combo' })
      const mockNode = createMockNode('LoadImage')
      vi.mocked(mockNode.addWidget).mockReturnValue(mockWidget)
      const inputSpec = createMockInputSpec({
        name: 'image',
        options: [scenario.assetHash],
      })

      constructor(mockNode, inputSpec)

      expect(useAssetsStore().inputAssets.loadMore).not.toHaveBeenCalled()
    })
  })
})
