import { mapUniqueNodes } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { markRaw } from 'vue'

import { isEmbeddedChatNode } from '@/platform/workflow/execution/embeddedChatNode'
import { ComponentWidgetImpl, addWidget } from '@/scripts/domWidget'
import type { ComfyExtension } from '@/types/comfy'

import { useChatSessionStore } from './chatSessionStore'
import ChatWidget from './ChatWidget.vue'

export const chatExtension: ComfyExtension = {
  name: 'Comfy.Chat',
  init() {
    useChatSessionStore()
  },
  nodeCreated(node) {
    if (node.comfyClass !== 'Chat' || !isEmbeddedChatNode(node.comfyClass))
      return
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
        getMinHeight: () => 560,
      },
    })
    widget.serialize = false
    addWidget(node, widget)
    node.setSize([540, 820])
  },
  afterConfigureGraph(_missingNodeTypes, _app, { graph }) {
    const store = useChatSessionStore()
    for (const node of mapUniqueNodes(graph, (node) =>
      node.comfyClass === 'Chat' ? node : undefined,
    ))
      store.attachNode(node)
  },
}
