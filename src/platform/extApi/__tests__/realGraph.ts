import { fromAny } from '@total-typescript/shoehorn'
import { assert, onTestFinished, vi } from 'vitest'
import { markRaw } from 'vue'

import { validateComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createComfyExtApiHost } from '@/platform/extApi/hostAdapter'
import { setActiveExtensionRuntime } from '@/platform/extApi/registryAccess'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import type { NodeId } from '@/platform/extApi/types'
import { idOf } from '@/platform/nodeApi/shared/identities'
import { bindCanvasTracker } from '@/platform/workflow/core/canvasTrackerOwnership'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useNodeDefStore } from '@/stores/nodeDefStore'

class ModelNode extends LGraphNode {
  constructor() {
    super('Model Node')
    this.addInput('model', 'MODEL')
    this.addOutput('MODEL', 'MODEL')
    this.addWidget('number', 'steps', 20, () => {})
    this.addProperty('mood', 'calm')
    this.serialize_widgets = true
  }
}

class LooseSetNode extends LGraphNode {
  constructor() {
    super('Loose Set')
    this.addInput('value', '*')
    this.addOutput('IMAGE', 'IMAGE')
  }
}

class RefusingNode extends LGraphNode {
  constructor() {
    super('Refusing')
    this.addInput('model', 'MODEL')
  }

  override onConnectInput() {
    return false
  }

  override onPropertyChanged() {
    return false
  }
}

class ThrowingNode extends LGraphNode {
  constructor() {
    super('Throwing')
    this.addInput('model', 'MODEL')
  }

  override onConnectInput(): boolean {
    throw new Error('V1 code failed')
  }
}

function registerTypes() {
  LiteGraph.registerNodeType('ModelNode', ModelNode)
  LiteGraph.registerNodeType('LooseSetNode', LooseSetNode)
  LiteGraph.registerNodeType('RefusingNode', RefusingNode)
  LiteGraph.registerNodeType('ThrowingNode', ThrowingNode)
  useNodeDefStore().updateNodeDefs([
    {
      name: 'ModelNode',
      display_name: 'Model Node',
      category: 'test',
      python_module: 'test',
      description: '',
      input: { required: { model: ['MODEL'] } },
      output: ['MODEL'],
      output_name: ['MODEL'],
      output_is_list: [false],
      output_node: false
    }
  ])
}

/** Adds a node of `type` to the root graph and gives its `NodeId`. */
export function addToRoot(type: string): NodeId {
  const node = LiteGraph.createNode(type)
  assert(node)
  useApp().rootGraph.add(node)
  const nodeId = idOf(node)
  assert(nodeId)
  return nodeId
}

/** Two model nodes in a workflow on screen with a real change tracker, and an extension runtime over the host. */
export async function setupRealGraph() {
  registerTypes()
  addToRoot('ModelNode')
  addToRoot('ModelNode')
  const store = useWorkflowStore()
  store.provideChangeTracker(ChangeTracker)
  const workflow = store.createTemporary('dispatch.json')
  workflow.adoptGraph(useApp().rootGraph)
  const initialState = await validateComfyWorkflow(
    useApp().rootGraph.serialize()
  )
  assert(initialState)
  const tracker = markRaw(new ChangeTracker(workflow, initialState))
  workflow.changeTracker = tracker
  store.activeWorkflow = await workflow.load()
  bindCanvasTracker(tracker)
  vi.mocked(useApp().loadGraphData).mockImplementation(async (data) => {
    assert(data)
    useApp().rootGraph.configure(fromAny(data))
    return true
  })
  const runtime = createExtensionRuntime(createComfyExtApiHost())
  setActiveExtensionRuntime(runtime)
  onTestFinished(() => {
    setActiveExtensionRuntime(undefined)
    runtime.dispose()
  })
  const document = runtime.packContext('edit-test').documents.active()
  assert(document)
  const ids = document.queryNodes().map(({ id }) => id)
  assert(ids.length === 2)
  const [sourceId, targetId] = ids
  tracker.reset(state())
  return { runtime, document, tracker, workflow, sourceId, targetId }
}

/** The id of a node added and then removed. */
export function removedNodeId(): NodeId {
  const nodeId = addToRoot('ModelNode')
  useApp().rootGraph.remove(liveNode(nodeId))
  return nodeId
}

/** The live node `nodeId` names. */
export function liveNode(nodeId: NodeId): LGraphNode {
  const node = useApp().rootGraph.nodes.find((n) => idOf(n) === nodeId)
  assert(node)
  return node
}

/** The root graph as the tracker saves it. */
export function state(): ComfyWorkflowJSON {
  return fromAny(structuredClone(useApp().rootGraph.serialize()))
}
