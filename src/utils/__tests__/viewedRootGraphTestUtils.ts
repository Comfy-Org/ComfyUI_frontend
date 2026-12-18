import { markRaw } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

/** Puts `graph` on the canvas, which makes its root graph the viewed root graph. */
export function showGraphOnCanvas(graph: LGraph): void {
  useCanvasStore().currentGraph = markRaw(graph)
}
