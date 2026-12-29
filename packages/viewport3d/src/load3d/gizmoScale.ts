import type { Point2D, Vector3 } from '@comfyorg/shared-frontend-utils/geometry'

export const UNIFORM_SCALE_PIXELS_PER_E = 120
export const MIN_SCALE_MAGNITUDE = 0.001
export const PRECISE_POINTER_FACTOR = 0.1

const SCALE_COMPONENTS = ['x', 'y', 'z'] as const

export function uniformScaleFactor(dragPixels: Point2D): number {
  return Math.exp((dragPixels.x - dragPixels.y) / UNIFORM_SCALE_PIXELS_PER_E)
}

function keepSignAndMagnitude(value: number, start: number): number {
  const sign = start < 0 ? -1 : 1
  const magnitude = Math.sign(value) === sign ? Math.abs(value) : 0
  return sign * Math.max(magnitude, MIN_SCALE_MAGNITUDE)
}

export function clampScaleToStart(
  scale: Vector3,
  start: Vector3,
  axis: string,
): Vector3 {
  const [x, y, z] = SCALE_COMPONENTS.map((component) =>
    axis.includes(component.toUpperCase())
      ? keepSignAndMagnitude(scale[component], start[component])
      : scale[component],
  )
  return { x, y, z }
}

export function advanceVirtualPointer(
  virtual: Point2D,
  rawDelta: Point2D,
  precise: boolean,
): Point2D {
  const factor = precise ? PRECISE_POINTER_FACTOR : 1
  return {
    x: virtual.x + rawDelta.x * factor,
    y: virtual.y + rawDelta.y * factor,
  }
}
