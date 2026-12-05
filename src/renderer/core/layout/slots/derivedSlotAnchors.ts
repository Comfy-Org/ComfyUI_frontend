import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'

export interface DerivedSlotAnchors {
  input: ReadonlyMap<number, Point2D>
  output: ReadonlyMap<number, Point2D>
}
