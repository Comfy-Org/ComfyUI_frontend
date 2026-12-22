import type { LineageCapture } from '@comfyorg/ingest-types'

/** The workflow version that ran, never the latest saved one. */
export type WorkflowBadge =
  | { kind: 'version'; version: number }
  | { kind: 'edited'; version: number }
  | { kind: 'unchecked'; version: number }
  | { kind: 'unsaved' }
  | { kind: 'unavailable' }

export interface RanWorkflow {
  name?: string
  badge: WorkflowBadge
}

const PINNED_BADGES = new Map<
  string | null,
  'version' | 'edited' | 'unchecked'
>([
  ['verified', 'version'],
  ['mismatch', 'edited'],
  ['none', 'unchecked'],
])

function badgeFor({
  pin,
  cloud_workflow_id: workflowId,
  version,
}: NonNullable<LineageCapture>): WorkflowBadge {
  if (pin === 'none' && !workflowId) return { kind: 'unsaved' }
  const kind = PINNED_BADGES.get(pin)
  if (!kind || typeof version !== 'number') return { kind: 'unavailable' }
  return { kind, version }
}

/** Names the saved workflow and the version of it that ran. */
export function ranWorkflow(capture: NonNullable<LineageCapture>): RanWorkflow {
  return {
    name: capture.workflow_name || undefined,
    badge: badgeFor(capture),
  }
}
