import type {
  CanvasChat,
  PinStatus
} from '@/workbench/extensions/agent/proto/des1270'
import type { HistoryGroups } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

/** A canvas chat's node line in the history: what it shows, its icon, and the names for hover and search. */
export interface ChatRowMeta {
  subtitle: string
  status: PinStatus
  onWorkflow: boolean
  nodeList: string
  nodeTitles: string[]
  preview?: string
}

/** One row of the chat history menu. */
export interface HistoryMenuRow extends Partial<ChatRowMeta> {
  id: string
  title: string
  updatedAt: number
}

type RowMeta = (id: string) => ChatRowMeta | undefined

/** The node line for a canvas chat: "KSampler +2", with every name listed for hover, removed ones marked. */
export function canvasChatMeta(
  chat: Pick<CanvasChat, 'nodeIds' | 'nodeTitles' | 'removedIds' | 'status'> &
    Partial<Pick<CanvasChat, 'messages'>>,
  labels: { workflow: string; removed: (name: string) => string }
): ChatRowMeta {
  const removed = new Set(chat.removedIds)
  const names = chat.nodeTitles.map((name, i) =>
    removed.has(chat.nodeIds[i]) ? labels.removed(name) : name
  )
  const base = {
    status: chat.status,
    nodeTitles: chat.nodeTitles,
    preview: chat.messages?.at(-1)?.text
  }
  if (!names.length)
    return {
      ...base,
      subtitle: labels.workflow,
      onWorkflow: true,
      nodeList: ''
    }
  if (names.length === 1)
    return { ...base, subtitle: names[0], onWorkflow: false, nodeList: '' }
  return {
    ...base,
    subtitle: `${chat.nodeTitles[0]} +${names.length - 1}`,
    onWorkflow: false,
    nodeList: names.join(', ')
  }
}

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

/** Rows whose title or node names contain every word of `query`, ignoring case. */
export function filterRows(
  rows: readonly HistoryMenuRow[],
  query: string
): HistoryMenuRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...rows]
  return rows.filter((row) => {
    const text = [row.title, row.subtitle, ...(row.nodeTitles ?? [])]
      .join(' ')
      .toLowerCase()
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
  locale: string,
  style: Intl.RelativeTimeFormatStyle = 'long'
): string {
  const seconds = Math.round((then - now) / 1000)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style })
  for (const [unit, size] of UNITS)
    if (Math.abs(seconds) >= size)
      return format.format(Math.round(seconds / size), unit)
  return format.format(0, 'second')
}

/** Whether a chat's title, node names or preview contain every word of `query`, ignoring case. An empty query matches everything. */
export function chatMatchesQuery(
  title: string,
  meta: Partial<ChatRowMeta> | undefined,
  query: string
): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = [title, ...(meta?.nodeTitles ?? []), meta?.preview]
    .join(' ')
    .toLowerCase()
  return words.every((word) => text.includes(word))
}
