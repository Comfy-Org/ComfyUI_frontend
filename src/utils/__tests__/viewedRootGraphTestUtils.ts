import { markRaw } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export function showGraphOnCanvas(graph: LGraph): void {
  useCanvasStore().currentGraph = markRaw(graph)
}
