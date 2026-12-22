import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { describe, expect, it, onTestFinished } from 'vitest'
import { nextTick } from 'vue'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'

function stepsTooBig(nodeId: string | number) {
  return {
    [String(nodeId)]: {
      errors: [
        {
          type: 'value_bigger_than_max',
          message: 'Too big',
          details: '',
          extra_info: { input_name: 'steps' },
        },
      ],
      dependent_outputs: [],
      class_type: 'KSampler',
    },
  }
}

function syncedSubgraphGraph() {
  const subgraph = createTestSubgraph()
  const interiorNode = new LGraphNode('InnerNode')
  interiorNode.addInput('value', 'INT')
  subgraph.add(interiorNode)

  const subgraphNode = createTestSubgraphNode(subgraph, { id: 50 })
  const graph = subgraph.rootGraph
  graph.add(subgraphNode)

  const store = useExecutionErrorStore()
  store.syncLegacyErrorFlags(graph)
  return {
    graph,
    id: toRootGraphId(graph.id),
    interiorNode,
    subgraph,
    subgraphNode,
    store,
  }
}

describe('reconcileNodeErrorFlags (via syncLegacyErrorFlags)', () => {
  function graphWithNodes() {
    const graph = new LGraph()
    const nodeA = new LGraphNode('KSampler')
    nodeA.addInput('model', 'MODEL')
    nodeA.addInput('steps', 'INT')
    graph.add(nodeA)

    const nodeB = new LGraphNode('LoadCheckpoint')
    nodeB.addInput('ckpt_name', 'STRING')
    graph.add(nodeB)

    const settingStore = useSettingStore()
    settingStore.settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true

    return {
      graph,
      id: toRootGraphId(graph.id),
      nodeA,
      nodeB,
      store: useExecutionErrorStore(),
    }
  }

  function attachCanvas(graph: LGraph) {
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    onTestFinished(() => canvas.unbindEvents())
    canvas.dirty_canvas = false
    useCanvasStore().canvas = canvas
    return canvas
  }

  function setupGraphWithStore() {
    const setup = graphWithNodes()
    setup.store.syncLegacyErrorFlags(setup.graph)
    return setup
  }

  it('flags errors recorded before the graph was first synced', async () => {
    const { graph, id, nodeA, store } = graphWithNodes()
    store.recordNodeErrors(id, stepsTooBig(nodeA.id))
    await nextTick()

    store.syncLegacyErrorFlags(graph)
    await nextTick()

    expect(nodeA.has_errors).toBe(true)
  })

  it('follows the missing nodes warning for legacy has_errors flags', async () => {
    const { id, nodeA, nodeB } = setupGraphWithStore()
    const settingStore = useSettingStore()
    useMissingNodesErrorStore().setMissingNodeTypes(id, [
      { type: 'GoneNode', nodeId: String(nodeA.id), isReplaceable: false },
    ])
    await nextTick()
    expect(nodeA.has_errors).toBe(true)
    expect(nodeB.has_errors).toBeFalsy()

    settingStore.settingValues['Comfy.ErrorSystem.ShowMissingNodes'] = false
    await nextTick()
    expect(nodeA.has_errors).toBe(false)

    settingStore.settingValues['Comfy.ErrorSystem.ShowMissingNodes'] = true
    await nextTick()
    expect(nodeA.has_errors).toBe(true)

    settingStore.settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = false
    await nextTick()
    expect(nodeA.has_errors).toBe(true)
  })

  it('sets has_errors on nodes referenced in the graph node errors', async () => {
    const { id, nodeA, nodeB, store } = setupGraphWithStore()

    store.recordNodeErrors(id, stepsTooBig(nodeA.id))
    await nextTick()

    expect(nodeA.has_errors).toBe(true)
    expect(nodeB.has_errors).toBeFalsy()
  })

  it('sets slot hasErrors for inputs matching error input_name', async () => {
    const { id, nodeA, store } = setupGraphWithStore()

    store.recordNodeErrors(id, {
      [String(nodeA.id)]: {
        errors: [
          {
            type: 'required_input_missing',
            message: 'Missing',
            details: '',
            extra_info: { input_name: 'model' },
          },
        ],
        dependent_outputs: [],
        class_type: 'KSampler',
      },
    })
    await nextTick()

    expect(nodeA.inputs[0].hasErrors).toBe(true)
    expect(nodeA.inputs[1].hasErrors).toBe(false)
  })

  it.for([
    {
      viewing: 'the root graph',
      arrange: () => {
        const { graph, id, nodeA, store } = setupGraphWithStore()
        return { viewed: graph, id, store, nodeId: String(nodeA.id) }
      },
    },
    {
      viewing: 'a subgraph',
      arrange: () => {
        const { subgraph, id, interiorNode, store } = syncedSubgraphGraph()
        return { viewed: subgraph, id, store, nodeId: `50:${interiorNode.id}` }
      },
    },
  ])(
    'marks the viewed canvas dirty after a reconcile while viewing $viewing',
    async ({ arrange }) => {
      const { viewed, id, store, nodeId } = arrange()
      const canvas = attachCanvas(viewed)

      store.recordNodeErrors(id, stepsTooBig(nodeId))
      await nextTick()

      expect(canvas.dirty_canvas).toBe(true)
    },
  )

  it('clears has_errors and slot hasErrors when errors are removed', async () => {
    const { graph, id, nodeA, store } = setupGraphWithStore()

    store.recordNodeErrors(id, stepsTooBig(nodeA.id))
    await nextTick()
    expect(nodeA.has_errors).toBe(true)
    expect(nodeA.inputs[1].hasErrors).toBe(true)
    const canvas = attachCanvas(graph)

    store.recordNodeErrors(id, null)
    await nextTick()

    expect(nodeA.has_errors).toBeFalsy()
    expect(nodeA.inputs[1].hasErrors).toBe(false)
    expect(canvas.dirty_canvas).toBe(true)
  })

  it('ignores errors recorded for another root graph with the same node id', async () => {
    const { nodeA, store } = setupGraphWithStore()
    const otherGraph = new LGraph()
    const otherNode = new LGraphNode('KSampler')
    otherNode.addInput('steps', 'INT')
    otherNode.id = nodeA.id
    otherGraph.add(otherNode)
    store.syncLegacyErrorFlags(otherGraph)

    store.recordNodeErrors(
      toRootGraphId(otherGraph.id),
      stepsTooBig(otherNode.id),
    )
    await nextTick()

    expect(otherNode.has_errors).toBe(true)
    expect(nodeA.has_errors).toBeFalsy()
    expect(nodeA.inputs[1].hasErrors).toBeFalsy()
  })

  it('propagates has_errors to parent subgraph node', async () => {
    const { id, interiorNode, subgraphNode, store } = syncedSubgraphGraph()

    const interiorExecId = `${subgraphNode.id}:${interiorNode.id}`
    store.recordNodeErrors(id, {
      [interiorExecId]: {
        errors: [
          {
            type: 'required_input_missing',
            message: 'Missing',
            details: '',
            extra_info: { input_name: 'value' },
          },
        ],
        dependent_outputs: [],
        class_type: 'InnerNode',
      },
    })
    await nextTick()

    expect(interiorNode.has_errors).toBe(true)
    expect(interiorNode.inputs[0].hasErrors).toBe(true)
    expect(subgraphNode.has_errors).toBe(true)
  })

  it.for([
    { kind: 'model', showsErrorsTab: true, flagged: true },
    { kind: 'model', showsErrorsTab: false, flagged: false },
    { kind: 'media', showsErrorsTab: true, flagged: true },
    { kind: 'media', showsErrorsTab: false, flagged: false },
  ] as const)(
    'flags nodes with missing $kind: $flagged when the Errors tab shown is $showsErrorsTab',
    async ({ kind, showsErrorsTab, flagged }) => {
      const { id, nodeA, nodeB } = setupGraphWithStore()
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        showsErrorsTab
      const nodeId = String(nodeA.id)

      if (kind === 'model') {
        useMissingModelStore().setMissingModels(id, [
          {
            nodeId,
            nodeType: 'CheckpointLoader',
            widgetName: 'ckpt_name',
            isAssetSupported: false,
            name: 'missing.safetensors',
            isMissing: true,
          },
        ])
      } else {
        useMissingMediaStore().setMissingMedia(id, [
          {
            nodeId,
            nodeType: 'LoadImage',
            widgetName: 'image',
            mediaType: 'image',
            name: 'photo.png',
            isMissing: true,
          },
        ])
      }
      await nextTick()

      expect(!!nodeA.has_errors).toBe(flagged)
      expect(nodeB.has_errors).toBeFalsy()
    },
  )

  it('clears has_errors when missing models are removed', async () => {
    const { id, nodeA } = setupGraphWithStore()
    const missingModelStore = useMissingModelStore()

    missingModelStore.setMissingModels(id, [
      {
        nodeId: String(nodeA.id),
        nodeType: 'CheckpointLoader',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'missing.safetensors',
        isMissing: true,
      },
    ])
    await nextTick()
    expect(nodeA.has_errors).toBe(true)

    missingModelStore.clearMissingModels(id)
    await nextTick()
    expect(nodeA.has_errors).toBeFalsy()
  })

  it('flags parent subgraph node when interior node has missing model', async () => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    const { id, interiorNode, subgraphNode } = syncedSubgraphGraph()

    useMissingModelStore().setMissingModels(id, [
      {
        nodeId: `${subgraphNode.id}:${interiorNode.id}`,
        nodeType: 'CheckpointLoader',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'missing.safetensors',
        isMissing: true,
      },
    ])
    await nextTick()

    expect(interiorNode.has_errors).toBe(true)
    expect(subgraphNode.has_errors).toBe(true)
  })
})
