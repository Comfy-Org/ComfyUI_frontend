const ZOOM_DIGITS = 4
const FNV_OFFSET = 2166136261
const FNV_PRIME = 16777619
const PART_END = 7
const HUNDREDTHS = 100

export type LookPart = string | number | boolean | null | undefined

/** The view's zoom, rounded so that tiny float drift does not count as a change. */
export function exactZoom(scale: number): number {
  return Number(scale.toPrecision(ZOOM_DIGITS))
}

/** A 32-bit FNV-1a hash of everything that is drawn, used to tell when a picture is stale. */
export function lookSignature(parts: readonly LookPart[]): number {
  let hash = FNV_OFFSET
  for (const part of parts) {
    if (typeof part === 'number') {
      hash = Math.imul(hash ^ Math.round(part * HUNDREDTHS), FNV_PRIME)
    } else {
      const text = String(part)
      for (let index = 0; index < text.length; index++)
        hash = Math.imul(hash ^ text.charCodeAt(index), FNV_PRIME)
    }
    hash = Math.imul(hash ^ PART_END, FNV_PRIME)
  }
  return hash
}
