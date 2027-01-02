import type {
  ActivityPart,
  PartState,
  ThinkingPart,
  ToolPart,
} from './agentMessageParts'

interface ToolRow {
  kind: 'tool'
  name: string
  skill?: string
  download?: string
  downloadBytes?: number
  downloadTotalBytes?: number
  command?: string
  state: PartState
  ok?: boolean
  runApprovalBlocked?: boolean
  partialEdits?: ToolPart['partialEdits']
  count: number
  canvasConfirmed?: boolean
  /** When the call this row is still running was first seen; absent once done. */
  runningSinceMs?: number
}

interface ThinkingRow {
  kind: 'thinking'
  text: string
  state: PartState
  truncated?: boolean
}

export type ActivityRow = ToolRow | ThinkingRow

function matchingToolStep(
  previous: ActivityRow | undefined,
  part: ToolPart,
): ToolRow | undefined {
  if (
    previous?.kind !== 'tool' ||
    previous.partialEdits ||
    part.partialEdits ||
    previous.name !== part.name ||
    (part.name === 'load_skill' && previous.skill !== part.skill) ||
    previous.download !== part.download ||
    previous.command !== part.command ||
    previous.runApprovalBlocked !== part.runApprovalBlocked
  )
    return undefined
  return previous
}

function foldCanvasConfirmed(
  previous: boolean | undefined,
  next: boolean | undefined,
): boolean | undefined {
  if (previous === false || next === false) return false
  return previous ?? next
}

function runningSince(part: ToolPart): number | undefined {
  return part.state === 'streaming' ? part.startedAtMs : undefined
}

function thinkingRow(part: ThinkingPart): ThinkingRow {
  const row: ThinkingRow = {
    kind: 'thinking',
    text: part.text,
    state: part.state,
  }
  if (part.truncated) row.truncated = true
  return row
}

export function foldActivity(parts: readonly ActivityPart[]): ActivityRow[] {
  const rows: ActivityRow[] = []
  for (const part of parts) {
    if (part.type === 'thinking') {
      rows.push(thinkingRow(part))
      continue
    }
    const previous = matchingToolStep(rows.at(-1), part)
    if (previous) {
      previous.count += 1
      if (part.state === 'streaming') previous.state = 'streaming'
      previous.runningSinceMs ??= runningSince(part)
      previous.downloadBytes = part.downloadBytes
      previous.downloadTotalBytes = part.downloadTotalBytes
      if (part.ok !== undefined) previous.ok = part.ok
      else if (part.state === 'done') previous.ok = undefined
      previous.canvasConfirmed = foldCanvasConfirmed(
        previous.canvasConfirmed,
        part.canvasConfirmed,
      )
    } else {
      rows.push({
        kind: 'tool',
        name: part.name,
        skill: part.skill,
        download: part.download,
        downloadBytes: part.downloadBytes,
        downloadTotalBytes: part.downloadTotalBytes,
        command: part.command,
        state: part.state,
        ok: part.ok,
        partialEdits: part.partialEdits,
        runApprovalBlocked: part.runApprovalBlocked,
        canvasConfirmed: part.canvasConfirmed,
        runningSinceMs: runningSince(part),
        count: 1,
      })
    }
  }
  return rows
}
