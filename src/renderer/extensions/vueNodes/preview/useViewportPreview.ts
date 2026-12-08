import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { watchDebounced } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import { computed, ref, shallowRef, watch } from 'vue'

import {
  useCanvasViewportObserver,
  visibleCanvasViewport
} from '@/composables/canvas/visibleCanvasViewport'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { nodesInRenderOrder } from '@/renderer/core/canvas/litegraph/arrangeForLegacyRender'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import {
  mountedNodeSizeRevision,
  readMountedNodeSize
} from '@/renderer/core/layout/store/mountedNodeSizes'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'

import { useImagePreviewStore } from '@/renderer/extensions/vueNodes/stores/imagePreviewStore'

import { selectFullResolutionGrants } from './viewportPreview'

const NO_GRANTS: ReadonlyMap<NodeId, true | string> = new Map()

export function useViewportPreview({
  canvasElement,
  enabled,
  nodes
}: {
  canvasElement: () => HTMLCanvasElement | null
  enabled: () => boolean
  nodes: () => readonly NodeState[]
}) {
  const canvasStore = useCanvasStore()
  const imagePreviewStore = useImagePreviewStore()
  const { nodeImages } = imagePreviewStore
  const { camera, screenToCanvas } = useTransformState()
  const viewportRevision = ref(0)
  const layoutRevision = layoutStore.getVersion()
  const nodeFlags = computed(() =>
    nodes().map(({ id, flags }) => [id, flags.collapsed, flags.ghost])
  )
  const preview = shallowRef<{
    graph: typeof canvasStore.currentGraph
    grants: ReadonlyMap<NodeId, true | string>
    evaluated: ReadonlyMap<NodeId, string>
  }>()

  useCanvasViewportObserver(
    () => (enabled() ? canvasElement() : null),
    () => viewportRevision.value++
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
        [...nodeImages.values()]
      ],
    () => {
      const { rootGraphId, currentGraph: graph, canvas } = canvasStore
      if (!enabled() || !rootGraphId || !graph || !canvas) {
        preview.value = undefined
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
                bottom: y + height
              }
            }
          ]
        })
      ).reverse()
      const images = new Map(nodeImages)
      const previous =
        preview.value?.graph === graph ? preview.value.grants : undefined
      const grants = selectFullResolutionGrants(
        frontToBack,
        {
          left: topLeft.x,
          top: topLeft.y,
          right: bottomRight.x,
          bottom: bottomRight.y
        },
        images,
        previous
      )
      preview.value = {
        graph,
        grants: previous && isEqual(previous, grants) ? previous : grants,
        evaluated: new Map(
          [...images].map(([id, { source }]) => [id, source] as const)
        )
      }
    },
    { debounce: 150, maxWait: 300, immediate: true }
  )

  watch(
    preview,
    (current) =>
      imagePreviewStore.markBudgetEvaluated(current?.evaluated ?? new Map()),
    { flush: 'post' }
  )

  return computed(() =>
    enabled() && preview.value?.graph === canvasStore.currentGraph
      ? preview.value.grants
      : NO_GRANTS
  )
}
