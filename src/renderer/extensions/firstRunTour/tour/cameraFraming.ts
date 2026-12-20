import type {
  Size2D as Viewport,
  ReadOnlyRect,
} from '@comfyorg/shared-frontend-utils/geometry'
import { delay } from 'es-toolkit'

import {
  CARD_GLIDE_MS,
  CARD_WIDTH,
  CURSOR_GAP,
  topSafeInset,
} from '@/platform/onboarding/coachmarkLayout'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

const FOCUS_DURATION_MS = 450
export const MAX_FOCUS_SCALE = 0.65
const CARD_COLUMN = CARD_WIDTH + CURSOR_GAP * 2

export function focusFill(bounds: ReadOnlyRect, viewport: Viewport): number {
  const [, , width, height] = bounds
  const sideRoom = viewport.width - CARD_COLUMN * 2
  const usableWidth = sideRoom > 0 ? sideRoom : viewport.width
  const endRoom = viewport.height - topSafeInset() * 2
  const usableHeight = endRoom > 0 ? endRoom : viewport.height
  const scale = Math.min(
    usableWidth / Math.max(width, 1),
    usableHeight / Math.max(height, 1),
    MAX_FOCUS_SCALE,
  )
  return Math.max(
    (scale * Math.max(width, 300)) / viewport.width,
    (scale * Math.max(height, 300)) / viewport.height,
  )
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function fitInstantly(bounds: ReadOnlyRect) {
  const canvas = useCanvasStore().canvas
  const viewport = canvas?.canvas.getBoundingClientRect()
  if (!canvas || !viewport?.width || !viewport.height) return
  canvas.ds.fitToBounds(bounds, { zoom: focusFill(bounds, viewport) })
  canvas.setDirty(true, true)
}

const SETTLED_PX = 8
const SETTLED_SCALE = 0.01

function framedScale(bounds: ReadOnlyRect, viewport: Viewport): number {
  const zoom = focusFill(bounds, viewport)
  return Math.min(
    (zoom * viewport.width) / Math.max(bounds[2], 300),
    (zoom * viewport.height) / Math.max(bounds[3], 300),
  )
}

function alreadyFramed(
  bounds: ReadOnlyRect,
  ds: { offset: ArrayLike<number>; scale: number },
  viewport: Viewport,
): boolean {
  const centerX = (bounds[0] + bounds[2] / 2 + ds.offset[0]) * ds.scale
  const centerY = (bounds[1] + bounds[3] / 2 + ds.offset[1]) * ds.scale
  return (
    Math.abs(ds.scale - framedScale(bounds, viewport)) <= SETTLED_SCALE &&
    Math.abs(centerX - viewport.width / 2) < SETTLED_PX &&
    Math.abs(centerY - viewport.height / 2) < SETTLED_PX
  )
}

export async function frameNode(
  nodeId: NodeId,
  signal: AbortSignal,
  { glide = true }: { glide?: boolean } = {},
): Promise<void> {
  const canvas = useCanvasStore().canvas
  const node = canvas?.graph?.getNodeById(nodeId)
  const viewport = canvas?.canvas.getBoundingClientRect()
  if (!canvas || !node || !viewport?.width || !viewport.height) return

  const bounds = node.boundingRect

  window.addEventListener('resize', () => fitInstantly(bounds), { signal })

  if (prefersReducedMotion()) return fitInstantly(bounds)
  if (alreadyFramed(bounds, canvas.ds, viewport)) return

  if (glide) await delay(CARD_GLIDE_MS, { signal })
  canvas.animateToBounds(bounds, {
    zoom: focusFill(bounds, viewport),
    duration: FOCUS_DURATION_MS,
  })
  await delay(FOCUS_DURATION_MS, { signal })
}
