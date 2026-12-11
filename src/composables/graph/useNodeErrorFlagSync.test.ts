import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

function stepsTooBig(nodeId: string | number) {
  return {
    [String(nodeId)]: {
      errors: [
        {
          type: 'value_bigger_than_max',
          message: 'Too big',
          details: '',
          extra_info: { input_name: 'steps' }
        }
      ],
      dependent_outputs: [],
      class_type: 'KSampler'
    }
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
    subgraphNode,
    store
  }
}

describe('reconcileNodeErrorFlags (via syncLegacyErrorFlags)', () => {
  function setupGraphWithStore() {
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

    const store = useExecutionErrorStore()
    store.syncLegacyErrorFlags(graph)
    return { graph, id: toRootGraphId(graph.id), nodeA, nodeB, store }
  }

  it('follows the missing nodes warning for legacy has_errors flags', async () => {
    const { id, nodeA, nodeB } = setupGraphWithStore()
    const settingStore = useSettingStore()
    useMissingNodesErrorStore().setMissingNodeTypes(id, [
      { type: 'GoneNode', nodeId: String(nodeA.id), isReplaceable: false }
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
            extra_info: { input_name: 'model' }
          }
        ],
        dependent_outputs: [],
        class_type: 'KSampler'
      }
    })
    await nextTick()

    expect(nodeA.inputs[0].hasErrors).toBe(true)
    expect(nodeA.inputs[1].hasErrors).toBe(false)
  })

  it('clears has_errors and slot hasErrors when errors are removed', async () => {
    const { id, nodeA, store } = setupGraphWithStore()

    store.recordNodeErrors(id, stepsTooBig(nodeA.id))
    await nextTick()
    expect(nodeA.has_errors).toBe(true)
    expect(nodeA.inputs[1].hasErrors).toBe(true)

    store.recordNodeErrors(id, null)
    await nextTick()

    expect(nodeA.has_errors).toBeFalsy()
    expect(nodeA.inputs[1].hasErrors).toBe(false)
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
      stepsTooBig(otherNode.id)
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
            extra_info: { input_name: 'value' }
          }
        ],
        dependent_outputs: [],
        class_type: 'InnerNode'
      }
    })
    await nextTick()

    expect(interiorNode.has_errors).toBe(true)
    expect(interiorNode.inputs[0].hasErrors).toBe(true)
    expect(subgraphNode.has_errors).toBe(true)
  })

  it('sets has_errors on nodes with missing models', async () => {
    const { id, nodeA, nodeB } = setupGraphWithStore()
    const missingModelStore = useMissingModelStore()

    missingModelStore.setMissingModels(id, [
      {
        nodeId: String(nodeA.id),
        nodeType: 'CheckpointLoader',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'missing.safetensors',
        isMissing: true
      }
    ])
    await nextTick()

    expect(nodeA.has_errors).toBe(true)
    expect(nodeB.has_errors).toBeFalsy()
  })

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
        isMissing: true
      }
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
        isMissing: true
      }
    ])
    await nextTick()

    expect(interiorNode.has_errors).toBe(true)
    expect(subgraphNode.has_errors).toBe(true)
  })

  it('never reaches app.rootGraph, even while isGraphReady is stale', async () => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(true)
    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(undefined)
    const rootGraphAccess = vi
      .spyOn(app, 'rootGraph', 'get')
      .mockReturnValue(new LGraph())
    const graph = new LGraph()
    const store = useExecutionErrorStore()
    store.syncLegacyErrorFlags(graph)

    store.recordNodeErrors(toRootGraphId(graph.id), stepsTooBig('7'))
    await nextTick()

    expect(rootGraphAccess).not.toHaveBeenCalled()
  })
})
