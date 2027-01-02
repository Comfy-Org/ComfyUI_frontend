import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { ComfyExtension } from '@/types/comfy'
import { processDynamicPrompt } from '@/utils/formatUtil'

export const dynamicPromptsExtension: ComfyExtension = {
  name: 'Comfy.DynamicPrompts',
  nodeCreated(node: LGraphNode) {
    if (node.widgets) {
      const widgets = node.widgets.filter((w) => w.dynamicPrompts)
      for (const widget of widgets) {
        widget.serializeValue = () => {
          if (typeof widget.value !== 'string') return widget.value

          return processDynamicPrompt(widget.value)
        }
      }
    }
  },
}
