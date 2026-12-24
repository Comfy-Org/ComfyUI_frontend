import type { NodeLayout } from '@comfyorg/graph-model/layout'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useLayoutMutations } from '@comfyorg/graph-state/layout/layoutMutations'
import { layoutStore } from '@comfyorg/graph-state/layout/layoutStore'
import { LayoutSource } from '@comfyorg/graph-state/layout/types'
import { onCanvasFrame } from '@comfyorg/litegraph/canvas/canvasFrame'
import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { computed, shallowRef, toValue, watch } from 'vue'
import type { ComputedRef, MaybeRefOrGetter } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export function useNodeLayout(nodeIdMaybe: MaybeRefOrGetter<NodeId>) {
  const nodeId = toValue(nodeIdMaybe)
  const mutations = useLayoutMutations(LayoutSource.Vue)
  const canvasStore = useCanvasStore()

  const layoutRef = shallowRef<ComputedRef<NodeLayout | null> | null>(null)
  watch(
    () => canvasStore.rootGraphId,
    (rootGraphId) => {
      if (!rootGraphId) {
        layoutRef.value = null
        return
      }

      layoutRef.value = layoutStore.getNodeLayoutRef(rootGraphId, nodeId)
    },
    { immediate: true },
  )

  const layout = computed(() => layoutRef.value?.value ?? null)

  const position = shallowRef(layout.value?.position ?? { x: 0, y: 0 })
  watch(
    [
      () => layout.value?.position.x ?? 0,
      () => layout.value?.position.y ?? 0,
      () => canvasStore.canvas,
    ],
    ([x, y, canvas], _, onCleanup) => {
      if (!canvas) {
        position.value = { x, y }
        return
      }
      const stop = onCanvasFrame(canvas, 'present', () => {
        position.value = { x, y }
        stop()
      })
      onCleanup(stop)
    },
    { flush: 'sync' },
  )
  const size = computed(() => layout.value?.size ?? { width: 200, height: 100 })

  const zIndex = computed(() => layout.value?.zIndex ?? 0)

  function moveNodeTo(position: Point) {
    const { rootGraphId } = canvasStore
    if (!rootGraphId) return

    mutations.moveNode(rootGraphId, nodeId, position)
  }

  return {
    position,
    size,
    zIndex,

    moveNodeTo,
  }
}
