import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { createSharedComposable } from '@vueuse/core'
import { computed, reactive, readonly } from 'vue'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

interface Camera extends Point {
  z: number
}

function useTransformStateIndividual() {
  const camera = reactive<Camera>({
    x: 0,
    y: 0,
    z: 1,
  })

  const transformStyle = computed(() => ({
    transform: `scale3d(${camera.z}, ${camera.z}, ${camera.z}) translate3d(${camera.x}px, ${camera.y}px, 0)`,
    transformOrigin: '0 0',
  }))

  function syncWithCanvas(canvas: LGraphCanvas) {
    camera.x = canvas.ds.offset[0]
    camera.y = canvas.ds.offset[1]
    camera.z = canvas.ds.scale || 1
  }

  const screenToCanvas = (point: Point): Point => {
    return {
      x: point.x / camera.z - camera.x,
      y: point.y / camera.z - camera.y,
    }
  }

  function canvasToScreen(point: Point): Point {
    return {
      x: (point.x + camera.x) * camera.z,
      y: (point.y + camera.y) * camera.z,
    }
  }

  return {
    camera: readonly(camera),
    transformStyle,
    syncWithCanvas,
    screenToCanvas,
    canvasToScreen,
  }
}

export const useTransformState = createSharedComposable(
  useTransformStateIndividual,
)
