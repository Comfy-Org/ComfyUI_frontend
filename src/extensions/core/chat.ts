import { effectScope, markRaw, shallowReactive } from 'vue'

import ChatWidget from '@/components/graph/ChatWidget.vue'
import { useChainCallback } from '@/composables/functional/useChainCallback'
import type { ChatNodeLifecycle } from '@/composables/node/useChatNode'
import { useChatNode } from '@/composables/node/useChatNode'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import { ComponentWidgetImpl, addWidget } from '@/scripts/domWidget'
import type { ComfyExtension } from '@/types/comfy'
import { connectChat } from '@/utils/chatUtil'
import { mapUniqueNodes } from '@/utils/graphTraversalUtil'

const lifecycles = new WeakMap<LGraphNode, ChatNodeLifecycle>()

export const chatExtension: ComfyExtension = {
  name: 'Comfy.Chat',
  nodeCreated(node) {
    if (node.comfyClass !== 'Chat') return
    const lifecycle = shallowReactive<ChatNodeLifecycle>({
      revision: 0,
      draft: '',
      output: null
    })
    lifecycles.set(node, lifecycle)
    const scope = effectScope(true)
    scope.run(() => {
      const session = useChatNode(node, lifecycle)
      const widget = new ComponentWidgetImpl({
        type: 'component',
        node,
        name: 'conversation',
        component: markRaw(ChatWidget),
        inputSpec: { name: 'conversation', type: 'CHAT', isPreview: true },
        props: { session },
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
          lifecycle.revision++
        })
      let wiring = false
      function wire() {
        if (wiring || !node.graph || useApp().configuringGraph) return
        wiring = true
        try {
          const draft = connectChat(node)
          if (draft) lifecycle.draft = draft
        } finally {
          wiring = false
        }
      }
      node.onConnectionsChange = useChainCallback(
        node.onConnectionsChange,
        () => queueMicrotask(wire)
      )
      node.onAdded = useChainCallback(node.onAdded, () => {
        lifecycle.revision++
      })
      node.onExecuted = useChainCallback(node.onExecuted, (output) => {
        lifecycle.output = output
      })
    })
    node.onRemoved = useChainCallback(node.onRemoved, () => scope.stop())
  },
  afterConfigureGraph(_missingNodeTypes, _app, { graph }) {
    const chats = mapUniqueNodes(graph, (node) => {
      const lifecycle = lifecycles.get(node)
      return lifecycle ? { node, lifecycle } : undefined
    })
    for (const { node, lifecycle } of chats) {
      const draft = connectChat(node)
      if (draft) lifecycle.draft = draft
      lifecycle.revision++
    }
  }
}
