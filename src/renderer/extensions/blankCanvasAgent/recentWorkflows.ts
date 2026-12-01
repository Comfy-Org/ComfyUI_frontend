/**
 * DES-1383: the Recents list on the blank canvas. ComfyUI keeps no history of
 * opened workflows across sessions, so "recent" means the saved workflows in
 * the user's workflows folder, newest edit first. `lastModified` is the file's
 * modified time from `/userdata`, which is why the rows say "Edited".
 */
interface SavedWorkflowLike {
  path: string
  lastModified: number
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY

export function pickRecentWorkflows<T extends SavedWorkflowLike>(
  workflows: readonly T[],
  { limit, excludePath }: { limit: number; excludePath?: string }
): T[] {
  return workflows
    .filter((workflow) => workflow.path !== excludePath)
    .sort((a, b) => b.lastModified - a.lastModified)
    .slice(0, limit)
}

interface EditedAgoOptions {
  now: number
  /** Translated "just now" for edits inside the last minute. */
  justNow: string
  locale?: string
  timeZone?: string
}

export function formatEditedAgo(
  timestamp: number,
  { now, justNow, locale = 'en', timeZone }: EditedAgoOptions
): string {
  const elapsed = Math.max(0, now - timestamp)
  if (elapsed < MINUTE) return justNow
  if (elapsed >= WEEK) {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      timeZone
    }).format(timestamp)
  }

  const relative = new Intl.RelativeTimeFormat(locale, {
    style: 'narrow',
    numeric: 'auto'
  })
  if (elapsed < HOUR) {
    return relative.format(-Math.floor(elapsed / MINUTE), 'minute')
  }
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour')
  return relative.format(-Math.floor(elapsed / DAY), 'day')
}
