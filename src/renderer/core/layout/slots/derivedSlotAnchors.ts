import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'

/** A node's expanded slot anchors relative to `node.pos`. */
export interface DerivedSlotAnchors {
  input: ReadonlyMap<number, Point2D>
  output: ReadonlyMap<number, Point2D>
}

/** A slot bundled into the title bar anchors at the title's left or right edge, half a header high, relative to `node.pos`. */
export function titleEdgeSlotAnchor({
  direction,
  width,
  headerHeight,
  titleHeight
}: {
  direction: 'input' | 'output'
  width: number
  headerHeight: number
  titleHeight: number
}): Point2D {
  return {
    x: direction === 'input' ? 0 : width,
    y: headerHeight / 2 - titleHeight
  }
}
