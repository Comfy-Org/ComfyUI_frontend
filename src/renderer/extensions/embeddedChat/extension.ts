import { effectScope, markRaw } from 'vue'

import { useChainCallback } from '@/composables/functional/useChainCallback'
import { useApp } from '@/scripts/appInstance'
import { ComponentWidgetImpl, addWidget } from '@/scripts/domWidget'
import type { ComfyExtension } from '@/types/comfy'
import { mapUniqueNodes } from '@/utils/graphTraversalUtil'

import ChatWidget from './ChatWidget.vue'
import { connectChat } from './chatGraph'
import { useChatNode, useChatSessionStore } from './useChatNode'

export const chatExtension: ComfyExtension = {
  name: 'Comfy.Chat',
  nodeCreated(node) {
    if (node.comfyClass !== 'Chat') return
    let scope: ReturnType<typeof effectScope> | undefined
    let session: ReturnType<typeof useChatNode> | undefined
    function attach() {
      const root = node.graph?.rootGraph
      if (session || !root) return
      scope = effectScope(true)
      session = scope.run(() => useChatNode(root, node.id))
    }
    node.onAdded = useChainCallback(node.onAdded, attach)
    node.onRemoved = useChainCallback(node.onRemoved, () => {
      scope?.stop()
      scope = undefined
      session = undefined
    })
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
    const filename = node.widgets?.find(({ name }) => name === 'filename')
    if (filename)
      filename.callback = useChainCallback(filename.callback, () => {
        if (!useApp().configuringGraph) void session?.loadHistory(true)
      })
    node.onConnectionsChange = useChainCallback(
      node.onConnectionsChange,
      () => {
        queueMicrotask(() => {
          if (node.graph && !useApp().configuringGraph)
            session?.seedDraft(connectChat(node))
        })
      }
    )
    node.onExecuted = useChainCallback(node.onExecuted, (output) => {
      session?.receiveOutput(output)
    })
    attach()
  },
  afterConfigureGraph(_missingNodeTypes, _app, { graph }) {
    const store = useChatSessionStore()
    for (const node of mapUniqueNodes(graph, (node) =>
      node.comfyClass === 'Chat' ? node : undefined
    )) {
      const session = store.getController(graph.rootGraph.id, node.id)
      const draft = connectChat(node)
      session?.seedDraft(draft)
      void session?.loadHistory(true)
    }
  }
}
