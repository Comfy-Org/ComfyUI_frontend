import { effectScope, markRaw, watch } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { ComponentWidgetImpl, addWidget } from '@/scripts/domWidget'
import type { ComfyExtension } from '@/types/comfy'
import { mapUniqueNodes } from '@/utils/graphTraversalUtil'

import ChatWidget from './ChatWidget.vue'
import { connectChat } from './chatGraph'
import { useChatNode, useChatSessionStore } from './useChatNode'

const observedGraphs = new WeakSet<LGraph>()

function observeChatNodes(graph: LGraph) {
  if (observedGraphs.has(graph)) return
  observedGraphs.add(graph)
  const root = graph.rootGraph
  const scopes = new Map<LGraphNode['id'], ReturnType<typeof effectScope>>()

  function attach(node: LGraphNode) {
    if (node.comfyClass !== 'Chat' || scopes.has(node.id)) return
    const scope = effectScope(true)
    scopes.set(node.id, scope)
    scope.run(() => useChatNode(root, node.id))
  }

  graph.events.addEventListener('node:added', ({ detail }) =>
    attach(detail.node)
  )
  graph.events.addEventListener('node:before-removed', ({ detail }) => {
    const { id } = detail.node
    scopes.get(id)?.stop()
    scopes.delete(id)
  })
  if (graph === root) {
    root.events.addEventListener('subgraph-created', ({ detail }) => {
      observeChatNodes(detail.subgraph)
    })
    for (const subgraph of root.subgraphs.values()) observeChatNodes(subgraph)
  }
  for (const node of graph.nodes) attach(node)
}

export const chatExtension: ComfyExtension = {
  name: 'Comfy.Chat',
  init(app) {
    watch(() => app.rootGraph, observeChatNodes, {
      immediate: true,
      flush: 'sync'
    })
  },
  nodeCreated(node) {
    if (node.comfyClass !== 'Chat') return
    const widget = new ComponentWidgetImpl({
      type: 'chat',
      node,
      name: 'conversation',
      component: markRaw(ChatWidget),
      inputSpec: { name: 'conversation', type: 'CHAT', isPreview: true },
      props: {},
      options: {
        serialize: false,
        hideInPanel: true,
        getMinHeight: () => 560
      }
    })
    widget.serialize = false
    addWidget(node, widget)
    node.setSize([540, 820])
  },
  afterConfigureGraph(_missingNodeTypes, _app, { graph }) {
    observeChatNodes(graph.rootGraph)
    const store = useChatSessionStore()
    for (const node of mapUniqueNodes(graph, (node) =>
      node.comfyClass === 'Chat' ? node : undefined
    )) {
      if (node.graph) observeChatNodes(node.graph)
      const session = store.getController(graph.rootGraph.id, node.id)
      const draft = connectChat(node)
      session?.seedDraft(draft)
      void session?.loadHistory(true)
    }
  }
}
