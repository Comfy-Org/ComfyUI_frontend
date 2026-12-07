import { hasConvertibleSetGetNodes } from '@/core/graph/namedOutputs/setGetMigration'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import type { ComfyExtension } from '@/types/comfy'

export const setGetConversionExtension: ComfyExtension = {
  name: 'Comfy.SetGetConversion',

  getCanvasMenuItems(canvas: LGraphCanvas): IContextMenuValue[] {
    const root = canvas.graph?.rootGraph
    if (!root || !hasConvertibleSetGetNodes(root)) return []
    return [
      {
        content: 'Convert Set/Get Nodes to Named Links',
        callback: async () => {
          await useCommandStore().execute(
            'Comfy.Canvas.ConvertSetGetNodesToNamedLinks'
          )
        }
      }
    ]
  }
}
