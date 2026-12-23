import type { LGraph } from '@comfyorg/litegraph/litegraph'
import {
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@comfyorg/litegraph/litegraph'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { CORE_SETTINGS } from '@/platform/settings/constants/coreSettings'
import { useSettingStore } from '@/platform/settings/settingStore'
import '@/scripts/changeTracker'

vi.mock(import('@comfyorg/litegraph/utils/graphTraversalUtil'), () => ({
  collectAllNodes: vi.fn(),
  getExecutionIdByNode: vi.fn(),
}))

vi.mock(import('@comfyorg/litegraph/utils/cnrIdUtil'), {
  spy: true,
})

vi.mock(import('@/i18n'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
  isDesktop: false,
  isNightly: false,
}))

vi.mock<unknown>(import('@/scripts/app'), () => ({ app: {} }))

import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { getCnrIdFromNode } from '@comfyorg/litegraph/utils/cnrIdUtil'
import {
  collectAllNodes,
  getExecutionIdByNode,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { provideViewedRootGraph } from '@/platform/workflow/management/viewedRootGraph'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

import { rescanAndSurfaceMissingNodes } from './missingNodeScan'

function mockNode(
  id: number,
  type: string,
  overrides: Record<string, unknown> = {},
): LGraphNode {
  return fromAny<LGraphNode, unknown>({
    id,
    type,
    last_serialization: { type },
    ...overrides,
  })
}

const ROOT_GRAPH_ID = toRootGraphId('8b3e6d1a-4f2c-4a9e-b7d0-1c5e9a3f6b2d')

function mockGraph(): LGraph {
  return fromAny<LGraph, unknown>({ id: ROOT_GRAPH_ID })
}

function getMissingNodesError(
  store: ReturnType<typeof useMissingNodesErrorStore>,
) {
  const error = store.missingNodesErrorFor(ROOT_GRAPH_ID)
  if (!error) throw new Error('Expected missingNodesError to be defined')
  return error
}

beforeEach(() => {
  vi.mocked(useSettingStore().get).mockImplementation(() => true)
})

describe('scanMissingNodes (via rescanAndSurfaceMissingNodes)', () => {
  it.for([
    { owner: 'an open workflow', ownedByOpenWorkflow: true },
    { owner: 'no workflow', ownedByOpenWorkflow: false },
  ])(
    'restores a missing-node offer on a root graph owned by $owner after enabling suggestions without rescanning',
    async ({ ownedByOpenWorkflow }) => {
      const settingId = 'Comfy.NodeReplacement.Enabled'
      const settings = useSettingStore()
      const setting = CORE_SETTINGS.find(({ id }) => id === settingId)
      if (!setting) throw new Error(`Missing setting ${settingId}`)
      vi.mocked(settings.get).mockImplementation((id) =>
        id === settingId ? settings.settingValues[settingId] : true,
      )
      settings.settingValues[settingId] = false
      LiteGraph.registerNodeType(
        'PrimitiveBoolean',
        class extends LGraphNode {},
      )
      vi.mocked(collectAllNodes).mockReturnValue([
        mockNode(1, 'BooleanBasic', {
          last_serialization: {
            type: 'BooleanBasic',
            properties: { cnr_id: 'controlaltai-nodes' },
            outputs: [{ type: 'BOOLEAN' }],
            widgets_values: [false],
          },
        }),
      ])
      const graph = mockGraph()
      Object.assign(useWorkflowStore(), {
        openWorkflows: ownedByOpenWorkflow
          ? [fromPartial<ComfyWorkflow>({ graph })]
          : [],
      })
      rescanAndSurfaceMissingNodes(graph)
      const warnings = useMissingNodesErrorStore()
      expect(
        warnings.missingNodesErrorFor(ROOT_GRAPH_ID)?.nodeTypes,
      ).toMatchObject([{ type: 'BooleanBasic', isReplaceable: false }])

      settings.settingValues[settingId] = true
      await setting.onChange?.(true, false)
      expect(
        warnings.missingNodesErrorFor(ROOT_GRAPH_ID)?.nodeTypes,
      ).toMatchObject([
        {
          type: 'BooleanBasic',
          replacement: { new_node_id: 'PrimitiveBoolean' },
        },
      ])

      settings.settingValues[settingId] = false
      await setting.onChange?.(false, true)
      expect(
        warnings.missingNodesErrorFor(ROOT_GRAPH_ID)?.nodeTypes,
      ).toMatchObject([
        { type: 'BooleanBasic', isReplaceable: false, replacement: undefined },
      ])
    },
  )

  it('returns empty when all nodes are registered', () => {
    const reg = LiteGraph.registered_node_types as Record<string, unknown>
    reg['KSampler'] = {}

    vi.mocked(collectAllNodes).mockReturnValue([mockNode(1, 'KSampler')])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    expect(store.missingNodesErrorFor(ROOT_GRAPH_ID)).toBeNull()
  })

  it('reports a placeholder for a subgraph type only another workflow defines', () => {
    const subgraphType = '00000000-0000-4000-8000-0000000004c1'
    Reflect.set(
      LiteGraph.registered_node_types,
      subgraphType,
      class extends SubgraphNode {},
    )
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)
    vi.mocked(collectAllNodes).mockReturnValue([
      mockNode(1, subgraphType, { isSubgraphNode: () => false }),
      mockNode(2, subgraphType, { isSubgraphNode: () => true }),
    ])

    rescanAndSurfaceMissingNodes(mockGraph())

    expect(
      getMissingNodesError(useMissingNodesErrorStore()).nodeTypes,
    ).toMatchObject([{ type: subgraphType, nodeId: '1' }])
  })

  it('clears an absorbed missing-node prompt when a rescan finds none', () => {
    const missingNodesStore = useMissingNodesErrorStore()
    missingNodesStore.surfaceMissingNodes(ROOT_GRAPH_ID, [
      {
        type: 'MissingNode',
        nodeId: '1',
        isReplaceable: false,
      },
    ])
    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordPromptError(ROOT_GRAPH_ID, {
      type: 'missing_node_type',
      message: 'MissingNode is unavailable',
      details: '',
    })
    vi.mocked(collectAllNodes).mockReturnValue([])

    rescanAndSurfaceMissingNodes(mockGraph())

    expect(missingNodesStore.missingNodesErrorFor(ROOT_GRAPH_ID)).toBeNull()
    expect(executionErrorStore.promptErrorFor(ROOT_GRAPH_ID)).toBeNull()
  })

  it.for([
    { place: 'on the canvas', viewedRootGraphId: ROOT_GRAPH_ID, opens: true },
    {
      place: 'in the background',
      viewedRootGraphId: toRootGraphId('0f4c2b9e-7a1d-4e3b-9c8f-5d6a2e1b7c40'),
      opens: false,
    },
  ])(
    'opens the overlay for newly found missing nodes only when the graph is $place',
    ({ viewedRootGraphId, opens }) => {
      vi.mocked(collectAllNodes).mockReturnValue([mockNode(1, 'OldNode')])
      vi.mocked(getExecutionIdByNode).mockReturnValue(null)
      onTestFinished(
        provideViewedRootGraph(() =>
          fromAny<LGraph, unknown>({ id: viewedRootGraphId }),
        ),
      )

      rescanAndSurfaceMissingNodes(mockGraph())

      expect([
        getMissingNodesError(useMissingNodesErrorStore()).nodeTypes.length,
        useErrorOverlayStore().isErrorOverlayOpenFor(ROOT_GRAPH_ID),
      ]).toEqual([1, opens])
    },
  )

  it('detects unregistered nodes as missing', () => {
    vi.mocked(collectAllNodes).mockReturnValue([
      mockNode(1, 'OldNode'),
      mockNode(2, 'AnotherOldNode'),
    ])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    expect(error.nodeTypes).toHaveLength(2)
  })

  it('skips registered nodes and lists only unregistered', () => {
    const reg = LiteGraph.registered_node_types as Record<string, unknown>
    reg['RegisteredNode'] = {}

    vi.mocked(collectAllNodes).mockReturnValue([
      mockNode(1, 'RegisteredNode'),
      mockNode(2, 'UnregisteredNode'),
    ])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    expect(error.nodeTypes).toHaveLength(1)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.type).toBe('UnregisteredNode')
  })

  it('uses executionId when available for nodeId', () => {
    vi.mocked(collectAllNodes).mockReturnValue([mockNode(1, 'Missing')])
    vi.mocked(getExecutionIdByNode).mockReturnValue(
      createNodeExecutionId([toNodeId('exec-42')]),
    )

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.nodeId).toBe('exec-42')
  })

  it('falls back to node.id when executionId is null', () => {
    vi.mocked(collectAllNodes).mockReturnValue([mockNode(99, 'Missing')])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.nodeId).toBe('99')
  })

  it('populates cnrId from getCnrIdFromNode', () => {
    vi.mocked(collectAllNodes).mockReturnValue([mockNode(1, 'Missing')])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)
    vi.mocked(getCnrIdFromNode).mockReturnValue('comfy-nodes/my-pack')

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.cnrId).toBe(
      'comfy-nodes/my-pack',
    )
  })

  it('marks node as replaceable when replacement exists', () => {
    vi.mocked(collectAllNodes).mockReturnValue([mockNode(1, 'OldNode')])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    const replacementStore = useNodeReplacementStore()
    replacementStore.replacements = {
      OldNode: [
        {
          old_node_id: 'OldNode',
          new_node_id: 'NewNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        },
      ],
    }

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.isReplaceable).toBe(true)
    expect(
      typeof missing !== 'string' && missing.replacement?.new_node_id,
    ).toBe('NewNode')
  })

  it('marks node as not replaceable when no replacement', () => {
    vi.mocked(collectAllNodes).mockReturnValue([mockNode(1, 'OldNode')])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.isReplaceable).toBe(false)
  })

  it('skips muted nodes (mode NEVER = 2)', () => {
    vi.mocked(collectAllNodes).mockReturnValue([
      mockNode(1, 'MutedNode', { mode: 2 }),
    ])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    expect(store.missingNodesErrorFor(ROOT_GRAPH_ID)).toBeNull()
  })

  it('skips bypassed nodes (mode BYPASS = 4)', () => {
    vi.mocked(collectAllNodes).mockReturnValue([
      mockNode(1, 'BypassedNode', { mode: 4 }),
    ])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    expect(store.missingNodesErrorFor(ROOT_GRAPH_ID)).toBeNull()
  })

  it('detects active nodes (mode ALWAYS = 0) as missing', () => {
    vi.mocked(collectAllNodes).mockReturnValue([
      mockNode(1, 'ActiveMissingNode', { mode: 0 }),
    ])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    expect(error.nodeTypes).toHaveLength(1)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.type).toBe(
      'ActiveMissingNode',
    )
  })

  it('uses last_serialization.type over node.type', () => {
    const node = mockNode(1, 'LiveType')
    node.last_serialization = fromPartial<LGraphNode['last_serialization']>({
      type: 'OriginalType',
    })
    vi.mocked(collectAllNodes).mockReturnValue([node])
    vi.mocked(getExecutionIdByNode).mockReturnValue(null)

    rescanAndSurfaceMissingNodes(mockGraph())

    const store = useMissingNodesErrorStore()
    const error = getMissingNodesError(store)
    const missing = error.nodeTypes[0]
    expect(typeof missing !== 'string' && missing.type).toBe('OriginalType')
  })
})
