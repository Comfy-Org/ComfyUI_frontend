import type { PanZoom as DragAndScaleState } from '@comfyorg/shared-frontend-utils/geometry'
import { clamp } from 'es-toolkit'

import {
  DEFAULT_MAX_SCALE,
  DEFAULT_MIN_SCALE,
} from '@/lib/litegraph/src/DragAndScale'

interface CameraScaleRange {
  readonly minScale: number
  readonly maxScale: number
}

const defaultScaleRange: CameraScaleRange = {
  minScale: DEFAULT_MIN_SCALE,
  maxScale: DEFAULT_MAX_SCALE,
}

export function normalizeCameraState(
  value: unknown,
  { minScale, maxScale }: CameraScaleRange = defaultScaleRange,
): DragAndScaleState | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('offset' in value) ||
    !('scale' in value) ||
    typeof value.offset !== 'object' ||
    value.offset === null
  ) {
    return null
  }

  if (
    '0' in value.offset &&
    '1' in value.offset &&
    typeof value.offset[0] === 'number' &&
    Number.isFinite(value.offset[0]) &&
    typeof value.offset[1] === 'number' &&
    Number.isFinite(value.offset[1]) &&
    typeof value.scale === 'number' &&
    Number.isFinite(value.scale) &&
    value.scale > 0
  ) {
    return {
      offset: [value.offset[0], value.offset[1]],
      scale: clamp(value.scale, minScale, maxScale),
    }
  }

  return null
}
