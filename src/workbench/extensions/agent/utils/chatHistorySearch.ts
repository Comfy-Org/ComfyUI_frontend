export type ChatSearchField = 'title' | 'preview' | 'workflowName'

/** The fields chat search reads. */
export interface ChatSearchable {
  id: string
  title: string
  preview?: string
  workflowName?: string
}

/** Half-open `[start, end)` UTF-16 range into the original field text. */
export interface ChatSearchRange {
  start: number
  end: number
}

export interface ChatSearchResult<T extends ChatSearchable> {
  session: T
  matchedFields: ChatSearchField[]
  ranges: Partial<Record<ChatSearchField, ChatSearchRange[]>>
}

const FIELDS: readonly ChatSearchField[] = ['title', 'preview', 'workflowName']

const MAX_QUERY_LENGTH = 2_048
const MAX_QUERY_WORDS = 32
const MAX_QUERY_WORD_LENGTH = 512

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function codePointStep(text: string, index: number): number {
  const codePoint = text.codePointAt(index)
  return codePoint !== undefined && codePoint > 0xffff ? 2 : 1
}

function findOccurrences(text: string, matcher: RegExp): ChatSearchRange[] {
  const found: ChatSearchRange[] = []
  matcher.lastIndex = 0
  for (let m = matcher.exec(text); m; m = matcher.exec(text)) {
    found.push({ start: m.index, end: m.index + m[0].length })
    matcher.lastIndex = m.index + codePointStep(text, m.index)
  }
  return found
}

function mergeRanges(ranges: ChatSearchRange[]): ChatSearchRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: ChatSearchRange[] = []
  for (const range of sorted) {
    const last = merged.at(-1)
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end)
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

type FieldRanges = ChatSearchResult<ChatSearchable>['ranges']

function collectRanges(
  session: ChatSearchable,
  matchers: readonly RegExp[],
): FieldRanges | undefined {
  const collected: FieldRanges = {}
  for (const matcher of matchers) {
    let wordMatched = false
    for (const field of FIELDS) {
      const found = findOccurrences(session[field] ?? '', matcher)
      if (found.length === 0) continue
      wordMatched = true
      collected[field] = [...(collected[field] ?? []), ...found]
    }
    if (!wordMatched) return undefined
  }
  return collected
}

function matchSession<T extends ChatSearchable>(
  session: T,
  matchers: readonly RegExp[],
): ChatSearchResult<T> | undefined {
  const collected = collectRanges(session, matchers)
  if (!collected) return undefined
  const matchedFields = FIELDS.filter((field) => collected[field])
  const ranges: FieldRanges = {}
  for (const field of matchedFields) {
    ranges[field] = mergeRanges(collected[field] ?? [])
  }
  return { session, matchedFields, ranges }
}

function buildMatchers(trimmed: string): RegExp[] | undefined {
  const matchers: RegExp[] = []
  const exactMatchers: RegExp[] = []
  const seen = new Set<string>()
  for (const word of trimmed.split(/\s+/)) {
    if (word.length > MAX_QUERY_WORD_LENGTH) return undefined
    if (seen.has(word)) continue
    seen.add(word)
    if (exactMatchers.some((exact) => exact.test(word))) continue
    if (matchers.length >= MAX_QUERY_WORDS) return undefined
    const escaped = escapeRegExp(word)
    exactMatchers.push(new RegExp(`^${escaped}$`, 'iu'))
    matchers.push(new RegExp(escaped, 'giu'))
  }
  return matchers
}

/**
 * Case-insensitive substring search: every whitespace-separated word must
 * match the title, preview or workflow name. Returns `null` for a blank query.
 */
export function searchChatHistory<T extends ChatSearchable>(
  sessions: readonly T[],
  query: string,
): ChatSearchResult<T>[] | null {
  const trimmed = query.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > MAX_QUERY_LENGTH) return []

  const matchers = buildMatchers(trimmed)
  if (!matchers) return []
  return sessions.flatMap((session) => matchSession(session, matchers) ?? [])
}
