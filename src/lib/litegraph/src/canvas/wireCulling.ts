import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

/** Room for a slot drawn a little outside its node's bounds. */
const SLOT_OVERHANG = 50

/**
 * Whether a wire between two nodes may be drawn inside an area.
 *
 * Both of a wire's slots lie within (or just outside) their nodes' bounds, so
 * the box around both nodes contains the box around the wire's ends, which is
 * what the renderer itself tests. When this box misses the area, the wire is
 * off screen and its slot positions need not be computed. A node not yet
 * measured has empty bounds, and its wires are kept.
 */
export function wireMayCross(
  area: ReadOnlyRect,
  origin: ReadOnlyRect,
  target: ReadOnlyRect
): boolean {
  if (isUnmeasured(origin) || isUnmeasured(target)) return true
  const left = Math.min(origin[0], target[0]) - SLOT_OVERHANG
  const top = Math.min(origin[1], target[1]) - SLOT_OVERHANG
  const right =
    Math.max(origin[0] + origin[2], target[0] + target[2]) + SLOT_OVERHANG
  const bottom =
    Math.max(origin[1] + origin[3], target[1] + target[3]) + SLOT_OVERHANG
  return (
    left <= area[0] + area[2] &&
    right >= area[0] &&
    top <= area[1] + area[3] &&
    bottom >= area[1]
  )
}

function isUnmeasured(rect: ReadOnlyRect): boolean {
  return rect[2] === 0 && rect[3] === 0
}
