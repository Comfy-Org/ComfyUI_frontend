import type { NodeReplacement, NodeReplacementResponse } from './types'

import type {
  ComfyInputsSpec,
  ComfyNodeDef as ComfyNodeDefV1,
  InputSpec as InputSpecV1
} from '@comfyorg/object-info-parser'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import { computed } from 'vue'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { LGraph, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { isComboWidget } from '@/lib/litegraph/src/widgets/widgetMap'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { useLitegraphService } from '@/services/litegraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWidgetStore } from '@/stores/widgetStore'
import { addToComboValues } from '@/utils/litegraphUtil'
import { fetchNodeReplacements } from './nodeReplacementService'
import { useNodeReplacementStore } from './nodeReplacementStore'

vi.mock(import('./nodeReplacementService'), () => ({
  fetchNodeReplacements: vi.fn()
}))

vi.mock(import('@/scripts/api'))

function createStore(settingEnabled = true, serverFeatureEnabled = true) {
  useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] =
    settingEnabled
  vi.mocked(useSettingStore().load).mockResolvedValue(undefined)
  vi.mocked(api.getServerFeature).mockImplementation(
    (flag: string, defaultValue?: unknown) => {
      if (flag === ServerFeatureFlag.NODE_REPLACEMENTS) {
        return serverFeatureEnabled
      }
      return defaultValue
    }
  )
  return useNodeReplacementStore()
}

function booleanDef(name: string, python_module: string, output = ['BOOLEAN']) {
  return new ComfyNodeDefImpl({
    name,
    display_name: name,
    description: '',
    category: 'utils',
    python_module,
    input: {},
    output,
    output_is_list: output.map(() => false),
    output_name: output,
    output_node: false
  })
}

function installBooleanFixture(source: string, target: string) {
  class SourceNode extends LGraphNode {
    static override nodeData = booleanDef('BooleanBasic', source)

    constructor() {
      super('BooleanBasic')
      this.serialize_widgets = true
      this.addOutput('BOOLEAN', 'BOOLEAN')
      this.addWidget('toggle', 'boolean', false, () => {})
    }
  }
  class TargetNode extends LGraphNode {
    static override nodeData = booleanDef('PrimitiveBoolean', target)
  }
  LiteGraph.registerNodeType('BooleanBasic', SourceNode)
  LiteGraph.registerNodeType('PrimitiveBoolean', TargetNode)
  useNodeDefStore().updateNodeDefs([SourceNode.nodeData, TargetNode.nodeData])
  const node = LiteGraph.createNode('BooleanBasic')
  assert.exists(node)
  new LGraph().add(node)
  node.properties.cnr_id = 'controlaltai-nodes'
  return node
}

const compatibility: NodeReplacement = {
  new_node_id: 'mxSlider (Compat)',
  old_node_id: 'mxSlider',
  old_widget_ids: null,
  input_mapping: null,
  output_mapping: null,
  old_pack: 'comfyui-mxtoolkit',
  kind: 'compatibility'
}

describe('useNodeReplacementStore', () => {
  let store: ReturnType<typeof useNodeReplacementStore>

  beforeEach(() => {
    store = createStore()
  })

  it('should initialize with empty replacements', () => {
    expect(store.replacements).toEqual({})
    expect(store.isLoaded).toBe(false)
  })

  it.for([
    [
      'custom_nodes.ControlAltAI-Nodes@1.0.0',
      'comfy_extras.nodes_primitive',
      true
    ],
    ['custom_nodes.lookalike', 'comfy_extras.nodes_primitive', false],
    ['custom_nodes.ControlAltAI-Nodes', 'custom_nodes.lookalike', false]
  ] as const)(
    'offers installed swaps only for the expected live modules (%s, %s)',
    ([source, target, eligible]) => {
      const node = installBooleanFixture(source, target)
      expect(store.getInstalledNodeReplacement(node)?.new_node_id).toBe(
        eligible ? 'PrimitiveBoolean' : undefined
      )
    }
  )

  it.for([
    {
      reloaded: 'unchanged',
      kept: ['BooleanBasic', 'PrimitiveBoolean'],
      expected: 'PrimitiveBoolean'
    },
    {
      reloaded: 'without the core equivalent',
      kept: ['BooleanBasic'],
      expected: undefined
    }
  ])(
    'follows the node definitions for an installed swap when they are reloaded $reloaded',
    ({ kept, expected }) => {
      const node = installBooleanFixture(
        'custom_nodes.ControlAltAI-Nodes',
        'comfy_extras.nodes_primitive'
      )
      const nodeDefStore = useNodeDefStore()
      const definitions = nodeDefStore.nodeDefs.filter(({ name }) =>
        kept.includes(name)
      )
      LiteGraph.registered_node_types[node.type] = class extends LGraphNode {}
      nodeDefStore.updateNodeDefs(definitions)

      expect(store.getInstalledNodeReplacement(node)?.new_node_id).toBe(
        expected
      )
    }
  )

  it('offers no installed swap, without serializing the node, once its definition is reloaded with slots it was not built with', () => {
    const node = installBooleanFixture(
      'custom_nodes.ControlAltAI-Nodes',
      'comfy_extras.nodes_primitive'
    )
    const nodeDefStore = useNodeDefStore()
    nodeDefStore.updateNodeDefs([
      booleanDef('BooleanBasic', 'custom_nodes.ControlAltAI-Nodes', [
        'BOOLEAN',
        'STRING'
      ]),
      ...nodeDefStore.nodeDefs.filter(({ name }) => name === 'PrimitiveBoolean')
    ])
    node.onSerialize = vi.fn()

    expect(store.getInstalledNodeReplacement(node)).toBeNull()
    expect(node.onSerialize).not.toHaveBeenCalled()
  })

  it('omits the replacement and reports a custom serializer failure', () => {
    const node = installBooleanFixture(
      'custom_nodes.ControlAltAI-Nodes',
      'comfy_extras.nodes_primitive'
    )
    const error = new Error('Custom node serialization failed')
    node.onSerialize = () => {
      throw error
    }

    expect(store.getInstalledNodeReplacement(node)).toBeNull()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
      surface: 'graph',
      errorType: 'failure_serializing_installed_node_for_replacement'
    })
  })

  it('offers a known missing-node rule without a server feature, but not for another pack', () => {
    const store = createStore(true, false)
    const node = {
      type: 'BooleanBasic',
      properties: { cnr_id: 'controlaltai-nodes' },
      outputs: [{ type: 'BOOLEAN' }],
      widgets_values_named: { boolean: false },
      widgets_values: [true]
    }
    expect(store.getMissingNodeReplacement(node)).toBeNull()
    LiteGraph.registerNodeType('PrimitiveBoolean', class extends LGraphNode {})
    try {
      expect(store.getMissingNodeReplacement(node)).toMatchObject({
        new_node_id: 'PrimitiveBoolean',
        input_mapping: [{ old_id: 'boolean', new_id: 'value' }]
      })
      expect(
        store.getMissingNodeReplacement({
          ...node,
          properties: { cnr_id: 'other-pack' }
        })
      ).toBeNull()
      expect(
        store.getMissingNodeReplacement({
          ...node,
          outputs: [...node.outputs, { type: 'STRING' }]
        })
      ).toBeNull()
      const server = {
        old_node_id: node.type,
        new_node_id: 'ServerBoolean',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null
      }
      store.replacements = { [node.type]: [server] }
      expect(store.getMissingNodeReplacement(node)).toEqual(server)
    } finally {
      LiteGraph.unregisterNodeType('PrimitiveBoolean')
    }
  })

  describe('getReplacementForMissing', () => {
    it('should return first replacement for existing node type', () => {
      store.replacements = {
        OldNode: [
          {
            new_node_id: 'NewNodeA',
            old_node_id: 'OldNode',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null
          },
          {
            new_node_id: 'NewNodeB',
            old_node_id: 'OldNode',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null
          }
        ]
      }

      const result = store.getReplacementForMissing('OldNode', undefined, {
        widgetsValues: []
      })

      expect(result?.new_node_id).toBe('NewNodeA')
    })

    it('should return null for non-existing node type', () => {
      store.replacements = {
        OldNode: [
          {
            new_node_id: 'NewNode',
            old_node_id: 'OldNode',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null
          }
        ]
      }

      const result = store.getReplacementForMissing(
        'NonExistentNode',
        undefined,
        { widgetsValues: [] }
      )

      expect(result).toBeNull()
    })

    it.for(['constructor', 'toString'])(
      'should return null for a type named like an object method (%s)',
      (nodeType) => {
        store.replacements = {}

        expect(
          store.getReplacementForMissing(nodeType, undefined, {
            widgetsValues: []
          })
        ).toBeNull()
      }
    )

    it('should return null for empty replacement array', () => {
      store.replacements = {
        OldNode: []
      }

      const result = store.getReplacementForMissing('OldNode', undefined, {
        widgetsValues: []
      })

      expect(result).toBeNull()
    })

    it('should return null when feature is disabled', () => {
      store = createStore(false)
      store.replacements = {
        OldNode: [
          {
            new_node_id: 'NewNode',
            old_node_id: 'OldNode',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null
          }
        ]
      }

      const result = store.getReplacementForMissing('OldNode', undefined, {
        widgetsValues: []
      })

      expect(result).toBeNull()
    })

    it.for([
      {
        name: 'the entry for the saved pack',
        cnrId: 'pack-b',
        widgetValues: ['text'],
        expected: 'FromPackB'
      },
      {
        name: 'the entry for the saved pack written in another case',
        cnrId: 'Pack-B',
        widgetValues: ['text'],
        expected: 'FromPackB'
      },
      {
        name: 'nothing for a pack without an entry',
        cnrId: 'comfy-core',
        widgetValues: ['text'],
        expected: null
      },
      {
        name: 'nothing for a node without a pack when two packs have entries',
        cnrId: undefined,
        widgetValues: ['text'],
        expected: null
      }
    ])('selects $name', ({ cnrId, widgetValues, expected }) => {
      store.replacements = {
        StringConstant: [
          {
            new_node_id: 'FromPackA',
            old_node_id: 'StringConstant',
            old_widget_ids: ['string'],
            input_mapping: [{ new_id: 'value', old_id: 'string' }],
            output_mapping: null,
            old_pack: 'pack-a',
            kind: 'equivalent'
          },
          {
            new_node_id: 'FromPackB',
            old_node_id: 'StringConstant',
            old_widget_ids: ['string'],
            input_mapping: [{ new_id: 'value', old_id: 'string' }],
            output_mapping: null,
            old_pack: 'Pack-B',
            kind: 'equivalent'
          }
        ]
      }

      const result = store.getReplacementForMissing('StringConstant', cnrId, {
        widgetsValues: widgetValues
      })

      expect(result?.new_node_id ?? null).toBe(expected)
    })

    it.for([
      {
        name: 'matching widget count',
        oldWidgetIds: ['string'],
        widgetValues: ['text'],
        matches: true
      },
      {
        name: 'extra widget values',
        oldWidgetIds: ['string'],
        widgetValues: ['text', true],
        matches: false
      },
      {
        name: 'named widget values',
        oldWidgetIds: ['string'],
        widgetValues: { string: 'text' },
        matches: false
      },
      {
        name: 'no saved widget values for a widgetless entry',
        oldWidgetIds: null,
        widgetValues: undefined,
        matches: true
      },
      {
        name: 'no saved widget values for an entry with widgets',
        oldWidgetIds: ['string'],
        widgetValues: undefined,
        matches: false
      }
    ])(
      'applies the only pack entry to a node without a pack given $name: $matches',
      ({ oldWidgetIds, widgetValues, matches }) => {
        store.replacements = {
          StringConstant: [
            {
              new_node_id: 'PrimitiveString',
              old_node_id: 'StringConstant',
              old_widget_ids: oldWidgetIds,
              input_mapping: [{ new_id: 'value', old_id: 'string' }],
              output_mapping: null,
              old_pack: 'comfyui-kjnodes',
              kind: 'equivalent'
            }
          ]
        }

        const result = store.getReplacementForMissing(
          'StringConstant',
          undefined,
          { widgetsValues: widgetValues }
        )

        expect(result !== null).toBe(matches)
      }
    )

    it('applies the first entry to a node without a pack when every entry names one pack', () => {
      const fromKjNodes = (newNodeId: string): NodeReplacement => ({
        new_node_id: newNodeId,
        old_node_id: 'StringConstant',
        old_widget_ids: ['string'],
        input_mapping: [{ new_id: 'value', old_id: 'string' }],
        output_mapping: null,
        old_pack: 'comfyui-kjnodes',
        kind: 'equivalent'
      })
      store.replacements = {
        StringConstant: [
          fromKjNodes('PrimitiveString'),
          { ...fromKjNodes('Other'), old_pack: 'ComfyUI-KJNodes' }
        ]
      }

      const result = store.getReplacementForMissing(
        'StringConstant',
        undefined,
        { widgetsValues: ['text'] }
      )

      expect(result?.new_node_id).toBe('PrimitiveString')
    })

    it.for([
      {
        name: 'its widgets, one linked, without the control value',
        inputs: { seed: 5, text: ['2', 0], image: ['3', 0] },
        matches: true
      },
      {
        name: 'a widget the entry does not name',
        inputs: { seed: 5, text: 'x', denoise: 1 },
        matches: false
      },
      {
        name: 'a widget the entry names missing',
        inputs: { text: 'x' },
        matches: false
      }
    ])(
      'applies the only pack entry to an API node without a pack given $name: $matches',
      ({ inputs, matches }) => {
        store.replacements = {
          SeededText: [
            {
              new_node_id: 'CoreSeededText',
              old_node_id: 'SeededText',
              old_widget_ids: ['seed', 'control_after_generate', 'text'],
              input_mapping: null,
              output_mapping: null,
              old_pack: 'some-pack',
              kind: 'equivalent'
            }
          ]
        }

        const result = store.getReplacementForMissing('SeededText', undefined, {
          apiInputs: inputs
        })

        expect(result !== null).toBe(matches)
      }
    )
  })

  describe('getReplacementForInstalled', () => {
    it.for([
      {
        name: 'core',
        pythonModule: 'comfy_extras.nodes_primitive',
        expected: null
      },
      {
        name: 'another pack',
        pythonModule: 'custom_nodes.ComfyUI-Other',
        expected: null
      },
      {
        name: 'the entry pack, cloned under a mixed-case directory',
        pythonModule: 'custom_nodes.ComfyUI-Extended',
        expected: 'PrimitiveBooleanCore'
      },
      {
        name: 'the entry pack, installed from the registry with a version',
        pythonModule: 'custom_nodes.comfyui-extended@1_2_0',
        expected: 'PrimitiveBooleanCore'
      }
    ])(
      'applies a pack entry to a node defined by $name: $expected',
      ({ pythonModule, expected }) => {
        store.replacements = {
          PrimitiveBoolean: [
            {
              new_node_id: 'PrimitiveBooleanCore',
              old_node_id: 'PrimitiveBoolean',
              old_widget_ids: ['value'],
              input_mapping: [{ new_id: 'value', old_id: 'value' }],
              output_mapping: null,
              old_pack: 'comfyui-extended',
              kind: 'equivalent'
            }
          ]
        }

        const result = store.getReplacementForInstalled(
          'PrimitiveBoolean',
          pythonModule
        )

        expect(result?.new_node_id ?? null).toBe(expected)
      }
    )

    it('applies an entry without a pack to a core node', () => {
      store.replacements = {
        ImageBatch: [
          {
            new_node_id: 'BatchImagesNode',
            old_node_id: 'ImageBatch',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null
          }
        ]
      }

      const result = store.getReplacementForInstalled('ImageBatch', 'nodes')

      expect(result?.new_node_id).toBe('BatchImagesNode')
    })
  })

  describe('pack swaps', () => {
    it.for(['unknown', 'deprecated', 'equivalent'] as const)(
      'offers the %s entry instead of the compatibility entry for a missing or installed node',
      (kind) => {
        const other: NodeReplacement = {
          ...compatibility,
          new_node_id: 'CoreNode',
          kind
        }
        store.replacements = { mxSlider: [compatibility, other] }

        expect(
          store.getReplacementForMissing('mxSlider', 'comfyui-mxtoolkit', {
            widgetsValues: []
          })
        ).toEqual(other)
        expect(
          store.getReplacementForInstalled(
            'mxSlider',
            'custom_nodes.ComfyUI-mxToolkit'
          )
        ).toEqual(other)
      }
    )

    it('offers nothing for a node whose only entry is a compatibility entry', () => {
      store.replacements = { mxSlider: [compatibility] }

      expect(
        store.getReplacementForMissing('mxSlider', undefined, {
          widgetsValues: []
        })
      ).toBeNull()
      expect(store.hasReplacement('mxSlider')).toBe(false)
    })
  })

  describe('getMissingNodePack', () => {
    beforeEach(() => {
      store.replacements = {
        mxSlider: [compatibility],
        OldNode: [
          {
            ...compatibility,
            old_node_id: 'OldNode',
            new_node_id: 'NewNode',
            old_pack: 'old-pack',
            kind: 'deprecated'
          }
        ]
      }
    })

    it.for([
      {
        name: 'a stand-in needs its original pack',
        type: 'mxSlider (Compat)',
        savedPack: 'comfycompatibilitynodes',
        expected: 'comfyui-mxtoolkit'
      },
      {
        name: 'an original needs the pack it was saved from',
        type: 'mxSlider',
        savedPack: 'comfyui-mxtoolkit',
        expected: 'comfyui-mxtoolkit'
      },
      {
        name: 'the new node of a deprecated entry needs the pack it was saved from',
        type: 'NewNode',
        savedPack: 'new-pack',
        expected: 'new-pack'
      }
    ])('$name', ({ type, savedPack, expected }) => {
      expect(store.getMissingNodePack(type, savedPack)).toBe(expected)
    })
  })

  describe('hasReplacement', () => {
    it('should return true when replacement exists', () => {
      store.replacements = {
        OldNode: [
          {
            new_node_id: 'NewNode',
            old_node_id: 'OldNode',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null
          }
        ]
      }

      expect(store.hasReplacement('OldNode')).toBe(true)
    })

    it('should return false when node type does not exist', () => {
      store.replacements = {}

      expect(store.hasReplacement('NonExistentNode')).toBe(false)
    })

    it('should return false when replacement array is empty', () => {
      store.replacements = {
        OldNode: []
      }

      expect(store.hasReplacement('OldNode')).toBe(false)
    })

    it('should return false when feature is disabled', () => {
      store = createStore(false)
      store.replacements = {
        OldNode: [
          {
            new_node_id: 'NewNode',
            old_node_id: 'OldNode',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null
          }
        ]
      }

      expect(store.hasReplacement('OldNode')).toBe(false)
    })
  })

  describe('isEnabled', () => {
    it('should return true when setting is enabled', () => {
      expect(store.isEnabled).toBe(true)
    })

    it('should return false when setting is disabled', () => {
      store = createStore(false)
      expect(store.isEnabled).toBe(false)
    })
  })

  describe('load', () => {
    const mockReplacements: NodeReplacementResponse = {
      OldNode: [
        {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null
        }
      ]
    }

    it('should fetch and assign replacements on successful load', async () => {
      vi.mocked(fetchNodeReplacements).mockResolvedValue(mockReplacements)
      store = createStore()

      await store.load()

      expect(fetchNodeReplacements).toHaveBeenCalledOnce()
      expect(store.replacements).toEqual(mockReplacements)
      expect(store.isLoaded).toBe(true)
    })

    it('reports a failed fetch without throwing', async () => {
      const error = new Error('Network error')
      vi.mocked(fetchNodeReplacements).mockRejectedValue(error)
      store = createStore()

      await expect(store.load()).resolves.toBeUndefined()

      expect(reportError).toHaveBeenCalledWith(error, {
        surface: 'platform',
        errorType: 'failure_loading_node_replacements'
      })
      expect(store.isLoaded).toBe(false)
    })

    it('keeps the loaded replacements and reports a failed refetch', async () => {
      const error = new Error('Network error')
      vi.mocked(fetchNodeReplacements)
        .mockResolvedValueOnce(mockReplacements)
        .mockRejectedValueOnce(error)
      store = createStore()
      await store.load()

      await expect(store.reload()).resolves.toBeUndefined()

      expect(reportError).toHaveBeenCalledWith(error, {
        surface: 'platform',
        errorType: 'failure_loading_node_replacements'
      })
      expect(store.replacements).toEqual(mockReplacements)
    })

    it('should not fetch when setting is disabled', async () => {
      vi.mocked(fetchNodeReplacements).mockResolvedValue({})
      store = createStore(false)

      await store.load()

      expect(fetchNodeReplacements).not.toHaveBeenCalled()
      expect(store.isLoaded).toBe(false)
    })

    it('should not fetch when server feature flag is disabled', async () => {
      vi.mocked(fetchNodeReplacements).mockResolvedValue(mockReplacements)
      store = createStore(true, false)

      await store.load()

      expect(fetchNodeReplacements).not.toHaveBeenCalled()
      expect(store.isLoaded).toBe(false)
    })

    it('should not re-fetch when called twice', async () => {
      vi.mocked(fetchNodeReplacements).mockResolvedValue(mockReplacements)
      store = createStore()

      await store.load()
      await store.load()

      expect(fetchNodeReplacements).toHaveBeenCalledOnce()
    })
  })
})

function sliderSpec(
  name: string,
  python_module: string,
  {
    max = 10,
    output = ['FLOAT'],
    output_is_list = [false],
    output_name = ['FLOAT']
  } = {}
): ComfyNodeDefV1 {
  return {
    name,
    display_name: name,
    description: '',
    category: 'utils',
    python_module,
    input: { required: { value: ['FLOAT', { min: 0, max }] } },
    output,
    output_is_list,
    output_name,
    output_node: false
  }
}

function sliderDef(...args: Parameters<typeof sliderSpec>) {
  return new ComfyNodeDefImpl(sliderSpec(...args))
}

type RequiredInputs = NonNullable<ComfyInputsSpec['required']>

function dynamicCombo(files: string[], max: number): InputSpecV1 {
  return [
    'COMFY_DYNAMICCOMBO_V3',
    {
      options: [
        {
          key: 'file',
          inputs: {
            required: { file: [files], strength: ['FLOAT', { max }] }
          }
        }
      ]
    }
  ]
}

function compatTarget(options = {}) {
  return sliderDef(
    'mxSlider (Compat)',
    'custom_nodes.ComfyCompatibilityNodes',
    options
  )
}

function installPackSwapFixture({
  source = sliderDef('mxSlider', 'custom_nodes.ComfyUI-mxToolkit@0.9.92'),
  target = compatTarget(),
  registerTarget = true
} = {}) {
  class SourceNode extends LGraphNode {
    static override nodeData = source
  }
  LiteGraph.registered_node_types[source.name] = SourceNode
  onTestFinished(() => {
    delete LiteGraph.registered_node_types[source.name]
  })
  useNodeDefStore().updateNodeDefs(registerTarget ? [source, target] : [source])
  const node = new SourceNode(source.name, source.name)
  new LGraph().add(node)
  return node
}

const deprecated: NodeReplacement = {
  ...compatibility,
  new_node_id: 'PrimitiveFloat',
  old_pack: null,
  kind: 'deprecated'
}

function createPackSwapStore(
  replacements: NodeReplacementResponse = { mxSlider: [compatibility] }
) {
  const store = createStore()
  store.replacements = replacements
  return store
}

function loaderDef(
  name: string,
  python_module: string,
  input: ComfyInputsSpec
): ComfyNodeDefV1 {
  return {
    name,
    display_name: name,
    description: '',
    category: 'loaders',
    python_module,
    input,
    output: ['IMAGE'],
    output_is_list: [false],
    output_name: ['IMAGE'],
    output_node: false
  }
}

function loaderDefs(
  source: ComfyInputsSpec,
  target: ComfyInputsSpec = structuredClone(source)
) {
  return [
    loaderDef('VideoLoader', 'custom_nodes.video-pack', source),
    loaderDef(
      'VideoLoader (Compat)',
      'custom_nodes.ComfyCompatibilityNodes',
      target
    )
  ]
}

function installLoaderSwapFixture(
  source: ComfyInputsSpec,
  target?: ComfyInputsSpec
) {
  const [sourceDef, targetDef] = loaderDefs(source, target).map(
    (definition) => new ComfyNodeDefImpl(definition)
  )
  return installPackSwapFixture({ source: sourceDef, target: targetDef })
}

async function registerNodeDefs(definitions: ComfyNodeDefV1[]) {
  for (const definition of definitions) {
    await useLitegraphService().registerNodeDef(definition.name, definition)
    onTestFinished(() => {
      delete LiteGraph.registered_node_types[definition.name]
    })
  }
  useNodeDefStore().updateNodeDefs(definitions)
}

const loaderSwap: NodeReplacement = {
  ...compatibility,
  old_node_id: 'VideoLoader',
  new_node_id: 'VideoLoader (Compat)',
  old_pack: 'video-pack'
}

describe('pack swaps', () => {
  it('offers the compatible replacement for the installed pack’s node on Nodes 2.0', () => {
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    const store = createPackSwapStore()
    expect(store.getInstalledPackSwap(installPackSwapFixture())).toEqual(
      compatibility
    )
  })

  it.for([
    {
      reloaded: 'unchanged',
      definitions: [
        sliderDef('mxSlider', 'custom_nodes.ComfyUI-mxToolkit@0.9.92'),
        compatTarget()
      ],
      expected: compatibility
    },
    {
      reloaded: 'without the node’s definition',
      definitions: [compatTarget()],
      expected: null
    },
    {
      reloaded: 'with new widget options',
      definitions: [
        sliderDef('mxSlider', 'custom_nodes.ComfyUI-mxToolkit@0.9.92', {
          max: 5
        }),
        compatTarget({ max: 5 })
      ],
      expected: compatibility
    },
    {
      reloaded: 'with slots the node was not built with',
      definitions: [
        sliderDef('mxSlider', 'custom_nodes.ComfyUI-mxToolkit@0.9.92', {
          output: ['INT']
        }),
        compatTarget({ output: ['INT'] })
      ],
      expected: null
    }
  ])(
    'follows the node definitions when they are reloaded $reloaded',
    ({ definitions, expected }) => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      const store = createPackSwapStore()
      const node = installPackSwapFixture()
      const offer = computed(() => store.getInstalledPackSwap(node))
      expect(offer.value).toEqual(compatibility)

      LiteGraph.registered_node_types[node.type] = class extends LGraphNode {}
      useNodeDefStore().updateNodeDefs(definitions)

      expect(offer.value).toEqual(expected)
    }
  )

  it.for([
    {
      slots: 'the installed slots',
      output: ['FLOAT'],
      expected: compatibility
    },
    { slots: 'other slots', output: ['INT'], expected: null }
  ])(
    'compares the raw server definition a node’s class carries: built with $slots',
    ({ output, expected }) => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      const store = createPackSwapStore()
      installPackSwapFixture()
      const Override = Object.assign(class extends LGraphNode {}, {
        nodeData: sliderSpec(
          'mxSlider',
          'custom_nodes.ComfyUI-mxToolkit@0.9.92',
          { output }
        )
      })
      const node = new Override('mxSlider', 'mxSlider')
      new LGraph().add(node)

      expect(store.getInstalledPackSwap(node)).toEqual(expected)
    }
  )

  it('keeps the offer when a reload refreshes a file list', () => {
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    const store = createPackSwapStore({ VideoLoader: [loaderSwap] })
    const node = installLoaderSwapFixture({
      required: { video: [['a.mp4']] }
    })

    LiteGraph.registered_node_types[node.type] = class extends LGraphNode {}
    useNodeDefStore().updateNodeDefs(
      loaderDefs({ required: { video: [['a.mp4', 'b.mp4']] } })
    )

    expect(store.getInstalledPackSwap(node)).toEqual(loaderSwap)
  })

  it.for<{
    differing: string
    source: RequiredInputs
    target: RequiredInputs
    expected: NodeReplacement | null
  }>([
    {
      differing: 'a combo’s files',
      source: { file: [['a.mp4'], { default: 'a.mp4' }] },
      target: { file: [['a.mp4', 'b.mp4'], { default: 'a.mp4' }] },
      expected: loaderSwap
    },
    {
      differing: 'the options of a COMBO-typed input',
      source: { file: ['COMBO', { options: ['a.mp4'] }] },
      target: { file: ['COMBO', { options: ['b.mp4'] }] },
      expected: loaderSwap
    },
    {
      differing: 'whether a combo is written as a list or as COMBO',
      source: { file: [['a.mp4'], {}] },
      target: { file: ['COMBO', { options: ['a.mp4'] }] },
      expected: loaderSwap
    },
    {
      differing: 'a combo’s files inside a dynamic combo',
      source: { mode: dynamicCombo(['a.mp4'], 10) },
      target: { mode: dynamicCombo(['b.mp4'], 10) },
      expected: loaderSwap
    },
    {
      differing: 'a default a pack set at runtime',
      source: {
        file: [['a.mp4'], { default: 'b.mp4' }],
        value: ['FLOAT', { default: 2 }]
      },
      target: { file: [['a.mp4'], { default: 'a.mp4' }], value: ['FLOAT'] },
      expected: loaderSwap
    },
    {
      differing: 'the widget an input asks for',
      source: {
        color: ['COLOR', { default: '#fff', widgetType: 'MTB_COLOR' }]
      },
      target: { color: ['COLOR', { default: '#fff' }] },
      expected: loaderSwap
    },
    {
      differing: 'the type of an input that asks for the same widget',
      source: { color: ['COLOR', { widgetType: 'MTB_COLOR' }] },
      target: { color: ['STRING', { widgetType: 'MTB_COLOR' }] },
      expected: null
    },
    {
      differing: 'whether the input gets a widget',
      source: { value: ['*', { default: '0', widgetType: 'STRING' }] },
      target: { value: ['*', { default: '0' }] },
      expected: null
    },
    {
      differing: 'whether a combo uploads',
      source: { file: [['a.mp4'], { video_upload: true }] },
      target: { file: [['a.mp4'], {}] },
      expected: null
    },
    {
      differing: 'a number’s range inside a dynamic combo',
      source: { mode: dynamicCombo(['a.mp4'], 10) },
      target: { mode: dynamicCombo(['a.mp4'], 5) },
      expected: null
    }
  ])(
    'compares the installed and compatible inputs apart from combo files, defaults and which widget an input asks for: $differing',
    ({ source, target, expected }) => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      useWidgetStore().registerCustomWidgets({ MTB_COLOR: () => ({}) })
      const store = createPackSwapStore({ VideoLoader: [loaderSwap] })
      const node = installLoaderSwapFixture(
        { required: source },
        { required: target }
      )

      expect(store.getInstalledPackSwap(node)).toEqual(expected)
    }
  )

  it('keeps the offer when a file is uploaded into the node’s optional combo', async () => {
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    await registerNodeDefs(loaderDefs({ optional: { video: [['a.mp4'], {}] } }))
    const store = createPackSwapStore({ VideoLoader: [loaderSwap] })
    const node = LiteGraph.createNode('VideoLoader')
    assert(node, 'VideoLoader was not created')
    new LGraph().add(node)
    const video = node.widgets?.find((widget) => widget.name === 'video')
    assert(video && isComboWidget(video), 'VideoLoader has no video combo')
    expect(store.getInstalledPackSwap(node)).toEqual(loaderSwap)

    addToComboValues(video, 'uploaded.mp4')

    expect(store.getInstalledPackSwap(node)).toEqual(loaderSwap)
  })

  function installStandInFixture(
    original = sliderDef('mxSlider', 'custom_nodes.ComfyUI-mxToolkit@0.9.92'),
    standIn = compatTarget()
  ) {
    return installPackSwapFixture({ source: standIn, target: original })
  }

  const original: NodeReplacement = {
    ...compatibility,
    new_node_id: 'mxSlider',
    old_node_id: 'mxSlider (Compat)',
    old_pack: 'comfycompatibilitynodes'
  }

  it('offers the original back from the compatibility entry, on the classic canvas too', () => {
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
    const store = createPackSwapStore()
    const standIn = installStandInFixture()
    expect(store.getInstalledPackSwap(standIn)).toBeNull()
    expect(store.getInstalledOriginal(standIn)).toEqual(original)
  })

  it.for([
    {
      case: 'no compatibility entry names the stand-in',
      entries: { mxSlider: [deprecated] }
    },
    {
      case: 'the entry naming the stand-in is not a compatibility entry',
      entries: {
        mxSlider: [
          { ...compatibility, kind: 'equivalent' } satisfies NodeReplacement
        ]
      }
    },
    {
      case: 'the entry names no pack',
      entries: { mxSlider: [{ ...compatibility, old_pack: undefined }] }
    },
    {
      case: 'the original is a core node and the entry names no pack',
      entries: { mxSlider: [{ ...compatibility, old_pack: undefined }] },
      installed: sliderDef('mxSlider', 'comfy_extras.nodes_slider')
    },
    {
      case: 'the stand-in is a core node',
      standIn: sliderDef('mxSlider (Compat)', 'comfy_extras.nodes_slider')
    },
    {
      case: 'the node’s type is named like an object method',
      standIn: sliderDef('toString', 'custom_nodes.ComfyCompatibilityNodes')
    },
    {
      case: 'the stand-in is a missing-node placeholder',
      prepare: (node: LGraphNode) => {
        node.last_serialization = node.serialize()
      }
    },
    {
      case: 'the stand-in is not on a graph',
      prepare: (node: LGraphNode) => node.graph?.remove(node)
    },
    {
      case: 'the stand-in was built with other slots',
      prepare: () =>
        useNodeDefStore().updateNodeDefs([
          sliderDef('mxSlider', 'custom_nodes.ComfyUI-mxToolkit@0.9.92', {
            output: ['INT']
          }),
          compatTarget({ output: ['INT'] })
        ])
    },
    {
      case: 'the original comes from another pack',
      installed: sliderDef('mxSlider', 'custom_nodes.lookalike')
    },
    {
      case: 'the original’s inputs differ',
      installed: sliderDef('mxSlider', 'custom_nodes.ComfyUI-mxToolkit', {
        max: 5
      })
    },
    { case: 'node replacement is off', replacementsOn: false }
  ])(
    'offers no original when $case',
    ({ entries, installed, standIn, prepare, replacementsOn = true }) => {
      const store = createPackSwapStore(entries)
      useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] =
        replacementsOn
      const node = installStandInFixture(installed, standIn)
      prepare?.(node)
      expect(store.getInstalledOriginal(node)).toBeNull()
    }
  )

  it('offers no original when the original is not installed', () => {
    const store = createPackSwapStore()
    const standIn = installPackSwapFixture({
      source: compatTarget(),
      registerTarget: false
    })
    expect(store.getInstalledOriginal(standIn)).toBeNull()
  })

  it.for([
    {
      case: 'the node comes from another pack',
      source: sliderDef('mxSlider', 'custom_nodes.lookalike')
    },
    {
      case: 'the node is a core node and the entry names no pack',
      source: sliderDef('mxSlider', 'comfy_extras.nodes_slider'),
      entry: { ...compatibility, old_pack: undefined }
    },
    {
      case: 'the entry names no pack',
      entry: { ...compatibility, old_pack: undefined }
    },
    {
      case: 'the entry is not a compatibility entry',
      entry: { ...compatibility, kind: 'equivalent' as const }
    },
    { case: 'the replacement is not registered', registerTarget: false },
    {
      case: 'the replacement’s inputs differ',
      target: compatTarget({ max: 5 })
    },
    {
      case: 'the replacement’s output types differ',
      target: compatTarget({ output: ['INT'] })
    },
    {
      case: 'the replacement’s output is a list',
      target: compatTarget({ output_is_list: [true] })
    },
    {
      case: 'the replacement’s outputs are named differently',
      target: compatTarget({ output_name: ['value'] })
    },
    { case: 'Nodes 2.0 is off', nodes2: false },
    { case: 'node replacement is off', replacementsOn: false },
    {
      case: 'the node is a missing-node placeholder',
      prepare: (node: LGraphNode) => {
        node.last_serialization = node.serialize()
      }
    },
    {
      case: 'the node is not on a graph',
      prepare: (node: LGraphNode) => node.graph?.remove(node)
    }
  ])(
    'offers nothing when $case',
    ({
      entry = compatibility,
      nodes2 = true,
      replacementsOn = true,
      prepare,
      ...fixture
    }) => {
      const store = createPackSwapStore({ mxSlider: [entry] })
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = nodes2
      useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] =
        replacementsOn
      const node = installPackSwapFixture(fixture)
      prepare?.(node)
      expect(store.getInstalledPackSwap(node)).toBeNull()
    }
  )

  it.for([
    { order: 'before', first: compatibility, second: deprecated },
    { order: 'after', first: deprecated, second: compatibility }
  ])(
    'keeps the pack swap and the missing-node replacement apart when the swap is listed $order it',
    ({ first, second }) => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      const store = createPackSwapStore({ mxSlider: [first, second] })
      expect(
        store.getReplacementForMissing('mxSlider', 'comfyui-mxtoolkit', {
          widgetsValues: []
        })
      ).toEqual(deprecated)
      expect(store.getInstalledPackSwap(installPackSwapFixture())).toEqual(
        compatibility
      )
    }
  )

  it('never offers a compatibility entry as the replacement for a missing node', () => {
    const store = createPackSwapStore()
    expect(
      store.getReplacementForMissing('mxSlider', 'comfyui-mxtoolkit', {
        widgetsValues: []
      })
    ).toBeNull()
    expect(store.hasReplacement('mxSlider')).toBe(false)
  })

  it("offers an entry of the backend's default unknown kind for a missing node", () => {
    const unknown = { ...deprecated, kind: 'unknown' as const }
    const store = createPackSwapStore({ mxSlider: [unknown] })
    expect(
      store.getReplacementForMissing('mxSlider', 'comfyui-mxtoolkit', {
        widgetsValues: []
      })
    ).toEqual(unknown)
  })
})

vi.mock(import('@/scripts/app'))
