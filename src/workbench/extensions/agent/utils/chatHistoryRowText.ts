import type { ChatSearchField, ChatSearchRange } from './chatHistorySearch'
import { isSurrogateSplit, middleTruncateWithRanges } from './middleTruncate'

/** Title characters that fit on one line at the 420 px dock. */
export const DOCK_TITLE_CHARS = 44
/** Preview characters that fit on one line at the 420 px dock. */
export const DOCK_PREVIEW_CHARS = 44
/** Workflow name characters shown in the meta-line tail. */
export const WORKFLOW_TAIL_CHARS = 18
/** Tail characters left while the current-chat marker shares the line. */
export const WORKFLOW_TAIL_MIN_CHARS = 8
/** Source characters shown in a match line. */
export const MATCH_LINE_CHARS = 40
const MATCH_LINE_LEAD_CHARS = 12

const ELLIPSIS = '…'

export interface HighlightPart {
  text: string
  highlighted: boolean
}

type FieldRanges = Partial<Record<ChatSearchField, ChatSearchRange[]>>

function normalize(
  ranges: readonly ChatSearchRange[],
  length: number,
): ChatSearchRange[] {
  const out: ChatSearchRange[] = []
  const sorted = ranges
    .map((r) => ({
      start: Math.max(0, r.start),
      end: Math.min(length, r.end),
    }))
    .filter((r) => r.start < r.end)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  for (const range of sorted) {
    const last = out.at(-1)
    if (last && range.start < last.end) last.end = Math.max(last.end, range.end)
    else out.push(range)
  }
  return out
}

/** Splits text into plain and highlighted segments; overlaps are merged. */
export function splitByRanges(
  text: string,
  ranges: readonly ChatSearchRange[],
): HighlightPart[] {
  if (!text) return []
  const parts: HighlightPart[] = []
  let cursor = 0
  for (const { start, end } of normalize(ranges, text.length)) {
    if (start > cursor) {
      parts.push({ text: text.slice(cursor, start), highlighted: false })
    }
    parts.push({ text: text.slice(start, end), highlighted: true })
    cursor = end
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), highlighted: false })
  }
  return parts
}

/** A short window around the first range, with `…` where text was cut. */
export function matchWindow(
  text: string,
  ranges: readonly ChatSearchRange[],
  maxChars = MATCH_LINE_CHARS,
): HighlightPart[] {
  const normalized = normalize(ranges, text.length)
  const first = normalized.at(0)
  const rawFrom = first
    ? Math.max(0, Math.min(first.start - MATCH_LINE_LEAD_CHARS, text.length))
    : 0
  const rawTo = Math.min(text.length, rawFrom + maxChars)
  const from = isSurrogateSplit(text, rawFrom) ? rawFrom + 1 : rawFrom
  const to = Math.max(from, isSurrogateSplit(text, rawTo) ? rawTo - 1 : rawTo)
  const prefix = from > 0 ? ELLIPSIS : ''
  const suffix = to < text.length ? ELLIPSIS : ''
  const inside = normalized
    .filter((r) => r.start < to && r.end > from)
    .map((r) => ({
      start: Math.max(r.start, from) - from + prefix.length,
      end: Math.min(r.end, to) - from + prefix.length,
    }))
  return splitByRanges(prefix + text.slice(from, to) + suffix, inside)
}

function workflowTailChars(current: boolean): number {
  return current ? WORKFLOW_TAIL_MIN_CHARS : WORKFLOW_TAIL_CHARS
}

function fitsBudget(ranges: readonly ChatSearchRange[], budget: number) {
  return ranges.length === 0 || ranges.some((r) => r.end <= budget)
}

export interface ChatRowInput {
  title: string
  preview?: string
  workflowName?: string
  ranges: FieldRanges
  current: boolean
}

interface ChatRowMatchLine {
  field: ChatSearchField
  parts: HighlightPart[]
}

export interface ChatRowPlan {
  titleParts: HighlightPart[]
  previewParts?: HighlightPart[]
  workflowParts?: HighlightPart[]
  matchLine?: ChatRowMatchLine
  fallbackMatchLines: Partial<Record<ChatSearchField, ChatRowMatchLine>>
}

const MATCH_LINE_PRIORITY: readonly ChatSearchField[] = [
  'title',
  'workflowName',
  'preview',
]

function buildMatchLine(
  sources: Record<
    ChatSearchField,
    readonly [string, readonly ChatSearchRange[]]
  >,
  hidden: Record<ChatSearchField, boolean>,
): ChatRowMatchLine | undefined {
  const field = MATCH_LINE_PRIORITY.find((candidate) => hidden[candidate])
  if (!field) return undefined
  const [text, ranges] = sources[field]
  return { field, parts: matchWindow(text, ranges) }
}

function buildFallbackMatchLines(
  sources: Record<
    ChatSearchField,
    readonly [string, readonly ChatSearchRange[]]
  >,
  matchLine: ChatRowMatchLine | undefined,
): Partial<Record<ChatSearchField, ChatRowMatchLine>> {
  const fallbacks: Partial<Record<ChatSearchField, ChatRowMatchLine>> = {}
  for (const field of MATCH_LINE_PRIORITY) {
    const [text, ranges] = sources[field]
    if (!text || ranges.length === 0 || matchLine?.field === field) continue
    fallbacks[field] = { field, parts: matchWindow(text, ranges) }
  }
  return fallbacks
}

/** Picks the highest-priority match line across planner budgets and DOM clipping. */
export function resolveActiveMatchLine(
  plan: ChatRowPlan,
  clipped: Partial<Record<ChatSearchField, boolean>>,
): ChatRowMatchLine | undefined {
  for (const field of MATCH_LINE_PRIORITY) {
    if (plan.matchLine?.field === field) return plan.matchLine
    if (clipped[field] && plan.fallbackMatchLines[field])
      return plan.fallbackMatchLines[field]
  }
  return plan.matchLine
}

/** Plans a result row; one match line shows the first hidden match. */
export function planChatRow(input: ChatRowInput): ChatRowPlan {
  const { preview, workflowName, ranges, current } = input
  const displayTitle = input.title.trim()
  const lead = input.title.length - input.title.trimStart().length
  const titleRanges = (ranges.title ?? []).map((r) => ({
    start: r.start - lead,
    end: r.end - lead,
  }))
  const previewRanges = ranges.preview ?? []
  const workflowRanges = ranges.workflowName ?? []

  const tailChars = workflowName ? workflowTailChars(current) : 0
  const tail =
    workflowName && tailChars > 0
      ? middleTruncateWithRanges(workflowName, tailChars, workflowRanges)
      : undefined

  const sources: Record<
    ChatSearchField,
    readonly [string, readonly ChatSearchRange[]]
  > = {
    title: [displayTitle, titleRanges],
    workflowName: [workflowName ?? '', workflowRanges],
    preview: [preview ?? '', previewRanges],
  }
  const hidden: Record<ChatSearchField, boolean> = {
    title: !fitsBudget(
      normalize(titleRanges, displayTitle.length),
      DOCK_TITLE_CHARS,
    ),
    workflowName: workflowRanges.length > 0 && (current || !tail?.visible),
    preview: !fitsBudget(previewRanges, DOCK_PREVIEW_CHARS),
  }
  const matchLine = buildMatchLine(sources, hidden)

  return {
    titleParts: splitByRanges(displayTitle, titleRanges),
    previewParts:
      preview && !matchLine ? splitByRanges(preview, previewRanges) : undefined,
    workflowParts: tail ? splitByRanges(tail.text, tail.ranges) : undefined,
    matchLine,
    fallbackMatchLines: buildFallbackMatchLines(sources, matchLine),
  }
}
