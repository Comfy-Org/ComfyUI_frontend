import type { AppContext } from 'vue'
import { h, render } from 'vue'

import NodePreview from '@/components/node/NodePreview.vue'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import type { ComfyNodeDef as ComfyNodeDefV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

export function renderNodePreview(
  container: HTMLElement,
  nodeDef: ComfyNodeDefV2,
  appContext: AppContext,
): () => void {
  const vnode = h(
    TooltipProvider,
    { disabled: true },
    { default: () => h(NodePreview, { nodeDef }) },
  )
  vnode.appContext = appContext
  render(vnode, container)
  return () => render(null, container)
}
