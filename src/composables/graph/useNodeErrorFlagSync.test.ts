import { describe, expect, it, onTestFinished, vi } from 'vitest'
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
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'
import { nodeError } from '@/utils/__tests__/nodeErrorHelpers'

describe('reconcileNodeErrorFlags (via lastNodeErrors watcher)', () => {
  function setupGraphWithStore() {
    const graph = new LGraph()
    const nodeA = new LGraphNode('KSampler')
    nodeA.addInput('model', 'MODEL')
    nodeA.addInput('steps', 'INT')
    graph.add(nodeA)

    const nodeB = new LGraphNode('LoadCheckpoint')
    nodeB.addInput('ckpt_name', 'STRING')
    graph.add(nodeB)

    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(graph)

    const settingStore = useSettingStore()
    settingStore.settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true

    const store = useExecutionErrorStore()
    return { graph, nodeA, nodeB, store }
  }

  function attachCanvas(graph: LGraph) {
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    onTestFinished(() => canvas.unbindEvents())
    canvas.dirty_canvas = false
    return canvas
  }

  it('follows the missing nodes warning for legacy has_errors flags', async () => {
    const { nodeA, nodeB } = setupGraphWithStore()
    const settingStore = useSettingStore()
    useMissingNodesErrorStore().setMissingNodeTypes([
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

  it('sets has_errors on nodes referenced in lastNodeErrors', async () => {
    const { nodeA, nodeB, store } = setupGraphWithStore()

    store.recordNodeErrors({
      [String(nodeA.id)]: {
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
    })
    await nextTick()

    expect(nodeA.has_errors).toBe(true)
    expect(nodeB.has_errors).toBeFalsy()
  })

  it('sets slot hasErrors for inputs matching error input_name', async () => {
    const { nodeA, store } = setupGraphWithStore()

    store.recordNodeErrors({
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

  it('marks the foreground dirty when it sets has_errors, so the classic canvas draws the error ring at once', async () => {
    const { graph, nodeA, store } = setupGraphWithStore()
    const canvas = attachCanvas(graph)

    store.recordNodeErrors({
      [String(nodeA.id)]: nodeError(
        [
          {
            type: 'virtual_node_failed',
            message: 'Preset missing',
            details: 'Preset missing'
          }
        ],
        'KSampler'
      )
    })
    await nextTick()

    expect(nodeA.has_errors).toBe(true)
    expect(canvas.dirty_canvas).toBe(true)
  })

  it('clears has_errors and slot hasErrors and marks the foreground dirty when errors are removed', async () => {
    const { graph, nodeA, store } = setupGraphWithStore()

    store.recordNodeErrors({
      [String(nodeA.id)]: {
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
    })
    await nextTick()
    expect(nodeA.has_errors).toBe(true)
    expect(nodeA.inputs[1].hasErrors).toBe(true)
    const canvas = attachCanvas(graph)

    store.recordNodeErrors(null)
    await nextTick()

    expect(nodeA.has_errors).toBeFalsy()
    expect(nodeA.inputs[1].hasErrors).toBe(false)
    expect(canvas.dirty_canvas).toBe(true)
  })

  it('propagates has_errors to parent subgraph node', async () => {
    const subgraph = createTestSubgraph()
    const interiorNode = new LGraphNode('InnerNode')
    interiorNode.addInput('value', 'INT')
    subgraph.add(interiorNode)

    const subgraphNode = createTestSubgraphNode(subgraph, { id: 50 })
    const graph = subgraphNode.graph as LGraph
    graph.add(subgraphNode)

    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(graph)

    const store = useExecutionErrorStore()

    const interiorExecId = `${subgraphNode.id}:${interiorNode.id}`
    store.recordNodeErrors({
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
    const { nodeA, nodeB } = setupGraphWithStore()
    const missingModelStore = useMissingModelStore()

    missingModelStore.setMissingModels([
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
    const { nodeA } = setupGraphWithStore()
    const missingModelStore = useMissingModelStore()

    missingModelStore.setMissingModels([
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

    missingModelStore.clearMissingModels()
    await nextTick()
    expect(nodeA.has_errors).toBeFalsy()
  })

  it('flags parent subgraph node when interior node has missing model', async () => {
    const subgraph = createTestSubgraph()
    const interiorNode = new LGraphNode('CheckpointLoader')
    subgraph.add(interiorNode)

    const subgraphNode = createTestSubgraphNode(subgraph, { id: 50 })
    const graph = subgraphNode.graph as LGraph
    graph.add(subgraphNode)

    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(graph)

    const settingStore = useSettingStore()
    settingStore.settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true

    useExecutionErrorStore()
    const missingModelStore = useMissingModelStore()

    missingModelStore.setMissingModels([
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

  it('reads the root graph once, so a stale isGraphReady cannot reach app.rootGraph', async () => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(true)
    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(undefined)
    const rootGraphAccess = vi
      .spyOn(app, 'rootGraph', 'get')
      .mockReturnValue(new LGraph())
    const store = useExecutionErrorStore()

    store.recordNodeErrors({
      '7': {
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
    })
    await nextTick()

    expect(rootGraphAccess).not.toHaveBeenCalled()
  })
})
