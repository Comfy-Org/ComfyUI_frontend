/** Elapsed time as `m:ss`, or `h:mm:ss` from one hour on. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor(totalSeconds / 60) % 60
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`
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
