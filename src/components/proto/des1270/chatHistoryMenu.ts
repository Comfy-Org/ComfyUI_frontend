import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'
import type { HistoryGroups } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

/** One row of the chat history menu. */
export interface HistoryMenuRow {
  id: string
  title: string
  updatedAt: number
  subtitle?: string
  status?: PinStatus
}

type RowMeta = (
  id: string
) => { subtitle: string; status: PinStatus } | undefined

/** The history groups as one list, newest first, with canvas chats' node line and status. */
export function historyRows(
  groups: HistoryGroups,
  rowMeta?: RowMeta
): HistoryMenuRow[] {
  return [
    ...groups.current,
    ...groups.today,
    ...groups.yesterday,
    ...groups.earlier
  ]
    .map((session) => ({
      id: session.id,
      title: session.title,
      updatedAt: session.updatedAt,
      ...rowMeta?.(session.id)
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Rows whose title or node line contains every word of `query`, ignoring case. */
export function filterRows(
  rows: readonly HistoryMenuRow[],
  query: string
): HistoryMenuRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...rows]
  return rows.filter((row) => {
    const text = `${row.title} ${row.subtitle ?? ''}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60]
]

/** "just now", "5 minutes ago", "last week": how long ago `then` was. */
export function relativeTime(
  then: number,
  now: number,
  locale: string
): string {
  const seconds = Math.round((then - now) / 1000)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  for (const [unit, size] of UNITS)
    if (Math.abs(seconds) >= size)
      return format.format(Math.round(seconds / size), unit)
  return format.format(0, 'second')
}
