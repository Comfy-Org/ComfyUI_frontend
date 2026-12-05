import { fromAny } from '@total-typescript/shoehorn'
import { afterEach, beforeEach } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { customWidgetsExtension } from '@/extensions/core/customWidgets'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { Subgraph, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  resetSubgraphFixtureState
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useApp } from '@/scripts/appInstance'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { CustomComfyWidgetConstructor } from '@/types/comfy'

export function useBranchTestRootGraph(): () => LGraph {
  type AppWithRootGraph = { rootGraphInternal?: LGraph }
  let previous: LGraph | undefined
  let rootGraph: LGraph | undefined
  const appWithRootGraph = () => useApp() as unknown as AppWithRootGraph
  beforeEach(() => {
    resetSubgraphFixtureState()
    rootGraph = new LGraph()
    previous = appWithRootGraph().rootGraphInternal
    appWithRootGraph().rootGraphInternal = rootGraph
  })
  afterEach(() => {
    appWithRootGraph().rootGraphInternal = previous
  })
  return () => {
    if (!rootGraph) throw new Error('Use the root graph inside a test')
    return rootGraph
  }
}

function addNode(graph: LGraph | Subgraph, comfyClass: string): LGraphNode {
  const node = new LGraphNode(comfyClass)
  node.comfyClass = comfyClass
  graph.add(node)
  return node
}

export function addLoader(graph: LGraph | Subgraph, model: string): LGraphNode {
  const node = addNode(graph, 'CheckpointLoaderSimple')
  node.addOutput('MODEL', 'MODEL')
  node.addWidget('combo', 'ckpt_name', model, () => undefined, { values: [] })
  return node
}

export function addSave(
  graph: LGraph | Subgraph,
  comfyClass = 'SaveImage'
): LGraphNode {
  if (!Object.hasOwn(LiteGraph.registered_node_types, comfyClass)) {
    LiteGraph.registerNodeType(
      comfyClass,
      class extends LGraphNode {
        static override nodeData = { output_node: true }
      }
    )
  }
  const OutputNode = LiteGraph.registered_node_types[comfyClass]
  const node = new OutputNode(comfyClass)
  node.comfyClass = comfyClass
  graph.add(node)
  node.addInput('images', '*')
  node.addOutput('output', '*')
  return node
}

export function addBranch(
  graph: LGraph | Subgraph,
  options: Record<string, LGraphNode>,
  picked: string
): LGraphNode {
  const node = addNode(graph, 'BranchNode')
  node.addOutput('output', '*')
  for (const [i, [name, option]] of Object.entries(options).entries()) {
    node.addInput(`autogrow.branch${i}`, '*').label = name
    option.connect(0, node, i)
  }

  const app = useApp()
  const widgets = customWidgetsExtension.getCustomWidgets!(app) as Record<
    string,
    CustomComfyWidgetConstructor
  >
  widgets.COMFY_BRANCH_INPUT_NAMES(node, 'branch_names', fromAny({}), app)

  const branchInput = node.addInput('branch', 'COMBO')
  node.addWidget('combo', 'branch', picked, () => undefined, {
    values: Object.keys(options)
  })
  branchInput.widget = { name: 'branch' }
  return node
}

export interface Wrapper {
  host: SubgraphNode
  subgraph: Subgraph
  loaders: Record<string, LGraphNode>
  branch: LGraphNode
  pick: (name: string) => void
}

export function addWrapper(
  parent: LGraph | Subgraph,
  rootGraph: LGraph,
  models: Record<string, string>,
  picked: string
): Wrapper {
  const subgraph = createTestSubgraph({
    rootGraph,
    outputs: [{ name: 'output', type: '*' }]
  })
  const loaders = Object.fromEntries(
    Object.entries(models).map(([name, model]) => [
      name,
      addLoader(subgraph, model)
    ])
  )
  const branch = addBranch(subgraph, loaders, picked)
  subgraph.outputNode.slots[0].connect(branch.outputs[0], branch)

  const host = createTestSubgraphNode(subgraph, { parentGraph: parent })
  parent.add(host)

  const branchWidget = branch.widgets!.find((w) => w.name === 'branch')!
  const promoted = promoteValueWidgetViaSubgraphInput(
    host,
    branch,
    branchWidget
  )
  if (!promoted.ok) throw new Error(`promotion failed: ${promoted.reason}`)

  const pick = (name: string) => {
    const hostInput = host.inputs.find(
      (input) => input._subgraphSlot?.name === 'branch'
    )
    if (!hostInput?.widgetId) throw new Error('Missing promoted branch input')
    useWidgetValueStore().setValue(hostInput.widgetId, name)
  }
  pick(picked)

  return { host, subgraph, loaders, branch, pick }
}

export function addModelBlock(
  parent: LGraph | Subgraph,
  rootGraph: LGraph,
  model: string
): { host: SubgraphNode; loader: LGraphNode } {
  const subgraph = createTestSubgraph({
    rootGraph,
    outputs: [{ name: 'MODEL', type: 'MODEL' }]
  })
  const loader = addLoader(subgraph, model)
  const ckptInput = loader.addInput('ckpt_name', 'COMBO')
  ckptInput.widget = { name: 'ckpt_name' }
  subgraph.outputNode.slots[0].connect(loader.outputs[0], loader)

  const host = createTestSubgraphNode(subgraph, { parentGraph: parent })
  parent.add(host)
  const ckptWidget = loader.widgets!.find((w) => w.name === 'ckpt_name')!
  const promoted = promoteValueWidgetViaSubgraphInput(host, loader, ckptWidget)
  if (!promoted.ok) throw new Error(`promotion failed: ${promoted.reason}`)
  return { host, loader }
}

export function addTwoLoaderBranch(graph: LGraph | Subgraph, picked: string) {
  const a = addLoader(graph, 'a.safetensors')
  const b = addLoader(graph, 'b.safetensors')
  const branch = addBranch(graph, { A: a, B: b }, picked)
  branch.connect(0, addSave(graph), 0)
  return { a, b, branch }
}

export function pickBranch(branch: LGraphNode, name: string): void {
  const widget = branch.widgets?.find((w) => w.name === 'branch')
  if (!widget) throw new Error('Not a Branch node')
  widget.value = name
}

export function addWrapperInstance(
  wrapper: Wrapper,
  parent: LGraph | Subgraph,
  picked: string
): SubgraphNode {
  const host = createTestSubgraphNode(wrapper.subgraph, { parentGraph: parent })
  parent.add(host)
  const hostInput = host.inputs.find(
    (input) => input._subgraphSlot?.name === 'branch'
  )
  if (!hostInput?.widgetId) throw new Error('Missing promoted branch input')
  useWidgetValueStore().setValue(hostInput.widgetId, picked)
  return host
}
