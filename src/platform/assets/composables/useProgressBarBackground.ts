type ProgressPercent = number | undefined

const progressBarContainerClass = 'absolute inset-0'
const progressBarBaseClass =
  'pointer-events-none absolute inset-y-0 left-0 h-full transition-[width]'
const progressBarPrimaryClass = `${progressBarBaseClass} bg-primary/30`
const progressBarSecondaryClass = `${progressBarBaseClass} bg-primary/15`

function clampPercent(value: number) {
  return Math.min(100, Math.max(0, value))
}

function normalizeProgressPercent(value: ProgressPercent) {
  if (value === undefined || !Number.isFinite(value)) return undefined

  return clampPercent(value)
}

function hasProgressPercent(value: ProgressPercent) {
  return normalizeProgressPercent(value) !== undefined
}

function progressPercentStyle(value: ProgressPercent) {
  const normalized = normalizeProgressPercent(value)

  if (normalized === undefined) return undefined

  return { width: `${normalized}%` }
}

export function useProgressBarBackground() {
  return {
    progressBarContainerClass,
    progressBarPrimaryClass,
    progressBarSecondaryClass,
    hasProgressPercent,
    progressPercentStyle,
  }
}
