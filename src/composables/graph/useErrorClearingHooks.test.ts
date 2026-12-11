import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { installErrorClearingHooks } from '@/composables/graph/useErrorClearingHooks'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import {
  LGraphEventMode,
  NodeSlotType
} from '@comfyorg/graph-model/globalEnums'
import {
  createMissingMediaCandidate,
  createPromotedMediaRuntime,
  createPromotedMissingMediaCandidate,
  deferMediaVerification
} from '@/platform/workflowErrors/missingMedia/__fixtures__/promotedMedia'
import * as missingMediaScan from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import * as missingModelScan from '@/platform/workflowErrors/missingModel/missingModelScan'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { cloudReleaseModelOptions } from '@/platform/workflowErrors/missingModel/releaseModelOptions'
import { app } from '@/scripts/app'
import { useToast } from '@/components/ui/toast/toastStore'
import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { releaseRootGraph } from '@/core/graph/rootGraphRelease'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { seedRequiredInputMissingNodeError } from '@/utils/__tests__/executionErrorTestUtils'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(
  import('@/platform/workflowErrors/missingModel/releaseModelOptions'),
  () => ({
    cloudReleaseModelOptions: vi.fn(),
    releaseModelOptions: vi.fn()
  })
)

function rootIdOf(graph: LGraph): RootGraphId {
  return toRootGraphId(graph.rootGraph.id)
}

function stubAppRootGraph(graph: LGraph | undefined) {
  vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(graph)
}

function createNestedSubgraphRuntime() {
  const rootGraph = new LGraph()
  const outerSubgraph = createTestSubgraph({ rootGraph })
  const innerSubgraph = createTestSubgraph({ rootGraph })
  const leafNode = new LGraphNode('CheckpointLoaderSimple')
  innerSubgraph.add(leafNode)

  const innerSubgraphNode = createTestSubgraphNode(innerSubgraph, {
    parentGraph: outerSubgraph,
    id: 77
  })
  outerSubgraph.add(innerSubgraphNode)

  const outerSubgraphNode = createTestSubgraphNode(outerSubgraph, {
    parentGraph: rootGraph,
    id: 65
  })
  rootGraph.add(outerSubgraphNode)

  return {
    rootGraph,
    outerSubgraph,
    innerSubgraph,
    leafNode,
    innerSubgraphNode,
    outerSubgraphNode
  }
}

function createSelfReferencingSubgraphRuntime() {
  const rootGraph = new LGraph()
  const cyclicSubgraph: Subgraph = createTestSubgraph({ rootGraph })

  const innerSelfReference = createTestSubgraphNode(cyclicSubgraph, {
    parentGraph: cyclicSubgraph,
    id: 101
  })
  cyclicSubgraph.add(innerSelfReference)

  const hostNode = createTestSubgraphNode(cyclicSubgraph, {
    parentGraph: rootGraph,
    id: 102
  })

  return { rootGraph, cyclicSubgraph, innerSelfReference, hostNode }
}

function setNodeMode(
  graph: LGraph,
  node: LGraphNode,
  newMode: LGraphEventMode
): void {
  const oldMode = node.mode
  node.mode = newMode
  graph.onTrigger?.({
    type: 'node:property:changed',
    nodeId: node.id,
    property: 'mode',
    oldValue: oldMode,
    newValue: newMode
  })
}

async function startPendingPromotedMediaVerification() {
  const {
    rootGraph,
    hosts: [outerHost],
    sourceNodes: [leafNode]
  } = createPromotedMediaRuntime({ depth: 2, hostValue: 'pending.png' })
  outerHost.mode = LGraphEventMode.BYPASS
  stubAppRootGraph(rootGraph)

  const pendingCandidate = {
    ...createPromotedMissingMediaCandidate(outerHost),
    isMissing: undefined
  }
  vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([])
  vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockImplementation(
    (_rootGraph, node) => (node === outerHost ? [pendingCandidate] : [])
  )
  const { verifySpy, resolveVerification } = deferMediaVerification()

  installErrorClearingHooks(rootGraph)
  setNodeMode(rootGraph, outerHost, LGraphEventMode.ALWAYS)
  await vi.waitFor(() => expect(verifySpy).toHaveBeenCalled())

  return {
    rootGraph,
    outerHost,
    leafNode,
    pendingCandidate,
    resolveVerification
  }
}

describe('Connection error clearing via onConnectionsChange', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  function createGraphWithInput() {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addWidget('string', 'prompt', 'hello', () => undefined, {})
    node.addInput('clip', 'CLIP')
    graph.add(node)
    return { graph, node }
  }

  it('clears simple node error when INPUT is connected', () => {
    const { graph, node } = createGraphWithInput()
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    stubAppRootGraph(graph)
    seedRequiredInputMissingNodeError(
      store,
      rootIdOf(graph),
      createNodeExecutionId([node.id]),
      'clip'
    )

    node.onConnectionsChange!(NodeSlotType.INPUT, 0, true, null, node.inputs[0])

    expect(store.nodeErrorsFor(rootIdOf(graph))).toBeNull()
  })

  it('does not clear errors on disconnection', () => {
    const { graph, node } = createGraphWithInput()
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    seedRequiredInputMissingNodeError(
      store,
      rootIdOf(graph),
      createNodeExecutionId([node.id]),
      'clip'
    )

    node.onConnectionsChange!(
      NodeSlotType.INPUT,
      0,
      false,
      null,
      node.inputs[0]
    )

    expect(store.nodeErrorsFor(rootIdOf(graph))).not.toBeNull()
  })

  it('does not clear errors on OUTPUT connection', () => {
    const { graph, node } = createGraphWithInput()
    node.addOutput('out', 'CLIP')
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    seedRequiredInputMissingNodeError(
      store,
      rootIdOf(graph),
      createNodeExecutionId([node.id]),
      'clip'
    )

    node.onConnectionsChange!(
      NodeSlotType.OUTPUT,
      0,
      true,
      null,
      node.outputs[0]
    )

    expect(store.nodeErrorsFor(rootIdOf(graph))).not.toBeNull()
  })

  it('clears errors for pure input slots without widget property', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addInput('model', 'MODEL')
    graph.add(node)
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    stubAppRootGraph(graph)
    seedRequiredInputMissingNodeError(
      store,
      rootIdOf(graph),
      createNodeExecutionId([node.id]),
      'model'
    )

    node.onConnectionsChange!(NodeSlotType.INPUT, 0, true, null, node.inputs[0])

    expect(store.nodeErrorsFor(rootIdOf(graph))).toBeNull()
  })
})

describe('Widget change error clearing via onWidgetChanged', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  it('clears simple error when widget value changes to valid range', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addWidget('number', 'steps', 20, () => undefined, {
      min: 1,
      max: 100
    })
    graph.add(node)
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    stubAppRootGraph(graph)
    store.recordNodeErrors(rootIdOf(graph), {
      [String(node.id)]: {
        errors: [
          {
            type: 'value_bigger_than_max',
            message: 'Too big',
            details: '',
            extra_info: { input_name: 'steps' }
          }
        ],
        dependent_outputs: [],
        class_type: 'TestNode'
      }
    })

    node.onWidgetChanged!.call(node, 'steps', 50, 20, node.widgets![0])

    expect(store.nodeErrorsFor(rootIdOf(graph))).toBeNull()
  })

  it('retains error when widget value is still out of range', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addWidget('number', 'steps', 20, () => undefined, {
      min: 1,
      max: 100
    })
    graph.add(node)
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    stubAppRootGraph(graph)
    store.recordNodeErrors(rootIdOf(graph), {
      [String(node.id)]: {
        errors: [
          {
            type: 'value_bigger_than_max',
            message: 'Too big',
            details: '',
            extra_info: { input_name: 'steps' }
          }
        ],
        dependent_outputs: [],
        class_type: 'TestNode'
      }
    })

    node.onWidgetChanged!.call(node, 'steps', 150, 20, node.widgets![0])

    expect(store.nodeErrorsFor(rootIdOf(graph))).not.toBeNull()
  })

  it('clears only the edited root graph errors when another root graph records the same node', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addWidget('number', 'steps', 20, () => undefined, {
      min: 1,
      max: 100
    })
    graph.add(node)
    const otherGraph = new LGraph()
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    const outOfRangeSteps = {
      [String(node.id)]: {
        errors: [
          {
            type: 'value_bigger_than_max',
            message: 'Too big',
            details: '',
            extra_info: { input_name: 'steps' }
          }
        ],
        dependent_outputs: [],
        class_type: 'TestNode'
      }
    }
    store.recordNodeErrors(rootIdOf(graph), outOfRangeSteps)
    store.recordNodeErrors(rootIdOf(otherGraph), outOfRangeSteps)

    node.onWidgetChanged!.call(node, 'steps', 50, 20, node.widgets![0])

    expect(store.nodeErrorsFor(rootIdOf(graph))).toBeNull()
    expect(store.nodeErrorsFor(rootIdOf(otherGraph))).toEqual(outOfRangeSteps)
  })

  it('clears missing media when an upload emits onWidgetChanged', () => {
    const graph = new LGraph()
    const node = new LGraphNode('LoadImage', 'LoadImage')
    const widget = node.addWidget(
      'combo',
      'image',
      'missing.png',
      () => undefined,
      { values: [] }
    )
    graph.add(node)
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    const mediaStore = useMissingMediaStore()
    stubAppRootGraph(graph)
    seedRequiredInputMissingNodeError(
      store,
      rootIdOf(graph),
      createNodeExecutionId([node.id]),
      'image'
    )
    mediaStore.setMissingMedia(rootIdOf(graph), [
      {
        nodeId: String(node.id),
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'missing.png',
        isMissing: true
      } satisfies MissingMediaCandidate
    ])

    node.onWidgetChanged!.call(
      node,
      'image',
      'uploaded.png',
      'missing.png',
      widget
    )

    expect(store.nodeErrorsFor(rootIdOf(graph))).toBeNull()
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(graph))).toBeNull()
  })
})

describe('installErrorClearingHooks lifecycle', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  it('propagates hooks to nodes added after installation', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addInput('value', 'INT')
    graph.add(node)
    installErrorClearingHooks(graph)

    // Add a new node after hooks are installed
    const lateNode = new LGraphNode('late')
    lateNode.addInput('value', 'INT')
    graph.add(lateNode)

    // The late-added node should have error-clearing hooks
    expect(lateNode.onConnectionsChange).toBeDefined()
    expect(lateNode.onWidgetChanged).toBeDefined()

    // Verify the hooks actually work
    const store = useExecutionErrorStore()
    stubAppRootGraph(graph)
    seedRequiredInputMissingNodeError(
      store,
      rootIdOf(graph),
      createNodeExecutionId([lateNode.id]),
      'value'
    )

    lateNode.onConnectionsChange!(
      NodeSlotType.INPUT,
      0,
      true,
      null,
      lateNode.inputs[0]
    )

    expect(store.nodeErrorsFor(rootIdOf(graph))).toBeNull()
  })

  it('stops hooking added nodes after cleanup, leaving onNodeAdded alone', () => {
    const graph = new LGraph()
    const originalHook = vi.fn()
    graph.onNodeAdded = originalHook

    const cleanup = installErrorClearingHooks(graph)
    expect(graph.onNodeAdded).toBe(originalHook)

    const hooked = new LGraphNode('hooked')
    hooked.onConnectionsChange = vi.fn()
    graph.add(hooked)
    expect(graph.onNodeAdded).toBe(originalHook)

    cleanup()

    const afterCleanup = new LGraphNode('after-cleanup')
    const untouched = vi.fn()
    afterCleanup.onConnectionsChange = untouched
    graph.add(afterCleanup)

    expect(afterCleanup.onConnectionsChange).toBe(untouched)
  })

  it('restores original node callbacks when a node is removed', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addInput('clip', 'CLIP')
    node.addWidget('number', 'steps', 20, () => undefined, {})
    const originalOnConnectionsChange = vi.fn()
    const originalOnWidgetChanged = vi.fn()
    node.onConnectionsChange = originalOnConnectionsChange
    node.onWidgetChanged = originalOnWidgetChanged
    graph.add(node)

    installErrorClearingHooks(graph)

    // Callbacks should be chained (not the originals)
    expect(node.onConnectionsChange).not.toBe(originalOnConnectionsChange)
    expect(node.onWidgetChanged).not.toBe(originalOnWidgetChanged)

    graph.remove(node)

    // Original callbacks should be restored
    expect(node.onConnectionsChange).toBe(originalOnConnectionsChange)
    expect(node.onWidgetChanged).toBe(originalOnWidgetChanged)
  })

  it('does not double-wrap callbacks when installErrorClearingHooks is called twice', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    node.addInput('clip', 'CLIP')
    graph.add(node)

    installErrorClearingHooks(graph)
    const chainedAfterFirst = node.onConnectionsChange

    // Install again on the same graph — should be a no-op for existing nodes
    installErrorClearingHooks(graph)
    expect(node.onConnectionsChange).toBe(chainedAfterFirst)
  })

  it('restores hooks when disposing a retained self-referencing subgraph', () => {
    const { rootGraph, hostNode, innerSelfReference } =
      createSelfReferencingSubgraphRuntime()
    const originalHostCallback = hostNode.onConnectionsChange
    const originalInnerCallback = innerSelfReference.onConnectionsChange
    const cleanup = installErrorClearingHooks(rootGraph)

    expect(() => rootGraph.add(hostNode)).not.toThrow()
    expect(hostNode.onConnectionsChange).not.toBe(originalHostCallback)
    expect(innerSelfReference.onConnectionsChange).not.toBe(
      originalInnerCallback
    )

    cleanup()

    expect(hostNode.onConnectionsChange).toBe(originalHostCallback)
    expect(innerSelfReference.onConnectionsChange).toBe(originalInnerCallback)
  })

  it('restores hooks when disposing a retained ancestor subgraph cycle', () => {
    const rootGraph = new LGraph()
    const first = createTestSubgraph({ rootGraph })
    const second = createTestSubgraph({ rootGraph })
    const back = createTestSubgraphNode(first, {
      parentGraph: second,
      id: 30
    })
    second.add(back)
    const middle = createTestSubgraphNode(second, {
      parentGraph: first,
      id: 20
    })
    first.add(middle)
    const host = createTestSubgraphNode(first, {
      parentGraph: rootGraph,
      id: 10
    })
    rootGraph.add(host)
    const nodes = [host, middle, back]
    const originals = nodes.map((node) => node.onConnectionsChange)

    const cleanup = installErrorClearingHooks(rootGraph)

    expect(
      nodes.map((node, index) => node.onConnectionsChange === originals[index])
    ).toEqual([false, false, false])

    cleanup()

    expect(nodes.map((node) => node.onConnectionsChange)).toEqual(originals)
  })

  it('restores hooks without stack-overflowing when a self-referencing subgraph host is removed', () => {
    const { rootGraph, hostNode, innerSelfReference } =
      createSelfReferencingSubgraphRuntime()
    const originalOnConnectionsChange = hostNode.onConnectionsChange
    const originalInnerOnConnectionsChange =
      innerSelfReference.onConnectionsChange

    const cleanup = installErrorClearingHooks(rootGraph)
    rootGraph.add(hostNode)

    expect(() => rootGraph.remove(hostNode)).not.toThrow()
    expect(hostNode.onConnectionsChange).toBe(originalOnConnectionsChange)
    expect(innerSelfReference.onConnectionsChange).toBe(
      originalInnerOnConnectionsChange
    )

    cleanup()
  })

  it('scans added-node missing models after widget values are restored', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const node = new LGraphNode(
      'CheckpointLoaderSimple',
      'CheckpointLoaderSimple'
    )
    const widget = node.addWidget('combo', 'ckpt_name', '', () => undefined, {
      values: []
    })

    graph.add(node)
    widget.value = 'fake_model.safetensors'

    await Promise.resolve()

    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toEqual([expect.objectContaining({ name: 'fake_model.safetensors' })])
  })

  it('scans added-node missing models before the deferred media scan', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const modelScan = vi
      .spyOn(missingModelScan, 'scanNodeModelCandidates')
      .mockImplementation((_rootGraph, node) => [
        {
          nodeId: String(node.id),
          nodeType: node.type,
          widgetName: 'ckpt_name',
          isAssetSupported: false,
          name: 'fake_model.safetensors',
          directory: 'checkpoints',
          isMissing: true
        } satisfies MissingModelCandidate
      ])
    const mediaScan = vi
      .spyOn(missingMediaScan, 'scanNodeMediaCandidates')
      .mockReturnValue([])
    installErrorClearingHooks(graph)

    const node = new LGraphNode(
      'CheckpointLoaderSimple',
      'CheckpointLoaderSimple'
    )
    graph.add(node)

    await Promise.resolve()

    expect(modelScan).toHaveBeenCalledOnce()
    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toEqual([expect.objectContaining({ name: 'fake_model.safetensors' })])
    expect(mediaScan).not.toHaveBeenCalled()

    await Promise.resolve()

    expect(mediaScan).toHaveBeenCalledTimes(1)
    expect(modelScan.mock.invocationCallOrder[0]).toBeLessThan(
      mediaScan.mock.invocationCallOrder[0]
    )
  })

  it('does not surface added-node missing media when upload state is marked between deferred scans', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([])
    const mediaScan = vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates')
    installErrorClearingHooks(graph)

    const node = new LGraphNode('LoadVideo', 'LoadVideo')
    node.addWidget('combo', 'file', 'uploading.mp4', () => undefined, {
      values: []
    })

    graph.add(node)
    await Promise.resolve()
    node.isUploading = true
    await Promise.resolve()

    expect(
      useMissingMediaStore().missingMediaCandidatesFor(rootIdOf(graph))
    ).toBeNull()
    expect(mediaScan).toHaveBeenCalledOnce()
  })

  it('keeps an added-node scan pending until async verification settles', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const candidate: MissingModelCandidate = {
      nodeId: '1',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      name: 'pending.safetensors',
      isAssetSupported: true,
      isMissing: undefined
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      candidate
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])
    let resolveVerification: () => void = () => undefined
    vi.spyOn(
      missingModelScan,
      'verifyAssetSupportedCandidates'
    ).mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        resolveVerification = resolve
      })
      candidate.isMissing = true
    })
    installErrorClearingHooks(graph)

    const node = new LGraphNode('CheckpointLoaderSimple')
    node.id = toNodeId(1)
    node.addWidget(
      'combo',
      'ckpt_name',
      'pending.safetensors',
      () => undefined,
      { values: [] }
    )
    graph.add(node)

    const store = useExecutionErrorStore()
    const executionId = createNodeExecutionId([node.id])
    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(true)

    await vi.waitFor(() =>
      expect(
        missingModelScan.verifyAssetSupportedCandidates
      ).toHaveBeenCalledOnce()
    )
    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(true)

    resolveVerification()
    await vi.waitFor(() =>
      expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(false)
    )
    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toEqual([candidate])
  })

  it('waits for started verification when a later scan stage fails', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const candidate: MissingModelCandidate = {
      nodeId: '1',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      name: 'pending.safetensors',
      isAssetSupported: true,
      isMissing: undefined
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      candidate
    ])
    const scanError = new Error('Malformed media widget')
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockImplementation(
      () => {
        throw scanError
      }
    )
    let resolveVerification: () => void = () => undefined
    vi.spyOn(
      missingModelScan,
      'verifyAssetSupportedCandidates'
    ).mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        resolveVerification = resolve
      })
    })
    installErrorClearingHooks(graph)

    const node = new LGraphNode('CheckpointLoaderSimple')
    node.id = toNodeId(1)
    graph.add(node)
    const store = useExecutionErrorStore()
    const executionId = createNodeExecutionId([node.id])

    await vi.waitFor(() =>
      expect(
        missingModelScan.verifyAssetSupportedCandidates
      ).toHaveBeenCalledOnce()
    )
    await Promise.resolve()
    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(true)
    expect(console.warn).not.toHaveBeenCalledWith(
      '[useErrorClearingHooks] added-node scan failed:',
      scanError
    )

    resolveVerification()
    await vi.waitFor(() =>
      expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(false)
    )
    expect(console.warn).toHaveBeenCalledWith(
      '[useErrorClearingHooks] added-node scan failed:',
      scanError
    )
  })

  it('releases a pending added-node scan when hooks are disposed', () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const cleanup = installErrorClearingHooks(graph)
    const node = new LGraphNode('test')
    graph.add(node)

    const store = useExecutionErrorStore()
    const executionId = createNodeExecutionId([node.id])
    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(true)

    cleanup()

    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(false)
  })

  it('continues async verification after hooks are disposed', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const candidate: MissingModelCandidate = {
      nodeId: '1',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      name: 'pending.safetensors',
      isAssetSupported: true,
      isMissing: undefined
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      candidate
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])
    let resolveVerification: () => void = () => undefined
    vi.spyOn(
      missingModelScan,
      'verifyAssetSupportedCandidates'
    ).mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        resolveVerification = resolve
      })
      candidate.isMissing = true
    })
    const cleanup = installErrorClearingHooks(graph)
    const node = new LGraphNode('CheckpointLoaderSimple')
    node.id = toNodeId(1)
    node.addWidget(
      'combo',
      'ckpt_name',
      'pending.safetensors',
      () => undefined,
      { values: [] }
    )
    graph.add(node)

    await vi.waitFor(() =>
      expect(
        missingModelScan.verifyAssetSupportedCandidates
      ).toHaveBeenCalledOnce()
    )
    cleanup()
    resolveVerification()
    await vi.waitFor(() => expect(candidate.isMissing).toBe(true))

    expect(
      useExecutionErrorStore().hasPendingAddedNodeErrorScan(
        graph,
        createNodeExecutionId([node.id])
      )
    ).toBe(false)
    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toEqual([candidate])
  })

  it('aborts pending verification when its root graph is released after the hooks are disposed', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const node = new LGraphNode('CheckpointLoaderSimple')
    node.id = toNodeId(1)
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: '1',
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        name: 'pending.safetensors',
        isAssetSupported: true,
        isMissing: undefined
      }
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])
    let settleVerification: () => void = () => undefined
    const verificationSettled = new Promise<void>((resolve) => {
      settleVerification = resolve
    })
    const verifySpy = vi
      .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
      .mockImplementation((_candidates, signal) => {
        signal?.addEventListener('abort', () => settleVerification(), {
          once: true
        })
        return verificationSettled
      })
    const cleanup = installErrorClearingHooks(graph)
    graph.add(node)
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())

    cleanup()
    expect(verifySpy.mock.calls[0][1]?.aborted).toBe(false)
    releaseRootGraph(rootIdOf(graph))

    expect(verifySpy.mock.calls[0][1]?.aborted).toBe(true)
    await verificationSettled
  })

  it('does not scan a disposed workflow after its root graph is released', async () => {
    const graphA = new LGraph()
    const graphB = new LGraph()
    const modelScan = vi.spyOn(missingModelScan, 'scanNodeModelCandidates')
    const cleanup = installErrorClearingHooks(graphA)
    const nodeA = new LGraphNode('CheckpointLoaderSimple')
    nodeA.id = toNodeId(1)
    const nodeB = new LGraphNode('CheckpointLoaderSimple')
    nodeB.id = toNodeId(1)
    graphB.add(nodeB)
    const releasedRootGraphId = rootIdOf(graphA)

    graphA.add(nodeA)
    cleanup()
    releaseRootGraph(releasedRootGraphId)
    graphA.clear()
    await Promise.resolve()

    expect(modelScan).not.toHaveBeenCalled()
    const modelStore = useMissingModelStore()
    expect(modelStore.missingModelCandidatesFor(releasedRootGraphId)).toBeNull()
    expect(modelStore.missingModelCandidatesFor(rootIdOf(graphB))).toBeNull()
  })

  it('does not surface verification from replaced nodes in the same root graph', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const candidate: MissingModelCandidate = {
      nodeId: '1',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      name: 'same.safetensors',
      isAssetSupported: true,
      isMissing: undefined
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      candidate
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])
    let resolveVerification: () => void = () => undefined
    const verifySpy = vi
      .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
      .mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          resolveVerification = resolve
        })
        candidate.isMissing = true
      })
    const cleanup = installErrorClearingHooks(graph)
    const oldNode = new LGraphNode('CheckpointLoaderSimple')
    oldNode.id = toNodeId(1)
    oldNode.addWidget(
      'combo',
      'ckpt_name',
      'same.safetensors',
      () => undefined,
      { values: [] }
    )
    graph.add(oldNode)
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())

    cleanup()
    graph.remove(oldNode)
    const replacement = new LGraphNode('CheckpointLoaderSimple')
    replacement.id = toNodeId(1)
    replacement.addWidget(
      'combo',
      'ckpt_name',
      'same.safetensors',
      () => undefined,
      { values: [] }
    )
    graph.add(replacement)
    resolveVerification()

    await vi.waitFor(() => expect(candidate.isMissing).toBe(true))
    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toBeNull()
  })

  it('does not surface a model value changed during verification', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const node = new LGraphNode('CheckpointLoaderSimple')
    node.id = toNodeId(1)
    const widget = node.addWidget(
      'combo',
      'ckpt_name',
      'old.safetensors',
      () => undefined,
      { values: [] }
    )
    const candidate: MissingModelCandidate = {
      nodeId: '1',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      name: 'old.safetensors',
      isAssetSupported: true,
      isMissing: undefined
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      candidate
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])
    let resolveVerification: () => void = () => undefined
    const verifySpy = vi
      .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
      .mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          resolveVerification = resolve
        })
        candidate.isMissing = true
      })
    installErrorClearingHooks(graph)

    graph.add(node)
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())
    widget.value = 'new.safetensors'
    resolveVerification()

    await vi.waitFor(() => expect(candidate.isMissing).toBe(true))
    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toBeNull()
  })

  it('cancels an added-node model scan when its node is removed', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const node = new LGraphNode('CheckpointLoaderSimple')
    node.id = toNodeId(1)
    const candidate: MissingModelCandidate = {
      nodeId: '1',
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      name: 'pending.safetensors',
      isAssetSupported: true,
      isMissing: undefined
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      candidate
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])
    let resolveVerification: () => void = () => undefined
    const verifySpy = vi
      .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
      .mockImplementation(async (_candidates, signal) => {
        await new Promise<void>((resolve) => {
          resolveVerification = resolve
        })
        if (!signal?.aborted) candidate.isMissing = true
      })
    installErrorClearingHooks(graph)

    graph.add(node)
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())
    const store = useExecutionErrorStore()
    const executionId = createNodeExecutionId([node.id])

    graph.remove(node)

    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(false)
    expect(verifySpy.mock.calls[0][1]?.aborted).toBe(true)
    resolveVerification()
    await Promise.resolve()
    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toBeNull()
  })

  it('cancels an added-node media scan when its node is removed', async () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const node = new LGraphNode('LoadImage')
    node.id = toNodeId(1)
    const candidate = createMissingMediaCandidate([node.id], {
      isMissing: undefined
    })
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([
      candidate
    ])
    const { verifySpy, resolveVerification } = deferMediaVerification()
    installErrorClearingHooks(graph)

    graph.add(node)
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())
    const store = useExecutionErrorStore()
    const executionId = createNodeExecutionId([node.id])
    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(true)

    graph.remove(node)

    expect(store.hasPendingAddedNodeErrorScan(graph, executionId)).toBe(false)
    expect(verifySpy.mock.calls[0][1]?.signal?.aborted).toBe(true)

    resolveVerification()
    await vi.waitFor(() => expect(candidate.isMissing).toBe(true))
    expect(
      useMissingMediaStore().missingMediaCandidatesFor(rootIdOf(graph))
    ).toBeNull()
  })

  it('does not schedule scans through a retained disposed callback', () => {
    const graph = new LGraph()
    stubAppRootGraph(graph)
    const cleanup = installErrorClearingHooks(graph)
    const disposedOnNodeAdded = graph.onNodeAdded
    cleanup()

    const node = new LGraphNode('test')
    node.id = toNodeId(1)
    graph.add(node, true)
    disposedOnNodeAdded?.(node)

    expect(
      useExecutionErrorStore().hasPendingAddedNodeErrorScan(
        graph,
        createNodeExecutionId([node.id])
      )
    ).toBe(false)
  })
})

describe('onNodeRemoved clears missing asset errors by execution ID', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  it('removes root-level node missing model error using its local id', () => {
    const graph = new LGraph()
    const node = new LGraphNode('CheckpointLoaderSimple')
    graph.add(node)

    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const modelStore = useMissingModelStore()
    modelStore.setMissingModels(rootIdOf(graph), [
      {
        nodeId: String(node.id),
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'model.safetensors',
        isMissing: true
      }
    ])

    graph.remove(node)

    expect(modelStore.missingModelCandidatesFor(rootIdOf(graph))).toBeNull()
  })

  it('clears the resolved missing-node prompt error after deleting its last node', () => {
    const graph = new LGraph()
    const node = new LGraphNode('MissingNode')
    graph.add(node)

    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const nodesStore = useMissingNodesErrorStore()
    nodesStore.setMissingNodeTypes(rootIdOf(graph), [
      {
        type: 'MissingNode',
        nodeId: String(node.id),
        isReplaceable: false
      }
    ])
    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordPromptError(rootIdOf(graph), {
      type: 'missing_node_type',
      message: 'MissingNode is unavailable',
      details: ''
    })

    graph.remove(node)

    expect(nodesStore.missingNodesErrorFor(rootIdOf(graph))).toBeNull()
    expect(executionErrorStore.promptErrorFor(rootIdOf(graph))).toBeNull()
  })

  it('keeps the missing-node prompt while graph loading removes its node', () => {
    const graph = new LGraph()
    const node = new LGraphNode('MissingNode')
    graph.add(node)

    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const nodesStore = useMissingNodesErrorStore()
    nodesStore.setMissingNodeTypes(rootIdOf(graph), [
      {
        type: 'MissingNode',
        nodeId: String(node.id),
        isReplaceable: false
      }
    ])
    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordPromptError(rootIdOf(graph), {
      type: 'missing_node_type',
      message: 'MissingNode is unavailable',
      details: ''
    })

    beginGraphLoad(graph)
    try {
      graph.remove(node)
    } finally {
      endGraphLoad(graph)
    }

    expect(nodesStore.missingNodesErrorFor(rootIdOf(graph))).toBeNull()
    expect(executionErrorStore.promptErrorFor(rootIdOf(graph))?.type).toBe(
      'missing_node_type'
    )
  })

  it("keeps another workflow's saved missing nodes while a load mutes and bypasses nodes with their IDs", () => {
    const unresolved = [
      { type: 'MissingInFirstA', nodeId: '1', isReplaceable: false },
      { type: 'MissingInFirstB', nodeId: '2', isReplaceable: false }
    ]
    const firstWorkflow = fromPartial<LoadedComfyWorkflow>({
      path: 'workflows/first.json',
      pendingWarnings: { missingNodeTypes: unresolved }
    })
    useWorkflowStore().activeWorkflow = firstWorkflow

    const secondGraph = new LGraph()
    const muted = new LGraphNode('MutedInSecond')
    muted.id = toNodeId(1)
    const bypassed = new LGraphNode('BypassedInSecond')
    bypassed.id = toNodeId(2)
    stubAppRootGraph(secondGraph)
    installErrorClearingHooks(secondGraph)

    beginGraphLoad(secondGraph)
    try {
      secondGraph.configure({
        ...secondGraph.serialize(),
        nodes: [
          { ...muted.serialize(), mode: LGraphEventMode.NEVER },
          { ...bypassed.serialize(), mode: LGraphEventMode.BYPASS }
        ]
      })
    } finally {
      endGraphLoad(secondGraph)
    }

    expect(firstWorkflow.pendingWarnings?.missingNodeTypes).toEqual(unresolved)
  })

  it('retires the surviving prompt error once the load settles', () => {
    const graph = new LGraph()
    const node = new LGraphNode('MissingNode')
    graph.add(node)

    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const nodesStore = useMissingNodesErrorStore()
    nodesStore.setMissingNodeTypes(rootIdOf(graph), [
      {
        type: 'MissingNode',
        nodeId: String(node.id),
        isReplaceable: false
      }
    ])
    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordPromptError(rootIdOf(graph), {
      type: 'missing_node_type',
      message: 'MissingNode is unavailable',
      details: ''
    })

    beginGraphLoad(graph)
    try {
      graph.remove(node)
    } finally {
      endGraphLoad(graph)
    }
    expect(executionErrorStore.promptErrorFor(rootIdOf(graph))?.type).toBe(
      'missing_node_type'
    )

    executionErrorStore.retireResolvedMissingNodePromptError(rootIdOf(graph))

    expect(executionErrorStore.promptErrorFor(rootIdOf(graph))).toBeNull()
  })

  it('keeps a desynced missing-node prompt error after deleting an unrelated node', () => {
    const graph = new LGraph()
    const node = new LGraphNode('UnrelatedNode')
    graph.add(node)

    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordPromptError(rootIdOf(graph), {
      type: 'missing_node_type',
      message: 'MissingNode is unavailable',
      details: ''
    })

    graph.remove(node)

    expect(executionErrorStore.promptErrorFor(rootIdOf(graph))?.type).toBe(
      'missing_node_type'
    )
  })

  it('keeps the missing-node prompt error while other missing nodes remain', () => {
    const graph = new LGraph()
    const deletedNode = new LGraphNode('MissingNodeA')
    const remainingNode = new LGraphNode('MissingNodeB')
    graph.add(deletedNode)
    graph.add(remainingNode)

    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const nodesStore = useMissingNodesErrorStore()
    nodesStore.setMissingNodeTypes(rootIdOf(graph), [
      {
        type: 'MissingNodeA',
        nodeId: String(deletedNode.id),
        isReplaceable: false
      },
      {
        type: 'MissingNodeB',
        nodeId: String(remainingNode.id),
        isReplaceable: false
      }
    ])
    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordPromptError(rootIdOf(graph), {
      type: 'missing_node_type',
      message: 'Node types are unavailable',
      details: ''
    })

    graph.remove(deletedNode)

    expect(nodesStore.missingNodesErrorFor(rootIdOf(graph))?.nodeTypes).toEqual(
      [expect.objectContaining({ type: 'MissingNodeB' })]
    )
    expect(executionErrorStore.promptErrorFor(rootIdOf(graph))?.type).toBe(
      'missing_node_type'
    )
  })

  it('removes missing model errors when the graph is cleared', () => {
    const graph = new LGraph()
    const node = new LGraphNode('CheckpointLoaderSimple')
    graph.add(node)

    stubAppRootGraph(graph)
    installErrorClearingHooks(graph)

    const modelStore = useMissingModelStore()
    modelStore.setMissingModels(rootIdOf(graph), [
      {
        nodeId: String(node.id),
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'model.safetensors',
        isMissing: true
      }
    ])

    graph.clear()

    expect(modelStore.missingModelCandidatesFor(rootIdOf(graph))).toBeNull()
  })

  it('removes subgraph interior node missing model error using parentId:nodeId', () => {
    const subgraph = createTestSubgraph()
    const interiorNode = new LGraphNode('CheckpointLoaderSimple')
    subgraph.add(interiorNode)

    const subgraphNode = createTestSubgraphNode(subgraph, { id: 65 })
    const rootGraph = subgraphNode.graph as LGraph
    rootGraph.add(subgraphNode)

    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(subgraph)

    const interiorExecId = `${subgraphNode.id}:${interiorNode.id}`
    const modelStore = useMissingModelStore()
    modelStore.setMissingModels(rootIdOf(rootGraph), [
      {
        nodeId: interiorExecId,
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'model.safetensors',
        isMissing: true
      }
    ])

    subgraph.remove(interiorNode)

    expect(modelStore.missingModelCandidatesFor(rootIdOf(rootGraph))).toBeNull()
  })

  it('removes subgraph interior node missing media and missing node errors', () => {
    const subgraph = createTestSubgraph()
    const interiorNode = new LGraphNode('LoadImage')
    subgraph.add(interiorNode)

    const subgraphNode = createTestSubgraphNode(subgraph, { id: 65 })
    const rootGraph = subgraphNode.graph as LGraph
    rootGraph.add(subgraphNode)

    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(subgraph)

    const interiorExecId = `${subgraphNode.id}:${interiorNode.id}`

    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(rootIdOf(rootGraph), [
      {
        nodeId: interiorExecId,
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'cat.png',
        isMissing: true
      }
    ])

    const nodesStore = useMissingNodesErrorStore()
    nodesStore.surfaceMissingNodes(rootIdOf(rootGraph), [
      {
        type: 'LoadImage',
        nodeId: interiorExecId,
        cnrId: undefined,
        isReplaceable: false,
        replacement: undefined
      }
    ])

    subgraph.remove(interiorNode)

    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toBeNull()
    expect(nodesStore.missingNodesErrorFor(rootIdOf(rootGraph))).toBeNull()
  })

  it('reconciles missing media once for a burst of removals', async () => {
    const subgraph = createTestSubgraph()
    const addInteriorNode = (id: number) => {
      const node = new LGraphNode('LoadImage')
      node.id = toNodeId(id)
      subgraph.add(node)
      return node
    }
    const removedNodes = [1, 2, 3].map(addInteriorNode)
    const survivingNodes = [4, 5].map(addInteriorNode)

    const subgraphNode = createTestSubgraphNode(subgraph, { id: 65 })
    const rootGraph = subgraphNode.graph as LGraph
    rootGraph.add(subgraphNode)

    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(subgraph)

    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(
      rootIdOf(rootGraph),
      survivingNodes.map((node) =>
        createMissingMediaCandidate([toNodeId(65), node.id], {
          name: `cat-${node.id}.png`
        })
      )
    )

    const scopeSpy = vi.spyOn(
      missingMediaScan,
      'isMissingMediaCandidateScopeActive'
    )

    for (const node of removedNodes) subgraph.remove(node)

    expect.soft(scopeSpy).not.toHaveBeenCalled()

    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(scopeSpy).toHaveBeenCalledTimes(survivingNodes.length)
  })

  it('removes host-keyed missing media when its sole promoted consumer is deleted', async () => {
    const {
      rootGraph,
      subgraph,
      hosts: [host],
      sourceNodes
    } = createPromotedMediaRuntime()
    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(subgraph)

    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(rootIdOf(rootGraph), [
      createPromotedMissingMediaCandidate(host)
    ])

    expect(host.widgets).toHaveLength(1)
    subgraph.remove(sourceNodes[0])

    // Widget demotion is deferred by a microtask so a same-tick reconnect
    // (a rewire) can cancel it; this genuine removal completes once it runs.
    await Promise.resolve()

    expect(host.widgets).toHaveLength(0)
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toBeNull()
  })

  it('retires an absorbed promoted media error when its host is deleted', async () => {
    const {
      rootGraph,
      hosts: [host],
      sourceNodes: [sourceNode]
    } = createPromotedMediaRuntime()
    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(rootGraph)

    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(rootIdOf(rootGraph), [
      createPromotedMissingMediaCandidate(host)
    ])
    const errorStore = useExecutionErrorStore()
    const sourceExecutionId = createNodeExecutionId([host.id, sourceNode.id])
    if (!sourceExecutionId) {
      throw new Error('Expected a promoted source execution ID')
    }
    errorStore.recordNodeErrors(rootIdOf(rootGraph), {
      [sourceExecutionId]: nodeError([
        validationError('value_not_in_list', 'image', {
          received_value: 'missing-host.png'
        })
      ])
    })

    rootGraph.remove(host)
    await nextTick()

    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toBeNull()
    expect(errorStore.nodeErrorsFor(rootIdOf(rootGraph))).toBeNull()
  })

  it('keeps promoted missing media until the last fanout consumer is deleted', async () => {
    const {
      rootGraph,
      subgraph,
      hosts: [host],
      sourceNodes
    } = createPromotedMediaRuntime({ sourceIds: [42, 43, 44] })
    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(subgraph)

    const candidate = createPromotedMissingMediaCandidate(host)
    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(rootIdOf(rootGraph), [candidate])

    subgraph.remove(sourceNodes[0])
    await Promise.resolve()
    expect(host.widgets).toHaveLength(1)
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toEqual([
      candidate
    ])

    subgraph.remove(sourceNodes[2])
    await Promise.resolve()
    expect(host.widgets).toHaveLength(1)
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toEqual([
      candidate
    ])

    subgraph.remove(sourceNodes[1])
    // Widget demotion is deferred by a microtask so a same-tick reconnect
    // (a rewire) can cancel it; this genuine removal completes once it runs.
    await Promise.resolve()
    expect(host.widgets).toHaveLength(0)
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toBeNull()
  })
})

describe('realtime scan verifies pending cloud candidates', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  it('un-bypass path surfaces pending model candidates after verification', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('CheckpointLoaderSimple')
    node.addWidget(
      'combo',
      'ckpt_name',
      'cloud_model.safetensors',
      () => undefined,
      { values: [] }
    )
    graph.add(node)
    stubAppRootGraph(graph)

    // Cloud mode returns candidates with isMissing: undefined until
    // verifyAssetSupportedCandidates resolves them against the assets store.
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: String(node.id),
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: true,
        name: 'cloud_model.safetensors',
        isMissing: undefined
      }
    ])
    const verifySpy = vi
      .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
      .mockImplementation(async (candidates) => {
        for (const c of candidates) c.isMissing = true
      })
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(graph)

    // Simulate un-bypass (BYPASS → NEVER_BY_USER is not active; use 0 = active)
    node.mode = LGraphEventMode.ALWAYS
    graph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: node.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })

    await vi.waitFor(() => {
      expect(verifySpy).toHaveBeenCalledOnce()
    })
    await vi.waitFor(() => {
      const store = useMissingModelStore()
      expect(store.missingModelCandidatesFor(rootIdOf(graph))).toHaveLength(1)
      expect(store.missingModelCandidatesFor(rootIdOf(graph))![0].name).toBe(
        'cloud_model.safetensors'
      )
    })
  })

  it('un-bypass path surfaces pending media candidates after verification', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('LoadImage')
    node.addWidget('combo', 'image', 'cloud_image.png', () => undefined, {
      values: []
    })
    graph.add(node)
    stubAppRootGraph(graph)

    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([
      {
        nodeId: String(node.id),
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'cloud_image.png',
        isMissing: undefined
      }
    ])
    const verifySpy = vi
      .spyOn(missingMediaScan, 'verifyMediaCandidates')
      .mockImplementation(async (candidates) => {
        for (const c of candidates) c.isMissing = true
      })

    installErrorClearingHooks(graph)

    node.mode = LGraphEventMode.ALWAYS
    graph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: node.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })

    await vi.waitFor(() => {
      expect(verifySpy).toHaveBeenCalledOnce()
    })
    await vi.waitFor(() => {
      const store = useMissingMediaStore()
      expect(store.missingMediaCandidatesFor(rootIdOf(graph))).toHaveLength(1)
      expect(store.missingMediaCandidatesFor(rootIdOf(graph))![0].name).toBe(
        'cloud_image.png'
      )
    })
  })

  it('hands the scan the lookup of the models the boot Release has', async () => {
    const releaseModelOptions = vi.fn(async () => ['release.safetensors'])
    vi.mocked(cloudReleaseModelOptions).mockReturnValue(releaseModelOptions)
    const graph = new LGraph()
    const node = new LGraphNode('CheckpointLoaderSimple')
    node.mode = LGraphEventMode.BYPASS
    graph.add(node)
    stubAppRootGraph(graph)
    const scanSpy = vi
      .spyOn(missingModelScan, 'scanNodeModelCandidates')
      .mockReturnValue([])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(graph)
    setNodeMode(graph, node, LGraphEventMode.ALWAYS)

    expect(scanSpy).toHaveBeenCalledWith(
      graph,
      node,
      expect.any(Function),
      expect.any(Function),
      releaseModelOptions
    )
  })

  it('does not add candidates that remain confirmed-present after verification', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('CheckpointLoaderSimple')
    graph.add(node)
    stubAppRootGraph(graph)

    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: String(node.id),
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: true,
        name: 'present.safetensors',
        isMissing: undefined
      }
    ])
    vi.spyOn(
      missingModelScan,
      'verifyAssetSupportedCandidates'
    ).mockImplementation(async (candidates) => {
      for (const c of candidates) c.isMissing = false
    })
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(graph)

    node.mode = LGraphEventMode.ALWAYS
    graph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: node.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })

    await new Promise((r) => setTimeout(r, 0))
    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toBeNull()
  })
})

describe('realtime verification staleness guards', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  it('skips adding verified model when node was bypassed before verification resolved', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('CheckpointLoaderSimple')
    graph.add(node)
    stubAppRootGraph(graph)

    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: String(node.id),
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: true,
        name: 'stale_model.safetensors',
        isMissing: undefined
      }
    ])
    let resolveVerify: (() => void) | undefined
    const verifyPromise = new Promise<void>((r) => (resolveVerify = r))
    const verifySpy = vi
      .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
      .mockImplementation(async (candidates) => {
        await verifyPromise
        for (const c of candidates) c.isMissing = true
      })
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(graph)

    // Un-bypass: kicks off verification (still pending)
    node.mode = LGraphEventMode.ALWAYS
    graph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: node.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())

    // Bypass again before verification resolves
    node.mode = LGraphEventMode.BYPASS

    // Verification now resolves with isMissing: true, but staleness
    // check must drop the add because node is currently bypassed.
    resolveVerify!()
    await new Promise((r) => setTimeout(r, 0))

    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(graph))
    ).toBeNull()
  })

  it.for([
    {
      case: 'announces and saves a realtime replacement on a kept node',
      immediate: false,
      deleteNode: false,
      announced: true
    },
    {
      case: 'announces and saves a replacement the realtime scan resolves at once',
      immediate: true,
      deleteNode: false,
      announced: true
    },
    {
      case: 'neither announces nor saves a realtime replacement on a deleted node',
      immediate: false,
      deleteNode: true,
      announced: false
    }
  ])('$case', async ({ immediate, deleteNode, announced }) => {
    const graph = new LGraph()
    const node = new LGraphNode('UNETLoader')
    graph.add(node)
    stubAppRootGraph(graph)
    const captureCanvasState = vi.fn()
    Object.assign(useWorkflowStore(), {
      openWorkflows: [
        fromPartial<LoadedComfyWorkflow>({
          graph,
          changeTracker: { captureCanvasState }
        })
      ]
    })

    const replacement = {
      isMissing: false,
      name: 'flux1-dev-bf16.safetensors',
      rewrittenFrom: 'flux1-dev-fp8.safetensors',
      replacedAutomatically: true
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: String(node.id),
        nodeType: 'UNETLoader',
        widgetName: 'unet_name',
        isAssetSupported: false,
        name: 'flux1-dev-fp8.safetensors',
        isMissing: undefined,
        ...(immediate ? replacement : {})
      }
    ])
    let resolveVerify: (() => void) | undefined
    const verifyPromise = new Promise<void>((r) => (resolveVerify = r))
    vi.spyOn(
      missingModelScan,
      'verifyAssetSupportedCandidates'
    ).mockImplementation(async (candidates) => {
      await verifyPromise
      for (const c of candidates) Object.assign(c, replacement)
    })
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(graph)
    node.mode = LGraphEventMode.ALWAYS
    graph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: node.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })
    if (deleteNode) graph.remove(node)

    resolveVerify!()
    await new Promise((r) => setTimeout(r, 0))

    expect(vi.mocked(useToast().info).mock.calls.length > 0).toBe(announced)
    expect(captureCanvasState.mock.calls.length > 0).toBe(announced)
  })

  it('still surfaces missing models when saving a replacement throws', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('UNETLoader')
    graph.add(node)
    stubAppRootGraph(graph)
    Object.assign(useWorkflowStore(), {
      openWorkflows: [
        fromPartial<LoadedComfyWorkflow>({
          graph,
          changeTracker: {
            captureCanvasState: () => {
              throw new Error('extension serialize failed')
            }
          }
        })
      ]
    })
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: String(node.id),
        nodeType: 'UNETLoader',
        widgetName: 'unet_name',
        isAssetSupported: false,
        name: 'flux1-dev-bf16.safetensors',
        isMissing: false,
        rewrittenFrom: 'flux1-dev-fp8.safetensors',
        replacedAutomatically: true
      },
      {
        nodeId: String(node.id),
        nodeType: 'UNETLoader',
        widgetName: 'clip_name',
        isAssetSupported: false,
        name: 'absent.safetensors',
        isMissing: true
      }
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(graph)
    node.mode = LGraphEventMode.ALWAYS
    graph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: node.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })

    expect(
      useMissingModelStore()
        .missingModelCandidatesFor(rootIdOf(graph))
        ?.map((c) => c.name)
    ).toEqual(['absent.safetensors'])
    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(
        new Error('extension serialize failed'),
        expect.objectContaining({
          errorType: 'failure_capturing_rewritten_model_values'
        })
      )
    )
  })

  it('skips adding verified media when node is deleted before verification resolved', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('LoadImage')
    graph.add(node)
    stubAppRootGraph(graph)

    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([
      {
        nodeId: String(node.id),
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'deleted_image.png',
        isMissing: undefined
      }
    ])
    let resolveVerify: (() => void) | undefined
    const verifyPromise = new Promise<void>((r) => (resolveVerify = r))
    const verifySpy = vi
      .spyOn(missingMediaScan, 'verifyMediaCandidates')
      .mockImplementation(async (candidates) => {
        await verifyPromise
        for (const c of candidates) c.isMissing = true
      })

    installErrorClearingHooks(graph)

    node.mode = LGraphEventMode.ALWAYS
    graph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: node.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())

    // Delete the node before verification completes
    graph.remove(node)

    resolveVerify!()
    await new Promise((r) => setTimeout(r, 0))

    expect(
      useMissingMediaStore().missingMediaCandidatesFor(rootIdOf(graph))
    ).toBeNull()
  })

  it('surfaces verified media while its promoted consumer remains active', async () => {
    const { rootGraph, pendingCandidate, resolveVerification } =
      await startPendingPromotedMediaVerification()
    resolveVerification()

    await vi.waitFor(() => {
      expect(
        useMissingMediaStore().missingMediaCandidatesFor(rootIdOf(rootGraph))
      ).toEqual([pendingCandidate])
    })
  })

  it('skips verified media whose host widget value changed while verification was pending', async () => {
    const { rootGraph, outerHost, resolveVerification } =
      await startPendingPromotedMediaVerification()
    const hostWidget = outerHost.widgets[0]

    hostWidget.value = 'corrected.png'
    resolveVerification()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(
      useMissingMediaStore().missingMediaCandidatesFor(rootIdOf(rootGraph))
    ).toBeNull()
  })

  it('skips verified media when its sole promoted consumer becomes bypassed', async () => {
    const { rootGraph, leafNode, resolveVerification } =
      await startPendingPromotedMediaVerification()

    leafNode.mode = LGraphEventMode.BYPASS
    resolveVerification()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(
      useMissingMediaStore().missingMediaCandidatesFor(rootIdOf(rootGraph))
    ).toBeNull()
  })

  it('keeps late verification of one root graph out of another root graph', async () => {
    const graphA = new LGraph()
    const nodeA = new LGraphNode('CheckpointLoaderSimple')
    nodeA.addWidget(
      'combo',
      'ckpt_name',
      'stale_from_A.safetensors',
      () => undefined,
      { values: [] }
    )
    graphA.add(nodeA)
    stubAppRootGraph(graphA)

    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: String(nodeA.id),
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: true,
        name: 'stale_from_A.safetensors',
        isMissing: undefined
      }
    ])
    let resolveVerify: (() => void) | undefined
    const verifyPromise = new Promise<void>((r) => (resolveVerify = r))
    const verifySpy = vi
      .spyOn(missingModelScan, 'verifyAssetSupportedCandidates')
      .mockImplementation(async (candidates) => {
        await verifyPromise
        for (const c of candidates) c.isMissing = true
      })
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(graphA)

    nodeA.mode = LGraphEventMode.ALWAYS
    graphA.onTrigger?.({
      type: 'node:property:changed',
      nodeId: nodeA.id,
      property: 'mode',
      oldValue: LGraphEventMode.BYPASS,
      newValue: LGraphEventMode.ALWAYS
    })
    await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())

    const graphB = new LGraph()
    const nodeB = new LGraphNode('CheckpointLoaderSimple')
    graphB.add(nodeB)
    stubAppRootGraph(graphB)

    resolveVerify!()
    await new Promise((r) => setTimeout(r, 0))

    const modelStore = useMissingModelStore()
    expect(modelStore.missingModelCandidatesFor(rootIdOf(graphB))).toBeNull()
    expect(modelStore.missingModelCandidatesFor(rootIdOf(graphA))).toEqual([
      expect.objectContaining({ name: 'stale_from_A.safetensors' })
    ])
  })
})

describe('scan skips interior of bypassed subgraph containers', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  it('does not surface interior missing model when entering a bypassed subgraph', async () => {
    // Repro: root has a bypassed subgraph container, interior node is
    // itself active. An interior add previously reached
    // scanSingleNodeErrors without an ancestor check and resurfaced the
    // error that the initial pipeline post-filter had correctly dropped.
    const subgraph = createTestSubgraph()
    const interiorNode = new LGraphNode('CheckpointLoaderSimple')
    subgraph.add(interiorNode)

    const subgraphNode = createTestSubgraphNode(subgraph, { id: 65 })
    subgraphNode.mode = LGraphEventMode.BYPASS
    const rootGraph = subgraphNode.graph as LGraph
    rootGraph.add(subgraphNode)

    stubAppRootGraph(rootGraph)
    // Any scanner output would surface the error if the ancestor guard
    // didn't short-circuit first — return a concrete missing candidate.
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockReturnValue([
      {
        nodeId: `${subgraphNode.id}:${interiorNode.id}`,
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'fake.safetensors',
        isMissing: true
      }
    ])
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])

    installErrorClearingHooks(subgraph)

    // An add inside the bypassed subgraph's interior.
    subgraph.events.dispatch('node:added', { node: interiorNode })
    await new Promise((r) => setTimeout(r, 0))

    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(rootGraph))
    ).toBeNull()
  })

  it('scans nested subgraph containers during parent subgraph replay scan', async () => {
    const rootGraph = new LGraph()
    const outerSubgraph = createTestSubgraph({ rootGraph })
    const innerSubgraph = createTestSubgraph({ rootGraph })
    const leafNode = new LGraphNode('UNETLoader')
    innerSubgraph.add(leafNode)

    const innerSubgraphNode = createTestSubgraphNode(innerSubgraph, {
      parentGraph: outerSubgraph,
      id: 76
    })
    outerSubgraph.add(innerSubgraphNode)

    const outerSubgraphNode = createTestSubgraphNode(outerSubgraph, {
      parentGraph: rootGraph,
      id: 205
    })
    rootGraph.add(outerSubgraphNode)

    stubAppRootGraph(rootGraph)
    const modelScanSpy = vi
      .spyOn(missingModelScan, 'scanNodeModelCandidates')
      .mockReturnValue([])
    const mediaScanSpy = vi
      .spyOn(missingMediaScan, 'scanNodeMediaCandidates')
      .mockReturnValue([])

    installErrorClearingHooks(rootGraph)

    rootGraph.events.dispatch('node:added', { node: outerSubgraphNode })
    await new Promise((r) => setTimeout(r, 0))

    expect(modelScanSpy).toHaveBeenCalledWith(
      rootGraph,
      outerSubgraphNode,
      expect.any(Function),
      expect.any(Function),
      undefined
    )
    expect(modelScanSpy).toHaveBeenCalledWith(
      rootGraph,
      leafNode,
      expect.any(Function),
      expect.any(Function),
      undefined
    )
    expect(modelScanSpy).toHaveBeenCalledWith(
      rootGraph,
      innerSubgraphNode,
      expect.any(Function),
      expect.any(Function),
      undefined
    )
    expect(mediaScanSpy).toHaveBeenCalledWith(rootGraph, outerSubgraphNode)
    expect(mediaScanSpy).toHaveBeenCalledWith(rootGraph, leafNode)
    expect(mediaScanSpy).toHaveBeenCalledWith(rootGraph, innerSubgraphNode)
  })

  it('removes host-keyed promoted missing models when a source ancestor is bypassed', () => {
    const { rootGraph, outerSubgraph, innerSubgraphNode } =
      createNestedSubgraphRuntime()
    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(outerSubgraph)

    const modelStore = useMissingModelStore()
    modelStore.setMissingModels(rootIdOf(rootGraph), [
      {
        nodeId: '65',
        sourceExecutionId: createNodeExecutionId([65, 77, 1]),
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'outer_ckpt',
        isAssetSupported: false,
        name: 'fake.safetensors',
        isMissing: true
      }
    ])

    innerSubgraphNode.mode = LGraphEventMode.BYPASS
    outerSubgraph.onTrigger?.({
      type: 'node:property:changed',
      nodeId: innerSubgraphNode.id,
      property: 'mode',
      oldValue: LGraphEventMode.ALWAYS,
      newValue: LGraphEventMode.BYPASS
    })

    expect(modelStore.missingModelCandidatesFor(rootIdOf(rootGraph))).toBeNull()
  })

  it('keeps only unaffected missing media after its sole promoted consumer is bypassed', () => {
    const {
      rootGraph,
      hosts: [outerHost],
      sourceGraphs: [innerSubgraph],
      sourceNodes: [leafNode]
    } = createPromotedMediaRuntime({ depth: 2 })
    const unaffectedNode = new LGraphNode('LoadImage', 'LoadImage')
    unaffectedNode.id = toNodeId(80)
    unaffectedNode.addWidget('combo', 'image', 'other.png', () => undefined, {
      values: []
    })
    rootGraph.add(unaffectedNode)
    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(innerSubgraph)

    const mediaStore = useMissingMediaStore()
    const affectedCandidate = createPromotedMissingMediaCandidate(outerHost)
    const unaffectedCandidate = createMissingMediaCandidate(
      [unaffectedNode.id],
      { name: 'other.png' }
    )
    mediaStore.setMissingMedia(rootIdOf(rootGraph), [
      affectedCandidate,
      unaffectedCandidate
    ])

    setNodeMode(innerSubgraph, leafNode, LGraphEventMode.BYPASS)

    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toEqual([
      unaffectedCandidate
    ])
  })

  it('keeps promoted missing media until the last fanout consumer is bypassed', () => {
    const {
      rootGraph,
      subgraph,
      hosts: [host],
      sourceNodes
    } = createPromotedMediaRuntime({ sourceIds: [42, 43, 44] })
    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(subgraph)

    const candidate = createPromotedMissingMediaCandidate(host)
    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(rootIdOf(rootGraph), [candidate])

    setNodeMode(subgraph, sourceNodes[0], LGraphEventMode.BYPASS)
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toEqual([
      candidate
    ])

    setNodeMode(subgraph, sourceNodes[2], LGraphEventMode.BYPASS)
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toEqual([
      candidate
    ])

    setNodeMode(subgraph, sourceNodes[1], LGraphEventMode.BYPASS)
    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toBeNull()
  })

  it('removes promoted missing media when an intermediate host is bypassed', () => {
    const {
      rootGraph,
      subgraph: outerSubgraph,
      hosts: [outerHost],
      intermediateHosts: [innerHost]
    } = createPromotedMediaRuntime({ depth: 2 })
    stubAppRootGraph(rootGraph)
    installErrorClearingHooks(outerSubgraph)

    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(rootIdOf(rootGraph), [
      createPromotedMissingMediaCandidate(outerHost)
    ])

    setNodeMode(outerSubgraph, innerHost, LGraphEventMode.BYPASS)

    expect(mediaStore.missingMediaCandidatesFor(rootIdOf(rootGraph))).toBeNull()
  })

  it('rescans ancestor hosts when a promoted source ancestor is un-bypassed', () => {
    const { rootGraph, outerSubgraph, innerSubgraphNode, outerSubgraphNode } =
      createNestedSubgraphRuntime()
    stubAppRootGraph(rootGraph)
    const hostCandidate: MissingModelCandidate = {
      nodeId: '65',
      sourceExecutionId: createNodeExecutionId([65, 77, 1]),
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'outer_ckpt',
      isAssetSupported: false,
      name: 'fake.safetensors',
      isMissing: true
    }
    vi.spyOn(missingModelScan, 'scanNodeModelCandidates').mockImplementation(
      (_rootGraph, node) => (node === outerSubgraphNode ? [hostCandidate] : [])
    )
    vi.spyOn(missingMediaScan, 'scanNodeMediaCandidates').mockReturnValue([])
    installErrorClearingHooks(outerSubgraph)

    innerSubgraphNode.mode = LGraphEventMode.BYPASS
    setNodeMode(outerSubgraph, innerSubgraphNode, LGraphEventMode.ALWAYS)

    expect(
      useMissingModelStore().missingModelCandidatesFor(rootIdOf(rootGraph))
    ).toEqual([hostCandidate])
  })
})

describe('clearWidgetRelatedErrors parameter routing', () => {
  beforeEach(() => {
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(false)
  })

  it('passes widgetName (not errorInputName) for model lookup', () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    const widget = node.addWidget('number', 'steps', 42, () => undefined, {
      min: 0,
      max: 100
    })
    graph.add(node)
    installErrorClearingHooks(graph)

    const store = useExecutionErrorStore()
    stubAppRootGraph(graph)
    const clearSpy = vi.spyOn(store, 'clearWidgetRelatedErrors')

    node.onWidgetChanged!.call(node, 'steps', 42, 0, widget)

    expect(clearSpy).toHaveBeenCalledWith(
      graph,
      String(node.id),
      'steps',
      'steps',
      42,
      { min: 0, max: 100 }
    )

    clearSpy.mockRestore()
  })

  it('clears promoted widget errors by host execution id', () => {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    const host = createTestSubgraphNode(subgraph, { id: 2 })
    graph.add(host)

    const interiorNode = new LGraphNode('CheckpointLoaderSimple')
    interiorNode.id = toNodeId(1)
    subgraph.add(interiorNode)
    const input = interiorNode.addInput('ckpt_name', 'COMBO')
    const widget = interiorNode.addWidget(
      'combo',
      'ckpt_name',
      'fake_model.safetensors',
      () => undefined,
      { values: ['fake_model.safetensors', 'real_model.safetensors'] }
    )
    input.widget = { name: widget.name }

    expect(
      promoteValueWidgetViaSubgraphInput(host, interiorNode, widget).ok
    ).toBe(true)
    installErrorClearingHooks(graph)

    stubAppRootGraph(graph)
    const missingModelStore = useMissingModelStore()
    missingModelStore.setMissingModels(rootIdOf(graph), [
      {
        nodeId: '2',
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        name: 'fake_model.safetensors',
        directory: 'checkpoints',
        isMissing: true
      }
    ])

    const promotedWidget = host.widgets[0]
    host.onWidgetChanged!.call(
      host,
      promotedWidget.name,
      'real_model.safetensors',
      'fake_model.safetensors',
      promotedWidget
    )

    expect(missingModelStore.hasMissingModels(rootIdOf(graph))).toBe(false)
  })
})
