import type { ActorTone } from '@/workbench/extensions/agent/proto/des1270'
import type { PlanNode } from '@/workbench/extensions/agent/proto/des1270Orchestra'

import type { Box, CanvasView, ScreenPoint } from './canvasAgentGeometry'
import { toScreenPoint } from './canvasAgentGeometry'

/** The classes that colour one actor: its name tag, the ring around its nodes, and its cursor. */
export interface ActorToneClasses {
  tag: string
  ring: string
  ink: string
}

/** Each actor tone in palette tokens; none is a status colour, so a ring never reads as an error. */
export const ACTOR_TONE: Record<ActorTone, ActorToneClasses> = {
  azure: {
    tag: 'bg-azure-600 text-white',
    ring: 'outline-azure-600',
    ink: 'text-azure-600'
  },
  plum: {
    tag: 'bg-plum-400 text-white',
    ring: 'outline-plum-400',
    ink: 'text-plum-400'
  },
  magenta: {
    tag: 'bg-magenta-300 text-charcoal-800',
    ring: 'outline-magenta-300',
    ink: 'text-magenta-300'
  }
}

/** How long an actor takes to glide from where it was sent to its nodes. */
export const GLIDE_MS = 700

/** The screen box around several nodes' bounds `[x, y, width, height]`, padded by `pad` px. */
export function groupBox(
  bounds: readonly ArrayLike<number>[],
  view: CanvasView,
  pad = 6
): Box | undefined {
  if (!bounds.length) return undefined
  const topLeft = toScreenPoint(
    [
      Math.min(...bounds.map((b) => b[0])),
      Math.min(...bounds.map((b) => b[1]))
    ],
    view
  )
  const bottomRight = toScreenPoint(
    [
      Math.max(...bounds.map((b) => b[0] + b[2])),
      Math.max(...bounds.map((b) => b[1] + b[3]))
    ],
    view
  )
  return {
    left: topLeft.x - pad,
    top: topLeft.y - pad,
    width: bottomRight.x - topLeft.x + pad * 2,
    height: bottomRight.y - topLeft.y + pad * 2
  }
}

/**
 * Where an actor is `elapsed` ms after it set off from `from` towards `to`,
 * easing out; at `to` once the glide is over.
 */
export function glide(
  from: ScreenPoint,
  to: ScreenPoint,
  elapsed: number,
  duration = GLIDE_MS
): ScreenPoint {
  const t = Math.min(Math.max(elapsed / duration, 0), 1)
  const eased = 1 - (1 - t) ** 3
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased
  }
}

/** The graph nodes as the fake lead plans with them. */
export function toPlanNodes(
  nodes: readonly { id: string | number; title?: string; type?: string }[]
): PlanNode[] {
  return nodes.map((node) => ({
    id: String(node.id),
    title: node.title || node.type || 'Node',
    type: node.type ?? ''
  }))
}

/** A result pill to place: its left edge, the bottom it sits on, and its width, in screen px. */
export interface PillSlot {
  id: string
  x: number
  y: number
  width: number
}

/**
 * The bottom each pill sits on once pills that would overlap are stacked
 * upwards, left to right, one row of `height` + `gap` px at a time.
 */
export function stackPills(
  slots: readonly PillSlot[],
  height = 40,
  gap = 6
): Map<string, number> {
  const row = height + gap
  const placed: PillSlot[] = []
  for (const slot of [...slots].sort((a, b) => a.x - b.x)) {
    let y = slot.y
    const clash = () =>
      placed.find(
        (other) =>
          other.x < slot.x + slot.width &&
          slot.x < other.x + other.width &&
          Math.abs(other.y - y) < row
      )
    for (let hit = clash(); hit; hit = clash()) y = hit.y - row
    placed.push({ ...slot, y })
  }
  return new Map(placed.map((slot) => [slot.id, slot.y]))
}
