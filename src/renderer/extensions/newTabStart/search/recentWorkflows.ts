const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY

/** One of the user's workflows, saved or open in another tab. */
export interface RecentWorkflowRow<W = unknown> {
  key: string
  name: string
  path: string
  editedAt: number
  /** Already open in another tab; picking it switches there. */
  open: boolean
  /** Open but never saved, so it has no edit time worth showing. */
  unsaved: boolean
  workflow: W
}

/** Most recently edited first. */
export function byLastEdit<T extends { editedAt: number }>(
  rows: readonly T[]
): T[] {
  return [...rows].sort((a, b) => b.editedAt - a.editedAt)
}

/**
 * Rows whose path contains every word of the query, newest edit first.
 * The same path match as the Workflows sidebar, per word.
 */
export function matchRecentWorkflows<
  T extends { path: string; editedAt: number }
>(rows: readonly T[], query: string, limit: number): T[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return byLastEdit(
    rows.filter((row) => {
      const path = row.path.toLocaleLowerCase()
      return words.every((word) => path.includes(word))
    })
  ).slice(0, limit)
}

/** The folder a workflow lives in, such as "client/acme", or undefined at the top level. */
export function workflowFolder(path: string): string | undefined {
  const parts = path.replace(/^workflows\//, '').split('/')
  return parts.length > 1 ? parts.slice(0, -1).join('/') : undefined
}

interface EditedAgoOptions {
  now: number
  justNow: string
  locale?: string
  timeZone?: string
}

/** "12m ago", "yesterday", or a short date after a week. */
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
  if (elapsed < HOUR)
    return relative.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour')
  return relative.format(-Math.floor(elapsed / DAY), 'day')
}
