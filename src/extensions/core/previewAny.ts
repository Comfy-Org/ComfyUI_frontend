import { addTextPreviewWidgets } from '@/extensions/core/textPreviewWidgets'
import type { ComfyExtension } from '@/types/comfy'

export const previewAnyExtension: ComfyExtension = {
  name: 'Comfy.PreviewAny',
  nodeCreated(node) {
    if (node.constructor.comfyClass === 'PreviewAny')
      addTextPreviewWidgets(node)
  },
}
