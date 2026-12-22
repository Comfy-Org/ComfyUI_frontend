import { clamp } from 'es-toolkit/math'

export interface Point2D {
  x: number
  y: number
}

export interface Size2D {
  width: number
  height: number
}

export interface Bounds extends Point2D, Size2D {}

export interface CompactSize {
  w: number
  h: number
}

export interface CompactRect extends Point2D, CompactSize {}

export interface Extents {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface SizedExtents extends Extents, Size2D {}

export interface MinBounds extends Size2D {
  minX: number
  minY: number
}

export interface RectEdges {
  left: number
  top: number
  right: number
  bottom: number
}

export type ReadOnlyRectEdges = Readonly<RectEdges>
export type RectSide = keyof RectEdges
export type CompassCorners = 'NE' | 'SE' | 'SW' | 'NW'

export function boundsToEdges({
  x,
  y,
  width,
  height,
}: Readonly<Bounds>): RectEdges {
  return { left: x, top: y, right: x + width, bottom: y + height }
}

/** Clamps each edge independently, preserving zero-area results. */
export function clipRectToBounds(
  rect: ReadOnlyRectEdges,
  bounds: ReadOnlyRectEdges,
): RectEdges {
  return {
    left: clamp(rect.left, bounds.left, bounds.right),
    top: clamp(rect.top, bounds.top, bounds.bottom),
    right: clamp(rect.right, bounds.left, bounds.right),
    bottom: clamp(rect.bottom, bounds.top, bounds.bottom),
  }
}

export function rectArea({
  left,
  right,
  top,
  bottom,
}: ReadOnlyRectEdges): number {
  return (right - left) * (bottom - top)
}

/** Returns only intersections with positive width and height. */
export function intersectRects(
  a: ReadOnlyRectEdges,
  b: ReadOnlyRectEdges,
): RectEdges | undefined {
  const rect = clipRectToBounds(a, b)
  if (rect.left < rect.right && rect.top < rect.bottom) return rect
}

/** Returns disjoint pieces of the rectangle outside the cover. */
export function subtractRect(
  rect: RectEdges,
  cover: ReadOnlyRectEdges,
): RectEdges[] {
  const overlap = intersectRects(rect, cover)
  if (!overlap) return [rect]

  const { left, right, top, bottom } = overlap
  const remaining: RectEdges[] = []
  if (rect.top < top) remaining.push({ ...rect, bottom: top })
  if (rect.bottom > bottom) remaining.push({ ...rect, top: bottom })
  if (rect.left < left)
    remaining.push({ left: rect.left, right: left, top, bottom })
  if (rect.right > right)
    remaining.push({ left: right, right: rect.right, top, bottom })
  return remaining
}

export interface Vector3 extends Point2D {
  z: number
}

export interface Quaternion extends Vector3 {
  w: number
}

export type PointTuple = [x: number, y: number]
export type SizeTuple = [width: number, height: number]
export type Vector3Tuple = [x: number, y: number, z: number]
export type RectTuple = [x: number, y: number, width: number, height: number]
export type Rect = RectTuple | Float64Array
export type ReadOnlyRect =
  | Readonly<RectTuple>
  | ReadOnlyTypedArray<Float64Array>

export type ReadOnlyTypedArray<T extends Float64Array> = Omit<
  Readonly<T>,
  'fill' | 'copyWithin' | 'reverse' | 'set' | 'sort' | 'subarray'
>

export interface HasBoundingRect {
  readonly boundingRect: ReadOnlyRect
}

export type CubicBezier = readonly [
  PointTuple,
  PointTuple,
  PointTuple,
  PointTuple,
]

export interface PanZoom {
  offset: PointTuple
  scale: number
}

export interface PositionedRect {
  pos: PointTuple
  size: SizeTuple
}

export interface PositionConfig extends PositionedRect {
  scale?: number
}

export interface LoosePositionedRect {
  pos?: ArrayLike<number>
  size?: ArrayLike<number>
}
