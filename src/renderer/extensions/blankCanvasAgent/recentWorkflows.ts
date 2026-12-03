import { meaningfulTerms } from './templateMatch'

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

interface SearchableSaved {
  name: string
  editedAt: number
  path?: string
}

const SAVED_MATCH_LIMIT = 2

/** Saved workflows whose name or folder contains every meaningful word of the query, newest edit first. */
export function matchSavedWorkflows<T extends SearchableSaved>(
  rows: readonly T[],
  query: string,
  { limit = SAVED_MATCH_LIMIT }: { limit?: number } = {}
): T[] {
  const terms = meaningfulTerms(query)
  if (terms.length === 0) return []
  return rows
    .filter((row) => {
      const haystack = (row.path ?? row.name).toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
    .sort((a, b) => b.editedAt - a.editedAt)
    .slice(0, limit)
}

/** How many Recents rows fit in the space left on screen, so the start screen never scrolls. */
export function recentRowsThatFit({
  available,
  rowHeight,
  max
}: {
  available: number
  rowHeight: number
  max: number
}): number {
  return Math.max(0, Math.min(max, Math.floor(available / rowHeight)))
}

/** The folder a saved workflow lives in, such as "client/acme", or undefined at the top level. */
export function workflowFolder(path: string | undefined): string | undefined {
  if (!path) return undefined
  const parts = path.replace(/^workflows\//, '').split('/')
  return parts.length > 1 ? parts.slice(0, -1).join('/') : undefined
}
