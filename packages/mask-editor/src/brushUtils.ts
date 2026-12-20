export function getEffectiveBrushSize(
  radius: number,
  hardness: number,
): number {
  const SCALE_AT_ZERO_HARDNESS = 1.5
  const softnessGrowth = (1.0 - hardness) * (SCALE_AT_ZERO_HARDNESS - 1.0)
  return radius * (1.0 + softnessGrowth)
}

export function getEffectiveHardness(
  radius: number,
  hardness: number,
  effectiveRadius: number,
): number {
  if (effectiveRadius <= 0) return 0
  const hardCoreRadius = radius * hardness
  return hardCoreRadius / effectiveRadius
}
