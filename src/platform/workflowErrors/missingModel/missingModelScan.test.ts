import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget, IComboWidget } from '@comfyorg/graph-model/widgets'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  ComboWidgetInventory,
  ComboWidgetInventoryStatus,
} from '@/core/graph/widgets/comboWidgetInventory'
import { registerComboWidgetInventory } from '@/core/graph/widgets/comboWidgetInventory'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  scanAllModelCandidates,
  scanNodeModelCandidates,
  isModelFileName,
  enrichWithEmbeddedMetadata,
  hasPendingVerification,
  verifyAssetSupportedCandidates,
  MODEL_FILE_EXTENSIONS,
} from '@/platform/workflowErrors/missingModel/missingModelScan'
import type { ReleaseModelOptions } from '@/platform/workflowErrors/missingModel/missingModelScan'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createMockNodeInputSlot } from '@/utils/__tests__/litegraphTestUtils'
import { getNodeByExecutionId } from '@/utils/graphTraversalUtil'

vi.mock<unknown>(import('@/utils/graphTraversalUtil'), () => {
  type TestNode = LGraphNode & {
    _testExecutionId?: string
    _testActiveExecutionIds?: string[]
  }
  type TestGraph = { _testNodes: TestNode[] }
  const getNodeExecutionIds = (node: TestNode) => [
    node._testExecutionId ?? String(node.id),
    ...(node._testActiveExecutionIds ?? []),
  ]
  const findNodeByExecutionId = (graph: TestGraph, executionId: string) =>
    graph._testNodes.find((node) =>
      getNodeExecutionIds(node).includes(executionId),
    )
  const isInactive = (node: LGraphNode | undefined) =>
    node?.mode === 2 || node?.mode === 4
  const isAncestorPathActive = (graph: TestGraph, executionId: string) => {
    const path = executionId.split(':')
    const prefixes = path
      .slice(0, -1)
      .map((_, index) => path.slice(0, index + 1).join(':'))
    return prefixes.every((prefix) => {
      const node = findNodeByExecutionId(graph, prefix)
      return !isInactive(node)
    })
  }
  return {
    collectAllNodes: (graph: TestGraph) => graph._testNodes,
    getExecutionIdByNode: (_graph: unknown, node: TestNode) =>
      node._testExecutionId ?? String(node.id),
    getNodeByExecutionId: (graph: TestGraph, executionId: string) =>
      findNodeByExecutionId(graph, executionId) ?? null,
    isAncestorPathActive,
    isExecutionPathActive: (graph: TestGraph, executionId: string) => {
      const node = findNodeByExecutionId(graph, executionId)
      return (
        !!node && !isInactive(node) && isAncestorPathActive(graph, executionId)
      )
    },
  }
})

function makeComboWidget(
  name: string,
  value: string | number,
  options: string[] = [],
): IComboWidget {
  return {
    type: 'combo',
    name,
    value,
    y: 0,
    options: { values: options },
  }
}

function makeAssetWidget(
  name: string,
  value: IBaseWidget['value'],
): IBaseWidget {
  return {
    type: 'asset',
    name,
    value,
    y: 0,
    options: {},
  }
}

function makeOtherWidget(name: string, value: number): IBaseWidget {
  return {
    type: 'number',
    name,
    value,
    y: 0,
    options: {},
  }
}

function stampInputConnectivity(node: LGraphNode): LGraphNode {
  return Object.assign(node, {
    isInputConnected: (slot: number) => node.inputs[slot].link != null,
  })
}

function makeNode(
  id: number,
  type: string,
  widgets: IBaseWidget[] = [],
  executionId?: string,
): LGraphNode {
  const graph = createTestRootGraph()
  testGraphs.push(graph)
  graph.state.lastNodeId = id - 1
  const node = createTestNode(graph)
  node.type = type
  node.widgets = widgets
  return Object.assign(node, { _testExecutionId: executionId })
}

/** Helper: create a mock LGraph containing given nodes */
function makeGraph(nodes: LGraphNode[]): LGraph {
  return fromAny<LGraph, unknown>({ _testNodes: nodes })
}

function makeNestedPromotedModelGraph({
  hostValue = 'missing_model.safetensors',
  leafActiveExecutionIds,
  leafExecutionId = '65:77:42',
  innerMode = 0,
  innerExecutionId = '65:77',
  sourceOptions = ['existing_model.safetensors'],
  sourceValue = 'stale_model.safetensors',
  sourceInventory,
  secondLeafExecutionId,
  outerExecutionId = '65',
  extraNodes = [],
}: {
  hostValue?: string
  leafActiveExecutionIds?: string[]
  leafExecutionId?: string
  innerMode?: number
  innerExecutionId?: string
  sourceOptions?: string[]
  sourceValue?: string
  sourceInventory?: ComboWidgetInventory
  secondLeafExecutionId?: string
  outerExecutionId?: string
  extraNodes?: LGraphNode[]
} = {}): LGraph {
  const outerLinkId = toLinkId(12)
  const innerLinkId = toLinkId(13)
  const sourceWidget = makeComboWidget('ckpt_name', sourceValue, sourceOptions)
  if (sourceInventory)
    registerComboWidgetInventory(sourceWidget, sourceInventory)
  const sourceInput = createMockNodeInputSlot({
    name: 'ckpt_name',
    link: innerLinkId,
  })
  const leafNode = makeNode(
    42,
    'CheckpointLoaderSimple',
    [sourceWidget],
    leafExecutionId,
  )
  Object.assign(leafNode, {
    _testActiveExecutionIds: leafActiveExecutionIds,
    inputs: [sourceInput],
    isSubgraphNode: () => false,
    isInputConnected: (slot: number) => slot === 0,
    getSlotFromWidget: (widget: IBaseWidget | undefined) =>
      widget?.name === sourceWidget.name ? leafNode.inputs[0] : undefined,
    getWidgetFromSlot: (input: INodeInputSlot | undefined) =>
      input === leafNode.inputs[0] ? sourceWidget : undefined,
  })

  const secondLinkId = toLinkId(14)
  const secondLeaf = secondLeafExecutionId
    ? makePromotedLeaf(43, sourceWidget, secondLinkId, secondLeafExecutionId)
    : undefined

  const innerWidgetId = widgetId('graph', toNodeId(77), 'inner_ckpt')
  const innerInput = createMockNodeInputSlot({
    name: 'inner_ckpt',
    link: outerLinkId,
    widget: { name: 'inner_ckpt' },
    widgetId: innerWidgetId,
  })
  const innerNode = fromAny<LGraphNode, unknown>({
    id: toNodeId(77),
    type: 'inner-subgraph-uuid',
    inputs: [innerInput],
    mode: innerMode,
    isSubgraphNode: () => true,
    getSlotFromWidget: (widget: IBaseWidget | undefined) =>
      widget?.widgetId === innerInput.widgetId ||
      widget?.name === innerInput.name
        ? innerInput
        : undefined,
    subgraph: {
      inputNode: {
        slots: [
          {
            name: 'inner_ckpt',
            linkIds: secondLeaf ? [innerLinkId, secondLinkId] : [innerLinkId],
          },
        ],
      },
      getLink: (id: number) => {
        const leaf =
          id === innerLinkId
            ? leafNode
            : id === secondLinkId
              ? secondLeaf
              : null
        return leaf
          ? { resolve: () => ({ inputNode: leaf, input: leaf.inputs[0] }) }
          : null
      },
      getNodeById: (id: string | number) =>
        String(id) === String(leafNode.id) ? leafNode : null,
    },
    _testExecutionId: innerExecutionId,
  })
  stampInputConnectivity(innerNode)

  const outerWidgetId = widgetId('graph', toNodeId(65), 'outer_ckpt')
  useWidgetValueStore().registerWidget(outerWidgetId, {
    type: 'combo',
    value: hostValue,
    options: {},
    label: 'Outer checkpoint',
  })
  const outerInput = createMockNodeInputSlot({
    name: 'outer_ckpt',
    link: null,
    widget: { name: 'outer_ckpt' },
    widgetId: outerWidgetId,
  })
  const outerNode = fromAny<LGraphNode, unknown>({
    id: toNodeId(65),
    type: 'outer-subgraph-uuid',
    inputs: [outerInput],
    isSubgraphNode: () => true,
    getSlotFromWidget: (widget: IBaseWidget | undefined) =>
      widget?.widgetId === outerInput.widgetId ||
      widget?.name === outerInput.name
        ? outerInput
        : undefined,
    subgraph: {
      inputNode: {
        slots: [{ name: 'outer_ckpt', linkIds: [outerLinkId] }],
      },
      getLink: (id: number) =>
        id === outerLinkId
          ? {
              resolve: () => ({
                inputNode: innerNode,
                input: innerNode.inputs[0],
              }),
            }
          : null,
      getNodeById: (id: string | number) =>
        String(id) === String(innerNode.id) ? innerNode : null,
    },
    _testExecutionId: outerExecutionId,
  })
  stampInputConnectivity(outerNode)

  return makeGraph([
    ...extraNodes,
    outerNode,
    innerNode,
    leafNode,
    ...(secondLeaf ? [secondLeaf] : []),
  ])
}

function makePromotedLeaf(
  id: number,
  widget: IBaseWidget,
  linkId: ReturnType<typeof toLinkId>,
  executionId: string,
): LGraphNode {
  const input = createMockNodeInputSlot({ name: widget.name, link: linkId })
  const leaf = makeNode(id, 'CheckpointLoaderSimple', [widget], executionId)
  return Object.assign(leaf, {
    inputs: [input],
    isSubgraphNode: () => false,
    isInputConnected: (slot: number) => slot === 0,
    getSlotFromWidget: (candidate: IBaseWidget | undefined) =>
      candidate === widget ? leaf.inputs[0] : undefined,
    getWidgetFromSlot: (slot: INodeInputSlot | undefined) =>
      slot === leaf.inputs[0] ? widget : undefined,
  })
}

const noAssetSupport = () => false
let testGraphs: LGraph[]

beforeEach(() => {
  const graphs: LGraph[] = []
  testGraphs = graphs
  vi.mocked(useAssetsStore().updateModelsForNodeType).mockImplementation(
    mockUpdateModelsForNodeType,
  )
  vi.mocked(useAssetsStore().getAssets).mockImplementation(mockGetAssets)
  return () => {
    for (const graph of graphs) graph.clear()
  }
})

describe('isModelFileName', () => {
  it('should return true for common model extensions', () => {
    expect(isModelFileName('model.safetensors')).toBe(true)
    expect(isModelFileName('model.ckpt')).toBe(true)
    expect(isModelFileName('model.pt')).toBe(true)
    expect(isModelFileName('model.pth')).toBe(true)
    expect(isModelFileName('model.bin')).toBe(true)
    expect(isModelFileName('model.gguf')).toBe(true)
  })

  it('should return false for non-model extensions', () => {
    expect(isModelFileName('image.png')).toBe(false)
    expect(isModelFileName('video.mp4')).toBe(false)
    expect(isModelFileName('config.json')).toBe(false)
    expect(isModelFileName('no_extension')).toBe(false)
  })

  it('should be case-insensitive', () => {
    expect(isModelFileName('MODEL.SAFETENSORS')).toBe(true)
    expect(isModelFileName('Model.Ckpt')).toBe(true)
  })
})

describe('MODEL_FILE_EXTENSIONS', () => {
  it('should contain standard extensions', () => {
    expect(MODEL_FILE_EXTENSIONS.has('.safetensors')).toBe(true)
    expect(MODEL_FILE_EXTENSIONS.has('.ckpt')).toBe(true)
  })
})

describe('scanNodeModelCandidates', () => {
  it('returns candidates for a node with a missing model combo widget', () => {
    const graph = makeGraph([])
    const node = makeNode(1, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'missing_model.safetensors', [
        'existing_model.safetensors',
      ]),
    ])

    const result = scanNodeModelCandidates(graph, node, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({
      nodeId: '1',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      isAssetSupported: false,
      name: 'missing_model.safetensors',
      isMissing: true,
    })
  })

  it('suggests available options that match the missing model', () => {
    const graph = makeGraph([])
    const node = makeNode(1, 'UNETLoader', [
      makeComboWidget('unet_name', 'flux1-dev-fp8.safetensors', [
        'flux1-dev-bf16.safetensors',
        'flux1-schnell-fp8.safetensors',
        'Flux\\flux1-dev-fp8.safetensors',
      ]),
    ])

    const [candidate] = scanNodeModelCandidates(graph, node, noAssetSupport)

    expect(candidate.isMissing).toBe(true)
    expect(candidate.replacements).toEqual([
      'Flux\\flux1-dev-fp8.safetensors',
      'flux1-dev-bf16.safetensors',
    ])
  })

  it.for([
    {
      saved: 'SDXL/juggernaut.safetensors',
      listed: 'SDXL\\juggernaut.safetensors',
    },
    {
      saved: 'SDXL\\nested\\juggernaut.safetensors',
      listed: 'SDXL/nested/juggernaut.safetensors',
    },
  ])(
    'rewrites $saved to the listed $listed when only separators differ',
    ({ saved, listed }) => {
      const graph = makeGraph([])
      const widget = makeComboWidget('ckpt_name', saved, [
        'SDXL\\other.safetensors',
        listed,
      ])
      const node = makeNode(1, 'CheckpointLoaderSimple', [widget])

      const [candidate] = scanNodeModelCandidates(graph, node, noAssetSupport)

      expect(widget.value).toBe(listed)
      expect(candidate).toMatchObject({
        name: listed,
        isMissing: false,
        rewrittenFrom: saved,
      })
    },
  )

  it.for([
    { mode: undefined, value: 'flux/flux1-dev.safetensors', missing: true },
    { mode: 'Never', value: 'flux/flux1-dev.safetensors', missing: true },
    { mode: 'Exact name', value: 'flux1-dev.safetensors', missing: false },
  ] as const)(
    'with automatic replacement $mode, leaves the widget at $value',
    ({ mode, value, missing }) => {
      useSettingStore().settingValues[
        'Comfy.ErrorSystem.AutoReplaceMissingModels'
      ] = mode
      const graph = makeGraph([])
      const widget = makeComboWidget(
        'ckpt_name',
        'flux/flux1-dev.safetensors',
        ['flux1-dev.safetensors'],
      )
      const node = makeNode(1, 'CheckpointLoaderSimple', [widget])

      const [candidate] = scanNodeModelCandidates(graph, node, noAssetSupport)

      expect(widget.value).toBe(value)
      expect(candidate.isMissing).toBe(missing)
    },
  )

  it.for([
    { case: 'an automatic replacement', listed: 'flux1-dev.safetensors' },
    { case: 'a separator-only fix', listed: 'flux\\flux1-dev.safetensors' },
  ])(
    'updates the graph for $case without running widget or node hooks',
    ({ listed }) => {
      const graph = makeGraph([])
      const callback = vi.fn()
      const widget = Object.assign(
        makeComboWidget('ckpt_name', 'flux/flux1-dev.safetensors', [listed]),
        { callback },
      )
      const node = makeNode(1, 'CheckpointLoaderSimple', [widget])
      const onWidgetChanged = vi.fn()
      node.onWidgetChanged = onWidgetChanged
      const versionBefore = node.graph!._version

      scanNodeModelCandidates(
        graph,
        node,
        noAssetSupport,
        undefined,
        undefined,
        'Exact name',
      )

      expect(widget.value).toBe(listed)
      expect(node.graph!._version).toBeGreaterThan(versionBefore)
      expect(callback).not.toHaveBeenCalled()
      expect(onWidgetChanged).not.toHaveBeenCalled()
    },
  )

  it('suggests instead of replacing when the caller asks for no replacement', () => {
    useSettingStore().settingValues[
      'Comfy.ErrorSystem.AutoReplaceMissingModels'
    ] = 'Exact name'
    const graph = makeGraph([])
    const widget = makeComboWidget('ckpt_name', 'flux/flux1-dev.safetensors', [
      'flux1-dev.safetensors',
    ])
    const node = makeNode(1, 'CheckpointLoaderSimple', [widget])

    const [candidate] = scanNodeModelCandidates(
      graph,
      node,
      noAssetSupport,
      undefined,
      undefined,
      'Never',
    )

    expect(widget.value).toBe('flux/flux1-dev.safetensors')
    expect(candidate).toMatchObject({
      isMissing: true,
      replacements: ['flux1-dev.safetensors'],
    })
  })

  it('marks a setting-driven replacement for announcement', () => {
    useSettingStore().settingValues[
      'Comfy.ErrorSystem.AutoReplaceMissingModels'
    ] = 'Alternative quantization'
    const graph = makeGraph([])
    const node = makeNode(1, 'UNETLoader', [
      makeComboWidget('unet_name', 'flux1-dev-fp8.safetensors', [
        'flux1-dev-bf16.safetensors',
      ]),
    ])

    const [candidate] = scanNodeModelCandidates(graph, node, noAssetSupport)

    expect(candidate).toMatchObject({
      name: 'flux1-dev-bf16.safetensors',
      rewrittenFrom: 'flux1-dev-fp8.safetensors',
      replacedAutomatically: true,
      isMissing: false,
    })
  })

  it('returns empty array for node with no widgets', () => {
    const graph = makeGraph([])
    const node = makeNode(1, 'EmptyNode', [])

    const result = scanNodeModelCandidates(graph, node, noAssetSupport)

    expect(result).toEqual([])
  })

  it('returns empty array when executionId is null', () => {
    const graph = makeGraph([])
    const node = makeNode(
      1,
      'CheckpointLoaderSimple',
      [makeComboWidget('ckpt_name', 'model.safetensors', [])],
      '',
    )

    const result = scanNodeModelCandidates(graph, node, noAssetSupport)

    expect(result).toEqual([])
  })

  it('enriches candidates with url/hash/directory from node.properties.models', () => {
    const graph = makeGraph([])
    const node = makeNode(1, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'missing_model.safetensors', [
        'other_model.safetensors',
      ]),
    ])
    node.properties = {
      models: [
        {
          name: 'missing_model.safetensors',
          url: 'https://example.com/missing_model',
          directory: 'checkpoints',
          hash: 'abc123',
          hash_type: 'sha256',
        },
      ],
    }

    const result = scanNodeModelCandidates(graph, node, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0].url).toBe('https://example.com/missing_model')
    expect(result[0].directory).toBe('checkpoints')
    expect(result[0].hash).toBe('abc123')
    expect(result[0].hashType).toBe('sha256')
  })

  it('preserves existing candidate fields when enriching (no overwrite)', () => {
    const graph = makeGraph([])
    const node = makeNode(1, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'missing_model.safetensors', []),
    ])
    node.properties = {
      models: [
        {
          name: 'missing_model.safetensors',
          url: 'https://example.com/new_url',
          directory: 'checkpoints',
        },
      ],
    }

    const result = scanNodeModelCandidates(
      graph,
      node,
      noAssetSupport,
      () => 'checkpoints',
    )

    expect(result).toHaveLength(1)
    expect(result[0].directory).toBe('checkpoints')
    expect(result[0].url).toBe('https://example.com/new_url')
  })

  it('skips enrichment when candidate and embedded model directories differ', () => {
    const graph = makeGraph([])
    const node = makeNode(1, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'collision_model.safetensors', []),
    ])
    node.properties = {
      models: [
        {
          name: 'collision_model.safetensors',
          url: 'https://example.com/wrong_dir_url',
          directory: 'wrong_dir',
        },
      ],
    }

    const result = scanNodeModelCandidates(
      graph,
      node,
      noAssetSupport,
      () => 'checkpoints',
    )

    expect(result).toHaveLength(1)
    expect(result[0].directory).toBe('checkpoints')
    expect(result[0].url).toBeUndefined()
  })

  it('does not enrich candidates with mismatched model names', () => {
    const graph = makeGraph([])
    const node = makeNode(1, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'missing_model.safetensors', []),
    ])
    node.properties = {
      models: [
        {
          name: 'different_model.safetensors',
          url: 'https://example.com/different',
          directory: 'checkpoints',
        },
      ],
    }

    const result = scanNodeModelCandidates(graph, node, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0].url).toBeUndefined()
  })
})

describe('scanAllModelCandidates', () => {
  it('should detect a missing model from a combo widget', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', 'missing_model.safetensors', [
          'existing_model.safetensors',
        ]),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([
      {
        nodeId: '1',
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'missing_model.safetensors',
        isMissing: true,
      },
    ])
  })

  it('should not report models that exist in combo options', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', 'sd_xl_base_1.0.safetensors', [
          'sd_xl_base_1.0.safetensors',
        ]),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([
      {
        nodeId: '1',
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'sd_xl_base_1.0.safetensors',
        isMissing: false,
      },
    ])
  })

  it('should skip non-model values (no model extension)', () => {
    const graph = makeGraph([
      makeNode(1, 'SomeNode', [
        makeComboWidget('mode', 'custom_mode', ['fast', 'slow']),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([])
  })

  it('should skip non-combo widgets', () => {
    const graph = makeGraph([
      makeNode(1, 'SomeNode', [
        makeOtherWidget('steps', 20),
        makeOtherWidget('cfg', 7.5),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([])
  })

  it('should produce separate entries for same model in different nodes', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', 'missing.safetensors', []),
      ]),
      makeNode(2, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', 'missing.safetensors', []),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(2)
    expect(result[0].nodeId).toBe('1')
    expect(result[1].nodeId).toBe('2')
  })

  it('should use correct widget name for each combo widget', () => {
    const graph = makeGraph([
      makeNode(1, 'LoraLoader', [
        makeComboWidget('lora_name', 'custom_lora.safetensors', [
          'existing.safetensors',
        ]),
        makeOtherWidget('strength', 0.8),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([
      {
        nodeId: '1',
        nodeType: 'LoraLoader',
        widgetName: 'lora_name',
        isAssetSupported: false,
        name: 'custom_lora.safetensors',
        isMissing: true,
      },
    ])
  })

  it('should skip nodes with no widgets', () => {
    const graph = makeGraph([makeNode(1, 'EmptyNode', [])])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([])
  })

  it('should detect missing models from custom nodes', () => {
    const graph = makeGraph([
      makeNode(1, 'WanVideoModelLoader', [
        makeComboWidget('model', 'Wan2_1-I2V-14B-480P_fp8_e4m3fn.safetensors', [
          'Wan2_1-I2V-14B.safetensors',
        ]),
      ]),
      makeNode(2, 'WanVideoLoraSelect', [
        makeComboWidget('lora', 'SquishSquish_18.safetensors', [
          'default_lora.safetensors',
        ]),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(2)
    expect(result.map((r) => r.name)).toEqual([
      'Wan2_1-I2V-14B-480P_fp8_e4m3fn.safetensors',
      'SquishSquish_18.safetensors',
    ])
  })

  it('should detect multiple missing models from different nodes', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', 'model_a.safetensors', []),
      ]),
      makeNode(2, 'LoraLoader', [
        makeComboWidget('lora_name', 'lora_b.safetensors', []),
        makeOtherWidget('strength', 0.8),
      ]),
      makeNode(3, 'VAELoader', [
        makeComboWidget('vae_name', 'vae_c.safetensors', []),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(3)
  })

  it('should handle whitespace-only widget values', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', '  ', []),
        makeComboWidget('other', '', []),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([])
  })

  it('should set isMissing=undefined for asset-supported nodes', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', 'missing.safetensors', []),
      ]),
    ])

    const result = scanAllModelCandidates(graph, () => true)

    expect(result).toHaveLength(1)
    expect(result[0].isAssetSupported).toBe(true)
    expect(result[0].isMissing).toBeUndefined()
  })

  it('should set isMissing=true for non-asset nodes with missing model', () => {
    const graph = makeGraph([
      makeNode(1, 'CustomLoader', [
        makeComboWidget('model', 'custom.safetensors', []),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0].isAssetSupported).toBe(false)
    expect(result[0].isMissing).toBe(true)
  })

  it('should pass directory from getDirectory callback', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeComboWidget('ckpt_name', 'model.safetensors', []),
      ]),
    ])

    const result = scanAllModelCandidates(
      graph,
      noAssetSupport,
      () => 'checkpoints',
    )

    expect(result[0].directory).toBe('checkpoints')
  })

  it('should use execution ID from graph traversal for subgraph nodes', () => {
    const graph = makeGraph([
      makeNode(
        99,
        'CheckpointLoaderSimple',
        [makeComboWidget('ckpt_name', 'subgraph_model.safetensors', [])],
        '10:99',
      ),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0].nodeId).toBe('10:99')
    expect(result[0].name).toBe('subgraph_model.safetensors')
  })

  it('should detect missing models from asset widgets (Cloud combo replacement)', () => {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeAssetWidget('ckpt_name', 'missing_model.safetensors'),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0].isAssetSupported).toBe(true)
    expect(result[0].isMissing).toBeUndefined()
    expect(result[0].name).toBe('missing_model.safetensors')
    expect(result[0].widgetName).toBe('ckpt_name')
  })

  it('should skip asset widgets with non-model values', () => {
    const graph = makeGraph([
      makeNode(1, 'SomeNode', [makeAssetWidget('mode', 'not_a_model')]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([])
  })

  it('should skip asset widgets with non-string values', () => {
    const graph = makeGraph([
      makeNode(1, 'SomeNode', [makeAssetWidget('ckpt_name', 123)]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toEqual([])
  })

  it('should scan both combo and asset widgets on the same node', () => {
    const graph = makeGraph([
      makeNode(1, 'DualLoaderNode', [
        makeAssetWidget('ckpt_name', 'cloud_model.safetensors'),
        makeComboWidget('vae_name', 'local_vae.safetensors', []),
      ]),
    ])

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(2)
    expect(result[0].widgetName).toBe('ckpt_name')
    expect(result[0].isAssetSupported).toBe(true)
    expect(result[1].widgetName).toBe('vae_name')
  })

  it('skips muted nodes (mode === NEVER)', () => {
    const mutedNode = makeNode(10, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'model.safetensors', ['other.safetensors']),
    ])
    mutedNode.mode = 2

    const graph = makeGraph([mutedNode])
    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(0)
  })

  it('skips bypassed nodes (mode === BYPASS)', () => {
    const bypassedNode = makeNode(11, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'model.safetensors', ['other.safetensors']),
    ])
    bypassedNode.mode = 4

    const graph = makeGraph([bypassedNode])
    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(0)
  })

  it('includes active nodes (mode === ALWAYS)', () => {
    const activeNode = makeNode(12, 'CheckpointLoaderSimple', [
      makeComboWidget('ckpt_name', 'model.safetensors', ['other.safetensors']),
    ])
    activeNode.mode = 0

    const graph = makeGraph([activeNode])
    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0].isMissing).toBe(true)
  })

  it('scans unlinked promoted subgraph widgets using host identity and source metadata', () => {
    const linkId = toLinkId(12)
    const sourceWidget = makeComboWidget(
      'ckpt_name',
      'stale_model.safetensors',
      ['existing_model.safetensors'],
    )
    const sourceInput = createMockNodeInputSlot({
      name: 'ckpt_name',
      link: linkId,
    })
    const interiorNode = makeNode(
      42,
      'CheckpointLoaderSimple',
      [sourceWidget],
      '65:42',
    )
    Object.assign(interiorNode, {
      inputs: [sourceInput],
      isSubgraphNode: () => false,
      isInputConnected: (slot: number) => slot === 0,
      getSlotFromWidget: (widget: IBaseWidget | undefined) =>
        widget?.name === sourceWidget.name ? interiorNode.inputs[0] : undefined,
      getWidgetFromSlot: () => sourceWidget,
      properties: {
        models: [
          {
            name: 'missing_model.safetensors',
            url: 'https://example.com/missing_model',
            directory: 'checkpoints',
          },
        ],
      },
    })

    const hostWidgetId = widgetId('graph', toNodeId(65), 'promoted_ckpt')
    useWidgetValueStore().registerWidget(hostWidgetId, {
      type: 'combo',
      value: 'missing_model.safetensors',
      options: {},
      label: 'Promoted checkpoint',
    })
    const hostInput = createMockNodeInputSlot({
      name: 'promoted_ckpt',
      link: null,
      widget: { name: 'promoted_ckpt' },
      widgetId: hostWidgetId,
    })
    const hostNode = fromAny<LGraphNode, unknown>({
      id: toNodeId(65),
      type: 'abc-def-uuid',
      inputs: [hostInput],
      isSubgraphNode: () => true,
      getSlotFromWidget: (widget: IBaseWidget | undefined) =>
        widget?.widgetId === hostInput.widgetId ||
        widget?.name === hostInput.name
          ? hostInput
          : undefined,
      subgraph: {
        inputNode: {
          slots: [{ name: 'promoted_ckpt', linkIds: [linkId] }],
        },
        getLink: (id: number) =>
          id === linkId
            ? {
                resolve: () => ({
                  inputNode: interiorNode,
                  input: interiorNode.inputs[0],
                }),
              }
            : null,
        getNodeById: (id: string | number) =>
          String(id) === String(interiorNode.id) ? interiorNode : null,
      },
      _testExecutionId: '65',
    })
    stampInputConnectivity(hostNode)

    const isAssetSupported = vi.fn(() => false)
    const graph = makeGraph([hostNode, interiorNode])
    const result = scanAllModelCandidates(
      graph,
      isAssetSupported,
      () => 'checkpoints',
    )

    expect(result).toHaveLength(1)
    expect(result[0].nodeId).toBe('65')
    expect(result[0].nodeType).toBe('CheckpointLoaderSimple')
    expect(result[0].widgetName).toBe('promoted_ckpt')
    expect(result[0].name).toBe('missing_model.safetensors')
    expect(result[0].isMissing).toBe(true)
    expect(result[0].url).toBe('https://example.com/missing_model')
    expect(isAssetSupported).toHaveBeenCalledWith(
      'CheckpointLoaderSimple',
      'ckpt_name',
    )
  })

  it('skips promoted subgraph widgets whose concrete source node is inactive', () => {
    const linkId = toLinkId(12)
    const sourceWidget = makeComboWidget('ckpt_name', 'stale_model.safetensors')
    const sourceInput = createMockNodeInputSlot({
      name: 'ckpt_name',
      link: linkId,
    })
    const interiorNode = makeNode(
      42,
      'CheckpointLoaderSimple',
      [sourceWidget],
      '65:42',
    )
    interiorNode.mode = 4
    Object.assign(interiorNode, {
      inputs: [sourceInput],
      isSubgraphNode: () => false,
      isInputConnected: (slot: number) => slot === 0,
      getSlotFromWidget: (widget: IBaseWidget | undefined) =>
        widget?.name === sourceWidget.name ? interiorNode.inputs[0] : undefined,
      getWidgetFromSlot: () => sourceWidget,
    })

    const hostWidgetId = widgetId('graph', toNodeId(65), 'promoted_ckpt')
    useWidgetValueStore().registerWidget(hostWidgetId, {
      type: 'combo',
      value: 'missing_model.safetensors',
      options: {},
      label: 'Promoted checkpoint',
    })
    const hostInput = createMockNodeInputSlot({
      name: 'promoted_ckpt',
      link: null,
      widget: { name: 'promoted_ckpt' },
      widgetId: hostWidgetId,
    })
    const hostNode = fromAny<LGraphNode, unknown>({
      id: toNodeId(65),
      type: 'abc-def-uuid',
      inputs: [hostInput],
      isSubgraphNode: () => true,
      getSlotFromWidget: (widget: IBaseWidget | undefined) =>
        widget?.widgetId === hostInput.widgetId ||
        widget?.name === hostInput.name
          ? hostInput
          : undefined,
      subgraph: {
        inputNode: {
          slots: [{ name: 'promoted_ckpt', linkIds: [linkId] }],
        },
        getLink: (id: number) =>
          id === linkId
            ? {
                resolve: () => ({
                  inputNode: interiorNode,
                  input: interiorNode.inputs[0],
                }),
              }
            : null,
        getNodeById: (id: string | number) =>
          String(id) === String(interiorNode.id) ? interiorNode : null,
      },
      _testExecutionId: '65',
    })
    stampInputConnectivity(hostNode)

    const result = scanAllModelCandidates(
      makeGraph([hostNode, interiorNode]),
      noAssetSupport,
    )

    expect(result).toHaveLength(0)
  })

  it('scans nested promoted subgraph widgets through the outer host identity', () => {
    const outerLinkId = toLinkId(12)
    const innerLinkId = toLinkId(13)
    const sourceWidget = makeComboWidget(
      'ckpt_name',
      'stale_model.safetensors',
      ['existing_model.safetensors'],
    )
    const sourceInput = createMockNodeInputSlot({
      name: 'ckpt_name',
      link: innerLinkId,
    })
    const leafNode = makeNode(
      42,
      'CheckpointLoaderSimple',
      [sourceWidget],
      '65:77:42',
    )
    Object.assign(leafNode, {
      inputs: [sourceInput],
      isSubgraphNode: () => false,
      isInputConnected: (slot: number) => slot === 0,
      getSlotFromWidget: (widget: IBaseWidget | undefined) =>
        widget?.name === sourceWidget.name ? leafNode.inputs[0] : undefined,
      getWidgetFromSlot: (input: INodeInputSlot | undefined) =>
        input === leafNode.inputs[0] ? sourceWidget : undefined,
      properties: {
        models: [
          {
            name: 'missing_model.safetensors',
            url: 'https://example.com/nested_missing_model',
            directory: 'checkpoints',
          },
        ],
      },
    })

    const innerWidgetId = widgetId('graph', toNodeId(77), 'inner_ckpt')
    const innerInput = createMockNodeInputSlot({
      name: 'inner_ckpt',
      link: outerLinkId,
      widget: { name: 'inner_ckpt' },
      widgetId: innerWidgetId,
    })
    const innerNode = fromAny<LGraphNode, unknown>({
      id: toNodeId(77),
      type: 'inner-subgraph-uuid',
      inputs: [innerInput],
      isSubgraphNode: () => true,
      getSlotFromWidget: (widget: IBaseWidget | undefined) =>
        widget?.widgetId === innerInput.widgetId ||
        widget?.name === innerInput.name
          ? innerInput
          : undefined,
      subgraph: {
        inputNode: {
          slots: [{ name: 'inner_ckpt', linkIds: [innerLinkId] }],
        },
        getLink: (id: number) =>
          id === innerLinkId
            ? {
                resolve: () => ({
                  inputNode: leafNode,
                  input: leafNode.inputs[0],
                }),
              }
            : null,
        getNodeById: (id: string | number) =>
          String(id) === String(leafNode.id) ? leafNode : null,
      },
      _testExecutionId: '65:77',
    })
    stampInputConnectivity(innerNode)

    const outerWidgetId = widgetId('graph', toNodeId(65), 'outer_ckpt')
    useWidgetValueStore().registerWidget(outerWidgetId, {
      type: 'combo',
      value: 'missing_model.safetensors',
      options: {},
      label: 'Outer checkpoint',
    })
    const outerInput = createMockNodeInputSlot({
      name: 'outer_ckpt',
      link: null,
      widget: { name: 'outer_ckpt' },
      widgetId: outerWidgetId,
    })
    const outerNode = fromAny<LGraphNode, unknown>({
      id: toNodeId(65),
      type: 'outer-subgraph-uuid',
      inputs: [outerInput],
      isSubgraphNode: () => true,
      getSlotFromWidget: (widget: IBaseWidget | undefined) =>
        widget?.widgetId === outerInput.widgetId ||
        widget?.name === outerInput.name
          ? outerInput
          : undefined,
      subgraph: {
        inputNode: {
          slots: [{ name: 'outer_ckpt', linkIds: [outerLinkId] }],
        },
        getLink: (id: number) =>
          id === outerLinkId
            ? {
                resolve: () => ({
                  inputNode: innerNode,
                  input: innerNode.inputs[0],
                }),
              }
            : null,
        getNodeById: (id: string | number) =>
          String(id) === String(innerNode.id) ? innerNode : null,
      },
      _testExecutionId: '65',
    })
    stampInputConnectivity(outerNode)

    const isAssetSupported = vi.fn(() => false)
    const graph = makeGraph([outerNode, innerNode, leafNode])
    const result = scanAllModelCandidates(
      graph,
      isAssetSupported,
      () => 'checkpoints',
    )

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      nodeId: '65',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'outer_ckpt',
      name: 'missing_model.safetensors',
      isMissing: true,
      url: 'https://example.com/nested_missing_model',
    })
    expect(isAssetSupported).toHaveBeenCalledWith(
      'CheckpointLoaderSimple',
      'ckpt_name',
    )
  })

  it('skips nested promoted widgets when an intermediate subgraph is bypassed', () => {
    const graph = makeNestedPromotedModelGraph({
      innerMode: 4,
    })

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(0)
  })

  it('uses the host value with source options for resolved nested promoted widgets', () => {
    const graph = makeNestedPromotedModelGraph({
      hostValue: 'existing_model.safetensors',
      sourceOptions: ['existing_model.safetensors'],
      sourceValue: 'missing_model.safetensors',
    })

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      nodeId: '65',
      sourceExecutionId: '65:77:42',
      widgetName: 'outer_ckpt',
      name: 'existing_model.safetensors',
      isMissing: false,
    })
  })

  it('uses the host-relative path when the source node is shared by another host instance', () => {
    const graph = makeNestedPromotedModelGraph({
      leafExecutionId: '3:77:42',
      leafActiveExecutionIds: ['65:77:42'],
    })

    const result = scanAllModelCandidates(graph, noAssetSupport)

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      nodeId: '65',
      sourceExecutionId: '65:77:42',
      widgetName: 'outer_ckpt',
      name: 'missing_model.safetensors',
      isMissing: true,
    })
  })
})

function makeCandidate(
  name: string,
  opts: Partial<MissingModelCandidate> = {},
): MissingModelCandidate {
  return {
    nodeId: opts.nodeId ?? 1,
    nodeType: opts.nodeType ?? 'CheckpointLoaderSimple',
    widgetName: opts.widgetName ?? 'ckpt_name',
    isAssetSupported: opts.isAssetSupported ?? false,
    name,
    isMissing: opts.isMissing ?? true,
    ...opts,
  }
}

describe('enrichWithEmbeddedMetadata', () => {
  it('enriches existing candidate with url and directory from embedded metadata', () => {
    const candidates = [makeCandidate('model_a.safetensors')]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
          widgets_values: { ckpt_name: 'model_a.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'model_a.safetensors',
          url: 'https://example.com/model_a',
          directory: 'checkpoints',
          hash: 'abc123',
          hash_type: 'sha256',
        },
      ],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result[0].url).toBe('https://example.com/model_a')
    expect(result[0].directory).toBe('checkpoints')
    expect(result[0].hash).toBe('abc123')
  })

  it('does not overwrite existing fields on candidate', () => {
    const candidates = [
      makeCandidate('model_a.safetensors', {
        directory: 'existing_dir',
        url: 'https://existing.com',
      }),
    ]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
          widgets_values: { ckpt_name: 'model_a.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'model_a.safetensors',
          url: 'https://new.com',
          directory: 'new_dir',
        },
      ],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result[0].url).toBe('https://existing.com')
    expect(result[0].directory).toBe('existing_dir')
  })

  it('does not mutate the original candidates array', () => {
    const candidates = [makeCandidate('model_a.safetensors')]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
          widgets_values: { ckpt_name: 'model_a.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'model_a.safetensors',
          url: 'https://example.com/model_a',
          directory: 'checkpoints',
        },
      ],
    })

    const originalUrl = candidates[0].url
    enrichWithEmbeddedMetadata(candidates, graphData)

    expect(candidates[0].url).toBe(originalUrl)
  })

  it('does not add a candidate for embedded metadata without a live candidate', () => {
    const candidates: MissingModelCandidate[] = []
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
          widgets_values: { ckpt_name: 'model_a.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'model_a.safetensors',
          url: 'https://example.com/model_a',
          directory: 'checkpoints',
        },
      ],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result).toHaveLength(0)
  })

  it('does not add a candidate from root metadata without live references', () => {
    const candidates: MissingModelCandidate[] = []
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'installed_model.safetensors',
          url: 'https://example.com',
          directory: 'checkpoints',
        },
      ],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result).toHaveLength(0)
  })

  it('enriches existing candidates from node-sourced metadata', () => {
    const candidates = [
      makeCandidate('node_model.safetensors', { nodeId: '1' }),
    ]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {
            models: [
              {
                name: 'node_model.safetensors',
                url: 'https://example.com/node_model',
                directory: 'checkpoints',
              },
            ],
          },
          widgets_values: { ckpt_name: 'node_model.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result).toHaveLength(1)
    expect(result[0].url).toBe('https://example.com/node_model')
  })

  it('does not enrich from muted node metadata', () => {
    const candidates = [makeCandidate('model.safetensors')]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 2,
          properties: {
            models: [
              {
                name: 'model.safetensors',
                url: 'https://example.com/model',
                directory: 'checkpoints',
              },
            ],
          },
          widgets_values: { ckpt_name: 'model.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result[0].url).toBeUndefined()
  })

  it('does not enrich from bypassed node metadata', () => {
    const candidates = [makeCandidate('model.safetensors')]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 4,
          properties: {
            models: [
              {
                name: 'model.safetensors',
                url: 'https://example.com/model',
                directory: 'checkpoints',
              },
            ],
          },
          widgets_values: { ckpt_name: 'model.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result[0].url).toBeUndefined()
  })

  it.for([
    { state: 'muted', ancestorMode: 2 },
    { state: 'bypassed', ancestorMode: 4 },
  ])(
    'does not enrich from metadata inside a $state ancestor subgraph',
    ({ ancestorMode }) => {
      const candidates = [
        makeCandidate('shared_model.safetensors', {
          directory: 'checkpoints',
        }),
      ]
      const graphData = fromPartial<ComfyWorkflowJSON>({
        last_node_id: 2,
        last_link_id: 0,
        nodes: [
          {
            id: 1,
            type: 'CheckpointLoaderSimple',
            pos: [0, 0],
            size: [100, 100],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: { ckpt_name: 'shared_model.safetensors' },
          },
          {
            id: 2,
            type: 'InactiveSubgraph',
            pos: [200, 0],
            size: [100, 100],
            flags: {},
            order: 1,
            mode: ancestorMode,
            properties: {},
            widgets_values: {},
          },
        ],
        links: [],
        groups: [],
        config: {},
        extra: {},
        version: 0.4,
        models: [],
        definitions: {
          subgraphs: [
            {
              id: 'InactiveSubgraph',
              name: 'InactiveSubgraph',
              nodes: [
                {
                  id: 10,
                  type: 'CheckpointLoaderSimple',
                  pos: [0, 0],
                  size: [100, 100],
                  flags: {},
                  order: 0,
                  mode: 0,
                  properties: {
                    models: [
                      {
                        name: 'shared_model.safetensors',
                        url: 'https://example.com/inactive-branch',
                        directory: 'checkpoints',
                        hash: 'inactive-hash',
                        hash_type: 'sha256',
                      },
                    ],
                  },
                  widgets_values: {
                    ckpt_name: 'shared_model.safetensors',
                  },
                },
              ],
              links: [],
              groups: [],
              config: {},
              extra: {},
              inputNode: {},
              outputNode: {},
            },
          ],
        },
      })

      const result = enrichWithEmbeddedMetadata(candidates, graphData)

      expect(result[0].url).toBeUndefined()
      expect(result[0].hash).toBeUndefined()
      expect(result[0].hashType).toBeUndefined()
    },
  )

  it('does not enrich candidates from different-directory metadata', () => {
    const candidates = [
      makeCandidate('collide_model.safetensors', {
        directory: 'checkpoints',
      }),
    ]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {
            models: [
              {
                name: 'collide_model.safetensors',
                directory: 'loras',
              },
            ],
          },
          widgets_values: ['unrelated_widget.safetensors'],
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'collide_model.safetensors',
          url: 'https://example.com/collide',
          directory: 'loras',
        },
      ],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result[0].url).toBeUndefined()
  })
})

describe('OSS missing model detection (non-Cloud path)', () => {
  it('does not detect embedded models without prior candidate scan', () => {
    const candidates: MissingModelCandidate[] = []
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 2,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
          widgets_values: { ckpt_name: 'sd_xl_base_1.0.safetensors' },
        },
        {
          id: 2,
          type: 'LoraLoader',
          pos: [200, 0],
          size: [100, 100],
          flags: {},
          order: 1,
          mode: 0,
          properties: {},
          widgets_values: { lora_name: 'detail_enhancer.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'sd_xl_base_1.0.safetensors',
          url: 'https://example.com/sdxl',
          directory: 'checkpoints',
        },
        {
          name: 'detail_enhancer.safetensors',
          url: 'https://example.com/lora',
          directory: 'loras',
        },
      ],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    expect(result).toHaveLength(0)
  })

  it('enriches live OSS candidates for dialog filtering', () => {
    const candidates: MissingModelCandidate[] = [
      makeCandidate('missing_model.safetensors'),
    ]
    const graphData = fromPartial<ComfyWorkflowJSON>({
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          size: [100, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
          widgets_values: { ckpt_name: 'missing_model.safetensors' },
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
      models: [
        {
          name: 'missing_model.safetensors',
          url: 'https://example.com/model',
          directory: 'checkpoints',
        },
        {
          name: 'installed_model.safetensors',
          url: 'https://example.com/installed',
          directory: 'checkpoints',
        },
      ],
    })

    const result = enrichWithEmbeddedMetadata(candidates, graphData)

    const dialogModels = result.filter((c) => c.isMissing === true && c.url)
    expect(dialogModels).toHaveLength(1)
    expect(dialogModels[0].name).toBe('missing_model.safetensors')
    expect(dialogModels[0].url).toBe('https://example.com/model')
  })
})

const { mockUpdateModelsForNodeType, mockGetAssets } = vi.hoisted(() => ({
  mockUpdateModelsForNodeType: vi.fn().mockResolvedValue(undefined),
  mockGetAssets: vi.fn().mockReturnValue([]),
}))

vi.mock(import('@/i18n'))

function makeAssetCandidate(
  name: string,
  opts: Partial<MissingModelCandidate> = {},
): MissingModelCandidate {
  return {
    nodeId: opts.nodeId ?? 1,
    nodeType: opts.nodeType ?? 'CheckpointLoaderSimple',
    widgetName: opts.widgetName ?? 'ckpt_name',
    isAssetSupported: opts.isAssetSupported ?? true,
    name,
    isMissing: opts.isMissing,
    ...opts,
  }
}

describe('verifyAssetSupportedCandidates', () => {
  beforeEach(() => {
    mockUpdateModelsForNodeType.mockResolvedValue(undefined)
    mockGetAssets.mockReturnValue([])
  })

  it('should resolve isMissing=true for candidates not found in asset store', async () => {
    const candidates = [makeAssetCandidate('missing_model.safetensors')]
    mockGetAssets.mockReturnValue([])

    await verifyAssetSupportedCandidates(candidates)

    expect(candidates[0].isMissing).toBe(true)
    expect(mockUpdateModelsForNodeType).toHaveBeenCalledWith(
      'CheckpointLoaderSimple',
    )
  })

  it('should match filenames regardless of hash metadata shape', async () => {
    const hash =
      '2222222222222222222222222222222222222222222222222222222222222222'
    const candidates = [
      makeAssetCandidate('my_model.safetensors', {
        hash,
        hashType: 'blake3',
      }),
      makeAssetCandidate('other_model.safetensors', {
        hash: 'abc123',
        hashType: 'blake3',
      }),
    ]
    mockGetAssets.mockReturnValue([
      {
        id: '1',
        name: 'my_model.safetensors',
        hash: null,
        metadata: { filename: 'my_model.safetensors' },
      },
      {
        id: '2',
        name: 'other_model.safetensors',
        hash: null,
        metadata: { filename: 'other_model.safetensors' },
      },
    ])

    await verifyAssetSupportedCandidates(candidates)

    expect(candidates[0].isMissing).toBe(false)
    expect(candidates[1].isMissing).toBe(false)
    expect(mockUpdateModelsForNodeType).toHaveBeenCalledWith(
      'CheckpointLoaderSimple',
    )
  })

  it('should resolve isMissing=false when asset with matching hash exists', async () => {
    const candidates = [
      makeAssetCandidate('model.safetensors', {
        hash: 'abc123',
        hashType: 'sha256',
      }),
    ]
    mockGetAssets.mockReturnValue([
      { id: '1', name: 'model.safetensors', hash: 'sha256:abc123' },
    ])

    await verifyAssetSupportedCandidates(candidates)

    expect(candidates[0].isMissing).toBe(false)
  })

  it('should resolve isMissing=false when asset with matching filename exists', async () => {
    const candidates = [makeAssetCandidate('my_model.safetensors')]
    mockGetAssets.mockReturnValue([
      {
        id: '1',
        name: 'my_model.safetensors',
        hash: null,
        metadata: { filename: 'my_model.safetensors' },
      },
    ])

    await verifyAssetSupportedCandidates(candidates)

    expect(candidates[0].isMissing).toBe(false)
  })

  it('should return immediately when signal is already aborted', async () => {
    const candidates = [makeAssetCandidate('model.safetensors')]
    const controller = new AbortController()
    controller.abort()

    await verifyAssetSupportedCandidates(candidates, controller.signal)

    // isMissing should remain undefined since we aborted before resolving
    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('should return immediately when no asset-supported candidates exist', async () => {
    const candidates = [
      makeAssetCandidate('model.safetensors', {
        isAssetSupported: false,
        isMissing: true,
      }),
    ]

    await verifyAssetSupportedCandidates(candidates)

    expect(mockUpdateModelsForNodeType).not.toHaveBeenCalled()
    expect(candidates[0].isMissing).toBe(true)
  })

  it('should skip candidates with isMissing already resolved', async () => {
    const candidates = [
      makeAssetCandidate('found.safetensors', { isMissing: false }),
      makeAssetCandidate('missing.safetensors', { isMissing: true }),
    ]

    await verifyAssetSupportedCandidates(candidates)

    expect(mockUpdateModelsForNodeType).not.toHaveBeenCalled()
    expect(candidates[0].isMissing).toBe(false)
    expect(candidates[1].isMissing).toBe(true)
  })

  it('should deduplicate nodeType calls to updateModelsForNodeType', async () => {
    const candidates = [
      makeAssetCandidate('model_a.safetensors'),
      makeAssetCandidate('model_b.safetensors'),
    ]

    await verifyAssetSupportedCandidates(candidates)

    expect(mockUpdateModelsForNodeType).toHaveBeenCalledTimes(1)
  })

  it('should call updateModelsForNodeType for each unique nodeType', async () => {
    const candidates = [
      makeAssetCandidate('model_a.safetensors', {
        nodeType: 'CheckpointLoaderSimple',
      }),
      makeAssetCandidate('model_b.safetensors', { nodeType: 'LoraLoader' }),
    ]

    await verifyAssetSupportedCandidates(candidates)

    expect(mockUpdateModelsForNodeType).toHaveBeenCalledWith(
      'CheckpointLoaderSimple',
    )
    expect(mockUpdateModelsForNodeType).toHaveBeenCalledWith('LoraLoader')
  })

  it('should leave candidates unresolved when their node type fails to load', async () => {
    const candidates = [
      makeAssetCandidate('checkpoint.safetensors', {
        nodeType: 'CheckpointLoaderSimple',
      }),
      makeAssetCandidate('lora.safetensors', { nodeType: 'LoraLoader' }),
    ]
    mockUpdateModelsForNodeType.mockImplementation(async (nodeType: string) => {
      if (nodeType === 'LoraLoader') throw new Error('load failed')
    })
    mockGetAssets.mockImplementation((nodeType: string) =>
      nodeType === 'CheckpointLoaderSimple'
        ? [
            {
              id: '1',
              name: 'checkpoint.safetensors',
              hash: null,
              metadata: { filename: 'checkpoint.safetensors' },
            },
          ]
        : [],
    )

    await verifyAssetSupportedCandidates(candidates)

    expect(candidates[0].isMissing).toBe(false)
    expect(candidates[1].isMissing).toBeUndefined()
    expect(
      mockUpdateModelsForNodeType.mock.calls.filter(
        ([nodeType]) => nodeType === 'LoraLoader',
      ),
    ).toHaveLength(2)
  })

  it('should retry a node type whose asset load fails once, so a missing model still gets a row', async () => {
    const candidates = [makeAssetCandidate('dreamshaper_8.safetensors')]
    mockUpdateModelsForNodeType
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValue(undefined)
    mockGetAssets.mockReturnValue([])

    await verifyAssetSupportedCandidates(candidates)

    expect(mockUpdateModelsForNodeType).toHaveBeenCalledTimes(2)
    expect(candidates[0].isMissing).toBe(true)
  })

  it('should retry a node type whose asset load the store reports as failed', async () => {
    const candidates = [makeAssetCandidate('dreamshaper_8.safetensors')]
    vi.mocked(useAssetsStore().getError)
      .mockReturnValueOnce(new Error('fetch failed'))
      .mockReturnValue(undefined)
    mockGetAssets.mockReturnValue([])

    await verifyAssetSupportedCandidates(candidates)

    expect(mockUpdateModelsForNodeType).toHaveBeenCalledTimes(2)
    expect(candidates[0].isMissing).toBe(true)
  })

  it('should not report installed models as missing when the store keeps failing to load them', async () => {
    const candidates = [makeAssetCandidate('installed.safetensors')]
    vi.mocked(useAssetsStore().getError).mockReturnValue(
      new Error('fetch failed'),
    )
    mockGetAssets.mockReturnValue([])

    await verifyAssetSupportedCandidates(candidates)

    expect(mockUpdateModelsForNodeType).toHaveBeenCalledTimes(2)
    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('should not retry a failed asset load after the scan is aborted', async () => {
    const controller = new AbortController()
    const candidates = [makeAssetCandidate('model.safetensors')]
    mockUpdateModelsForNodeType.mockImplementation(async () => {
      controller.abort()
      throw new Error('load failed')
    })

    await verifyAssetSupportedCandidates(candidates, controller.signal)

    expect(mockUpdateModelsForNodeType).toHaveBeenCalledTimes(1)
    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('should leave candidates unresolved when aborted after asset loads settle', async () => {
    const controller = new AbortController()
    const candidates = [makeAssetCandidate('model.safetensors')]
    mockUpdateModelsForNodeType.mockImplementation(async () => {
      controller.abort()
    })
    mockGetAssets.mockReturnValue([
      {
        id: '1',
        name: 'model.safetensors',
        hash: null,
        metadata: { filename: 'model.safetensors' },
      },
    ])

    await verifyAssetSupportedCandidates(candidates, controller.signal)

    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('should match filename with path prefix normalization', async () => {
    const candidates = [makeAssetCandidate('subfolder/my_model.safetensors')]
    mockGetAssets.mockReturnValue([
      {
        id: '1',
        name: 'my_model.safetensors',
        hash: null,
        metadata: { filename: 'subfolder/my_model.safetensors' },
      },
    ])

    await verifyAssetSupportedCandidates(candidates)

    expect(candidates[0].isMissing).toBe(false)
  })
})

describe('on a developer-platform deployment', () => {
  const releaseModelOptions = async (nodeType: string, widgetName: string) =>
    nodeType === 'CheckpointLoaderSimple' && widgetName === 'ckpt_name'
      ? ['release_model.safetensors']
      : undefined

  beforeEach(() => {
    mockUpdateModelsForNodeType.mockResolvedValue(undefined)
    mockGetAssets.mockReturnValue([])
  })

  it.for([
    {
      when: 'the Release lists the model',
      widget: makeAssetWidget('ckpt_name', 'release_model.safetensors'),
      options: releaseModelOptions,
      isMissing: false,
    },
    {
      when: 'the Release lists the model on an asset-supported combo',
      widget: makeComboWidget('ckpt_name', 'release_model.safetensors'),
      options: releaseModelOptions,
      isMissing: false,
    },
    {
      when: 'the Release does not list the model',
      widget: makeAssetWidget('ckpt_name', 'other_model.safetensors'),
      options: releaseModelOptions,
      isMissing: true,
    },
    {
      when: 'the editor runs on Comfy Cloud',
      widget: makeAssetWidget('ckpt_name', 'release_model.safetensors'),
      options: undefined,
      isMissing: true,
    },
  ])(
    'takes the model as missing: $isMissing, when $when',
    async ({ widget, options, isMissing }) => {
      const graph = makeGraph([makeNode(1, 'CheckpointLoaderSimple', [widget])])
      const candidates = scanAllModelCandidates(
        graph,
        () => true,
        undefined,
        options,
      )

      await verifyAssetSupportedCandidates(candidates)

      expect(candidates).toHaveLength(1)
      expect(candidates[0].isMissing).toBe(isMissing)
    },
  )
})

describe("while the page's deployment listing is slow", () => {
  beforeEach(() => {
    mockUpdateModelsForNodeType.mockResolvedValue(undefined)
    mockGetAssets.mockReturnValue([])
  })

  function scanReleaseModel(releaseModelOptions: ReleaseModelOptions) {
    const graph = makeGraph([
      makeNode(1, 'CheckpointLoaderSimple', [
        makeAssetWidget('ckpt_name', 'release_model.safetensors'),
      ]),
    ])
    return scanAllModelCandidates(
      graph,
      () => true,
      undefined,
      releaseModelOptions,
    )
  }

  it('takes the model the Release lists as present when the options answer after 6 seconds', async () => {
    const candidates = scanReleaseModel(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(['release_model.safetensors']), 6000),
        ),
    )

    const verifying = verifyAssetSupportedCandidates(candidates)
    await vi.advanceTimersByTimeAsync(6000)
    await verifying

    expect(candidates[0].isMissing).toBe(false)
    expect(mockUpdateModelsForNodeType).not.toHaveBeenCalled()
  })

  it('checks the model against the library when the Release options are unknown', async () => {
    const candidates = scanReleaseModel(async () => undefined)

    await verifyAssetSupportedCandidates(candidates)

    expect(candidates[0].isMissing).toBe(true)
    expect(mockUpdateModelsForNodeType).toHaveBeenCalledWith(
      'CheckpointLoaderSimple',
    )
  })

  it('settles at once when the scan is aborted before the options answer', async () => {
    const candidates = scanReleaseModel(
      (_nodeType, _widgetName, signal) =>
        new Promise((resolve) =>
          signal?.addEventListener('abort', () => resolve(undefined), {
            once: true,
          }),
        ),
    )
    const controller = new AbortController()

    const verifying = verifyAssetSupportedCandidates(
      candidates,
      controller.signal,
    )
    controller.abort()
    await verifying

    expect(candidates[0].isMissing).toBeUndefined()
    expect(mockUpdateModelsForNodeType).not.toHaveBeenCalled()
  })
})

describe('remote combo inventory', () => {
  function makeRemoteCombo(value: string) {
    const widget = makeComboWidget('file_name', value, ['0', '1'])
    const inventory: { status: ComboWidgetInventoryStatus } = {
      status: 'loading',
    }
    let release = () => {}
    const settled = new Promise<void>((resolve) => {
      release = resolve
    })
    registerComboWidgetInventory(widget, {
      getStatus: () => inventory.status,
      waitForSettled: () => settled,
    })
    const node = makeNode(1, 'RemoteFileNode', [widget])
    const nodes = [node]
    const graph = makeGraph(nodes)
    const settle = (status: ComboWidgetInventoryStatus, options: string[]) => {
      widget.options.values = options
      inventory.status = status
      release()
    }
    return {
      node,
      widget,
      settle,
      removeNode: () => nodes.splice(0),
      addNode: (replacement: LGraphNode) => nodes.push(replacement),
      scan: () => scanNodeModelCandidates(graph, node, noAssetSupport),
    }
  }

  it('defers a remote combo whose inventory is still loading', () => {
    const { scan } = makeRemoteCombo('selected.safetensors')

    const [candidate] = scan()

    expect(candidate.isMissing).toBeUndefined()
    expect(hasPendingVerification(candidate)).toBe(true)
  })

  it('confirms the value against the settled inventory', async () => {
    const found = makeRemoteCombo('selected.safetensors')
    const missing = makeRemoteCombo('other.safetensors')
    const candidates = [...found.scan(), ...missing.scan()]

    const verifying = verifyAssetSupportedCandidates(candidates)
    found.settle('ready', ['selected.safetensors'])
    missing.settle('ready', ['selected.safetensors', 'sub/other.safetensors'])
    await verifying

    expect(candidates.map((c) => c.isMissing)).toEqual([false, true])
    expect(candidates.map((c) => c.replacements)).toEqual([
      undefined,
      ['sub/other.safetensors'],
    ])
    expect(candidates.some(hasPendingVerification)).toBe(false)
  })

  it('reports each deferred candidate as soon as its own inventory settles', async () => {
    const first = makeRemoteCombo('first.safetensors')
    const second = makeRemoteCombo('second.safetensors')
    const candidates = [...first.scan(), ...second.scan()]
    const verified: MissingModelCandidate[] = []

    const verifying = verifyAssetSupportedCandidates(
      candidates,
      undefined,
      (candidate) => verified.push(candidate),
    )
    first.settle('ready', ['first.safetensors'])
    await vi.waitFor(() => expect(verified).toEqual([candidates[0]]))
    second.settle('ready', ['second.safetensors'])
    await verifying

    expect(verified).toEqual(candidates)
  })

  it('discards the deferred result when the selected value changed', async () => {
    const { widget, settle, scan } = makeRemoteCombo('selected.safetensors')
    const candidates = scan()
    widget.value = 'new-selection.safetensors'

    const verifying = verifyAssetSupportedCandidates(candidates)
    settle('ready', ['other.safetensors'])
    await verifying

    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('leaves the widget of a node removed before its inventory settles untouched', async () => {
    const { widget, settle, scan, removeNode } = makeRemoteCombo(
      'sub\\selected.safetensors',
    )
    const candidates = scan()
    removeNode()

    const verifying = verifyAssetSupportedCandidates(candidates)
    settle('ready', ['sub/selected.safetensors'])
    await verifying

    expect(widget.value).toBe('sub\\selected.safetensors')
    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('leaves the old widget untouched when a new node reuses its execution ID', async () => {
    const { widget, settle, scan, removeNode, addNode } = makeRemoteCombo(
      'sub\\selected.safetensors',
    )
    const candidates = scan()
    removeNode()
    addNode(
      makeNode(1, 'RemoteFileNode', [
        makeComboWidget('file_name', 'sub\\selected.safetensors'),
      ]),
    )

    const verifying = verifyAssetSupportedCandidates(candidates)
    settle('ready', ['sub/selected.safetensors'])
    await verifying

    expect(widget.value).toBe('sub\\selected.safetensors')
    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('corrects a shared definition value while a later host stays active', async () => {
    const widget = makeComboWidget('file_name', 'sub\\selected.safetensors')
    const inventory: { status: ComboWidgetInventoryStatus } = {
      status: 'loading',
    }
    let release = () => {}
    const settled = new Promise<void>((resolve) => {
      release = resolve
    })
    registerComboWidgetInventory(widget, {
      getStatus: () => inventory.status,
      waitForSettled: () => settled,
    })
    const firstHost = makeNode(3, 'SharedHost')
    const secondHost = makeNode(7, 'SharedHost')
    const interior = Object.assign(
      makeNode(5, 'RemoteFileNode', [widget], '3:5'),
      { _testActiveExecutionIds: ['7:5'] },
    )
    const graph = makeGraph([firstHost, secondHost, interior])
    const candidates = scanNodeModelCandidates(graph, interior, noAssetSupport)
    firstHost.mode = 4

    const verifying = verifyAssetSupportedCandidates(candidates)
    widget.options.values = ['sub/selected.safetensors']
    inventory.status = 'ready'
    release()
    await verifying

    expect(widget.value).toBe('sub/selected.safetensors')
  })

  it('corrects a promoted host value through a consumer that became active after the scan', async () => {
    const outerWidgetId = widgetId('graph', toNodeId(65), 'outer_ckpt')
    let release = () => {}
    const settled = new Promise<void>((resolve) => {
      release = resolve
    })
    const inventory: { status: ComboWidgetInventoryStatus } = {
      status: 'loading',
    }
    const sourceOptions: string[] = []
    const graph = makeNestedPromotedModelGraph({
      hostValue: 'sub\\selected.safetensors',
      sourceOptions,
      sourceInventory: {
        getStatus: () => inventory.status,
        waitForSettled: () => settled,
      },
      secondLeafExecutionId: '65:77:43',
    })
    const scannedConsumer = getNodeByExecutionId(graph, '65:77:42')
    const laterConsumer = getNodeByExecutionId(graph, '65:77:43')
    const host = getNodeByExecutionId(graph, '65')
    assert.exists(scannedConsumer)
    assert.exists(laterConsumer)
    assert.exists(host)
    laterConsumer.mode = 2
    const candidates = scanNodeModelCandidates(graph, host, noAssetSupport)
    laterConsumer.mode = 0
    scannedConsumer.mode = 2

    const verifying = verifyAssetSupportedCandidates(candidates)
    sourceOptions.push('sub/selected.safetensors')
    inventory.status = 'ready'
    release()
    await verifying

    expect(useWidgetValueStore().getWidget(outerWidgetId)?.value).toBe(
      'sub/selected.safetensors',
    )
  })

  it('corrects a nested promoted host value after the first owning host is bypassed', async () => {
    const outerWidgetId = widgetId('graph', toNodeId(65), 'outer_ckpt')
    let release = () => {}
    const settled = new Promise<void>((resolve) => {
      release = resolve
    })
    const inventory: { status: ComboWidgetInventoryStatus } = {
      status: 'loading',
    }
    const sourceOptions: string[] = []
    const firstOwner = makeNode(3, 'SharedHost')
    const graph = makeNestedPromotedModelGraph({
      hostValue: 'sub\\selected.safetensors',
      sourceOptions,
      sourceInventory: {
        getStatus: () => inventory.status,
        waitForSettled: () => settled,
      },
      outerExecutionId: '3:65',
      innerExecutionId: '3:65:77',
      leafExecutionId: '3:65:77:42',
      extraNodes: [firstOwner],
    })
    const host = getNodeByExecutionId(graph, '3:65')
    assert.exists(host)
    const candidates = scanNodeModelCandidates(graph, host, noAssetSupport)
    firstOwner.mode = 4

    const verifying = verifyAssetSupportedCandidates(candidates)
    sourceOptions.push('sub/selected.safetensors')
    inventory.status = 'ready'
    release()
    await verifying

    expect(candidates).toHaveLength(1)
    expect(useWidgetValueStore().getWidget(outerWidgetId)?.value).toBe(
      'sub/selected.safetensors',
    )
  })

  it('leaves a promoted host value untouched once its last consumer is muted', async () => {
    const outerWidgetId = widgetId('graph', toNodeId(65), 'outer_ckpt')
    let release = () => {}
    const settled = new Promise<void>((resolve) => {
      release = resolve
    })
    const inventory: { status: ComboWidgetInventoryStatus } = {
      status: 'loading',
    }
    const sourceOptions: string[] = []
    const graph = makeNestedPromotedModelGraph({
      hostValue: 'sub\\selected.safetensors',
      sourceOptions,
      sourceInventory: {
        getStatus: () => inventory.status,
        waitForSettled: () => settled,
      },
    })
    const host = getNodeByExecutionId(graph, '65')
    assert.exists(host)
    const candidates = scanNodeModelCandidates(graph, host, noAssetSupport)
    const inner = getNodeByExecutionId(graph, '65:77')
    assert.exists(inner)
    inner.mode = 4

    const verifying = verifyAssetSupportedCandidates(candidates)
    sourceOptions.push('sub/selected.safetensors')
    inventory.status = 'ready'
    release()
    await verifying

    expect(useWidgetValueStore().getWidget(outerWidgetId)?.value).toBe(
      'sub\\selected.safetensors',
    )
    expect(candidates[0].isMissing).toBeUndefined()
  })

  it('leaves the result open when the inventory fails to load', async () => {
    const { settle, scan } = makeRemoteCombo('selected.safetensors')
    const candidates = scan()

    const verifying = verifyAssetSupportedCandidates(candidates)
    settle('error', [])
    await verifying

    expect(candidates[0].isMissing).toBeUndefined()
  })
  it('keeps the deferred check on enriched copies', async () => {
    const { node, settle, scan } = makeRemoteCombo('selected.safetensors')
    Object.assign(node, {
      properties: {
        models: [
          {
            name: 'selected.safetensors',
            url: 'https://example.com/selected.safetensors',
            directory: 'checkpoints',
          },
        ],
      },
    })
    const [fromNode] = scan()
    const [fromWorkflow] = enrichWithEmbeddedMetadata(
      [fromNode],
      fromPartial<ComfyWorkflowJSON>({ nodes: [], links: [] }),
    )
    expect(fromNode.url).toBe('https://example.com/selected.safetensors')
    expect(hasPendingVerification(fromWorkflow)).toBe(true)

    const verifying = verifyAssetSupportedCandidates([fromWorkflow])
    settle('ready', ['selected.safetensors'])
    await verifying

    expect(fromWorkflow.isMissing).toBe(false)
  })

  it('releases the deferred check when the scan is aborted', async () => {
    const { scan } = makeRemoteCombo('selected.safetensors')
    const candidates = scan()
    const controller = new AbortController()

    const verifying = verifyAssetSupportedCandidates(
      candidates,
      controller.signal,
    )
    controller.abort()
    await verifying

    expect(candidates[0].isMissing).toBeUndefined()
    expect(hasPendingVerification(candidates[0])).toBe(false)
  })
})
