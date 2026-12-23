import { useNodeDefStore } from '@/stores/nodeDefStore'

export function isEmbeddedChatNode(classType: string | undefined) {
  return (
    (classType === 'Chat' || classType === 'ChatInput') &&
    useNodeDefStore().getNodeDefByName(classType)?.python_module ===
      'comfy_extras.nodes_chat'
  )
}
