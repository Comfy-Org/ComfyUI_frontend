import { markRaw } from 'vue'

import { ComponentWidgetImpl, addWidget } from '@/scripts/domWidget'
import type { ComfyExtension } from '@/types/comfy'
import { mapUniqueNodes } from '@/utils/graphTraversalUtil'

import ChatWidget from './ChatWidget.vue'
import { connectChat } from './chatGraph'
import { useChatSessionStore } from './chatSessionStore'

export const chatExtension: ComfyExtension = {
  name: 'Comfy.Chat',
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
    const store = useChatSessionStore()
    for (const node of mapUniqueNodes(graph, (node) =>
      node.comfyClass === 'Chat' ? node : undefined
    )) {
      const session = store.openSession(graph.rootGraph, node.id)
      const draft = connectChat(node)
      session?.seedDraft(draft)
      void session?.loadHistory(true)
    }
  }
}
