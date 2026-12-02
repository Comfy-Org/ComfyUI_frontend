import { shallowReactive } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { BadgeStatusLevel } from '@/types/badgeData'

/** The characters a status badge shows; longer text is cut, with an ellipsis, and shown whole in its tooltip. */
export const NODE_STATUS_TEXT_LIMIT = 24

/** The characters a status badge's tooltip shows at most. */
export const NODE_STATUS_TOOLTIP_LIMIT = 200

/** A status as the host draws it: the badge's text and, when that is cut, the tooltip's. */
export interface NodeStatus {
  readonly owner: string
  readonly level: BadgeStatusLevel
  readonly text: string
  readonly tooltip: string | undefined
}

interface OwnedProgress {
  readonly owner: string
  readonly fraction: number
}

const statuses = shallowReactive(
  new WeakMap<LGraphNode, readonly NodeStatus[]>()
)
const progresses = shallowReactive(
  new WeakMap<LGraphNode, readonly OwnedProgress[]>()
)

function cut(text: string, limit: number): string {
  const characters = Array.from(text)
  return characters.length > limit
    ? `${characters.slice(0, limit - 1).join('')}…`
    : text
}

/** Gives `owner` one status on the node, in place of its last; `null` clears it. Statuses show in the order their owners first set one. */
export function setNodeStatus(
  node: LGraphNode,
  owner: string,
  status: { readonly level: BadgeStatusLevel; readonly text: string } | null
): void {
  const current = statuses.get(node) ?? []
  const shown: NodeStatus | undefined = status
    ? {
        owner,
        level: status.level,
        text: cut(status.text, NODE_STATUS_TEXT_LIMIT),
        tooltip:
          Array.from(status.text).length > NODE_STATUS_TEXT_LIMIT
            ? cut(status.text, NODE_STATUS_TOOLTIP_LIMIT)
            : undefined
      }
    : undefined
  const index = current.findIndex((entry) => entry.owner === owner)
  const next =
    index === -1
      ? shown
        ? [...current, shown]
        : current
      : current.flatMap((entry, at) =>
          at !== index ? [entry] : shown ? [shown] : []
        )
  if (next === current) return
  statuses.set(node, Object.freeze(next))
  node.setDirtyCanvas(true, false)
}

export function nodeStatuses(node: LGraphNode): readonly NodeStatus[] {
  return statuses.get(node) ?? []
}

/** Gives `owner` a progress on the node's progress bar, 0 to 1, in place of its last; `null` clears it. The latest owner's shows. */
export function setNodeProgress(
  node: LGraphNode,
  owner: string,
  fraction: number | null
): void {
  const others = (progresses.get(node) ?? []).filter(
    (entry) => entry.owner !== owner
  )
  progresses.set(
    node,
    Object.freeze(fraction === null ? others : [...others, { owner, fraction }])
  )
  node.setDirtyCanvas(true, false)
}

/** The progress a pack shows on the node's bar, or `undefined`; a running node's own progress shows over it. */
export function nodeStatusProgress(node: LGraphNode): number | undefined {
  return progresses.get(node)?.at(-1)?.fraction
}
