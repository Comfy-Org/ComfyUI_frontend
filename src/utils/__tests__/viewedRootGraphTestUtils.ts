import type { LGraph } from '@comfyorg/litegraph/litegraph'
import { markRaw } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

/** Puts `graph` on the canvas, which makes its root graph the viewed root graph. */
export function showGraphOnCanvas(graph: LGraph): void {
  useCanvasStore().currentGraph = markRaw(graph)
}
