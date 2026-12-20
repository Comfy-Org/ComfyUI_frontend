import { clamp } from 'es-toolkit'

import type { RangeValue } from '@comfyorg/graph-model/widgets'

const MIN_POSITION_WITH_FINITE_GAMMA = 0.001
const MAX_POSITION_WITH_NONZERO_GAMMA = 0.999

export function positionToGamma(position: number): number {
  const clamped = clamp(
    position,
    MIN_POSITION_WITH_FINITE_GAMMA,
    MAX_POSITION_WITH_NONZERO_GAMMA,
  )
  return -Math.log2(clamped)
}

export function gammaToPosition(gamma: number): number {
  return Math.pow(2, -gamma)
}

export function isRangeValue(value: unknown): value is RangeValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false
  const v = value as Record<string, unknown>
  const hasFiniteBounds = Number.isFinite(v.min) && Number.isFinite(v.max)
  const hasValidMidpoint =
    v.midpoint === undefined || Number.isFinite(v.midpoint)
  return hasFiniteBounds && hasValidMidpoint
}
