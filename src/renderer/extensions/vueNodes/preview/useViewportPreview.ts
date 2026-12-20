import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { watchDebounced } from '@vueuse/core'
import { computed, onScopeDispose, ref, watch } from 'vue'

import {
  useCanvasViewportObserver,
  visibleCanvasViewport,
} from '@/composables/canvas/visibleCanvasViewport'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { nodesInRenderOrder } from '@/renderer/core/canvas/litegraph/arrangeForLegacyRender'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import {
  mountedNodeSizeRevision,
  readMountedNodeSize,
} from '@/renderer/core/layout/store/mountedNodeSizes'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'

import { useImagePreviewStore } from '@/renderer/extensions/vueNodes/stores/imagePreviewStore'

export function useViewportPreview({
  canvasElement,
  enabled,
  nodes,
}: {
  canvasElement: () => HTMLCanvasElement | null
  enabled: () => boolean
  nodes: () => readonly NodeState[]
}) {
  const canvasStore = useCanvasStore()
  const imagePreviewStore = useImagePreviewStore()
  const { camera, screenToCanvas } = useTransformState()
  const viewportRevision = ref(0)
  const layoutRevision = layoutStore.getVersion()
  const nodeFlags = computed(() =>
    nodes().map(({ id, flags }) => [id, flags.collapsed, flags.ghost]),
  )

  useCanvasViewportObserver(
    () => (enabled() ? canvasElement() : null),
    () => viewportRevision.value++,
  )

  watchDebounced(
    () =>
      enabled() && [
        canvasStore.currentGraph,
        canvasStore.canvas,
        nodeFlags.value,
        layoutRevision.value,
        mountedNodeSizeRevision(),
        viewportRevision.value,
        camera.x,
        camera.y,
        camera.z,
        imagePreviewStore.budgetImages,
      ],
    () => {
      const { rootGraphId, currentGraph: graph, canvas } = canvasStore
      if (!enabled() || !rootGraphId || !graph || !canvas) {
        imagePreviewStore.clearBudget()
        return
      }
      const [left, top, width, height] = visibleCanvasViewport(canvas)
      const topLeft = screenToCanvas({ x: left, y: top })
      const bottomRight = screenToCanvas({ x: left + width, y: top + height })
      const frontToBack = nodesInRenderOrder(
        nodes().flatMap(({ id, flags }) => {
          if (flags.ghost) return []
          const collapsed = !!flags.collapsed
          const layout = layoutStore.getNodeLayout(rootGraphId, id)
          if (!layout) return []
          const { x, y } = layout.position
          const measured = readMountedNodeSize(graph, id, { collapsed })
          if (collapsed && !measured) return []
          const { width, height } = measured ?? layout.size
          return [
            {
              id,
              collapsed,
              zIndex: layout.zIndex,
              bounds: {
                left: x,
                top: y - LiteGraph.NODE_TITLE_HEIGHT,
                right: x + width,
                bottom: y + height,
              },
            },
          ]
        }),
      ).reverse()
      imagePreviewStore.evaluateBudget(frontToBack, {
        left: topLeft.x,
        top: topLeft.y,
        right: bottomRight.x,
        bottom: bottomRight.y,
      })
    },
    { debounce: 150, maxWait: 300, immediate: true },
  )

  watch(
    () => canvasStore.currentGraph,
    () => imagePreviewStore.clearBudget(),
    { flush: 'sync' },
  )
  onScopeDispose(() => imagePreviewStore.clearBudget())
}
