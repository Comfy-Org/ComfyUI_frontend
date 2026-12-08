import type { Size2D } from '@comfyorg/shared-frontend-utils/geometry'

import { MIN_NODE_WIDTH } from '@/renderer/core/layout/transform/graphRenderTransform'

interface MinimumMeasurement {
  scale: number
  rowSlack: number
}

function minContentHeight(
  element: HTMLElement,
  width: number,
  { scale, rowSlack }: MinimumMeasurement
) {
  const savedWidth = element.style.getPropertyValue('--node-width')
  const savedHeight = element.style.getPropertyValue('--node-height')
  element.style.setProperty('--node-width', `${width}px`)
  element.style.setProperty('--node-height', '0px')
  const measured = element.getBoundingClientRect().height
  element.style.setProperty('--node-height', savedHeight || '')
  element.style.setProperty('--node-width', savedWidth || '')
  return measured / (scale || 1) - rowSlack
}

/** The smallest drawn size a mounted node accepts at `width`, measured from its content. */
export function measureNodeMinimum(
  element: HTMLElement,
  width: number,
  measurement: MinimumMeasurement
): Size2D {
  const minWidth =
    parseFloat(element.style.getPropertyValue('--min-node-width') || '0') ||
    MIN_NODE_WIDTH
  return {
    width: minWidth,
    height: minContentHeight(element, Math.max(width, minWidth), measurement)
  }
}
