/** Elapsed time as `m:ss`, the way a running job row shows it. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

export function formatRunningSubtitle(
  progress: number,
  elapsedMs?: number,
): string {
  const percent = `${Math.round(progress)}%`
  return elapsedMs === undefined
    ? percent
    : `${percent} · ${formatElapsed(elapsedMs)}`
}
