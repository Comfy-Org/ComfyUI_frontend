import { useElementBounding, useEventListener } from '@vueuse/core'
import { effectScope, watch } from 'vue'

import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { RectTarget } from '@/platform/onboarding/coachmarkRegistry'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

export function canvasNodeTarget(nodeId: NodeId): RectTarget {
  const { camera } = useTransformState()
  const canvasStore = useCanvasStore()
  const resolvedGraph = canvasStore.currentGraph
  const scope = effectScope(true)
  const layout = resolvedGraph
    ? scope.run(() =>
        layoutStore.getNodeLayoutRef(resolvedGraph.rootGraph.id, nodeId),
      )
    : null
  const canvasBounds = scope.run(() =>
    useElementBounding(() => canvasStore.canvas?.canvas),
  )!

  return {
    getRect: () => {
      if (canvasStore.currentGraph !== resolvedGraph) return null
      if (canvasStore.currentGraph?.getNodeById(nodeId)?.collapsed) return null

      const bounds = layout?.value?.bounds
      if (!bounds) return null

      const title = LiteGraph.NODE_TITLE_HEIGHT || 0
      const { x, y, z } = camera
      return new DOMRect(
        (bounds.x + x) * z + canvasBounds.left.value,
        (bounds.y - title + y) * z + canvasBounds.top.value,
        bounds.width * z,
        (bounds.height + title) * z,
      )
    },
    onMove: (notify) => {
      const stopWatch = watch(
        () => [camera.x, camera.y, camera.z, layout?.value],
        notify,
        { flush: 'post' },
      )
      const stopResize = useEventListener(window, 'resize', notify)
      return () => {
        stopWatch()
        stopResize()
      }
    },
    dispose: () => scope.stop(),
  }
}
