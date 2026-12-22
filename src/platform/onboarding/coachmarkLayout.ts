import type {
  Size2D as Viewport,
  Bounds as SpotlightRect,
} from '@comfyorg/shared-frontend-utils/geometry'
import type { Placement } from '@floating-ui/vue'
export type { Size2D as Viewport } from '@comfyorg/shared-frontend-utils/geometry'

export interface BoxStyle {
  left: string
  top: string
  width: string
  height: string
}

const SPOTLIGHT_EDGE_INSET = 2

export const CARD_WIDTH = 300
export const VIEWPORT_MARGIN = 12
export const CARD_GAP = 16
/** Wide enough for the cursor glyph to sit centered between card and target. */
export const CURSOR_GAP = 40
/** The card's travel to a new target; whatever moves that target waits it out. */
export const CARD_GLIDE_MS = 300
// Kept tight so the spotlight glow doesn't spill onto an adjacent clickable control.
export const SPOTLIGHT_PAD = 4
export type { Bounds as SpotlightRect } from '@comfyorg/shared-frontend-utils/geometry'

export function unionRect(a: DOMRectReadOnly, b: DOMRectReadOnly): DOMRect {
  const left = Math.min(a.left, b.left)
  const top = Math.min(a.top, b.top)
  return new DOMRect(
    left,
    top,
    Math.max(a.right, b.right) - left,
    Math.max(a.bottom, b.bottom) - top,
  )
}

export function clampSpotlightRect(
  r: DOMRect,
  pad: number,
  viewport: Viewport,
): SpotlightRect {
  const left = Math.max(SPOTLIGHT_EDGE_INSET, r.left - pad)
  const top = Math.max(SPOTLIGHT_EDGE_INSET, r.top - pad)
  const right = Math.min(viewport.width - SPOTLIGHT_EDGE_INSET, r.right + pad)
  const bottom = Math.min(
    viewport.height - SPOTLIGHT_EDGE_INSET,
    r.bottom + pad,
  )
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

export function clampSpotlight(
  r: DOMRect,
  pad: number,
  viewport: Viewport,
): BoxStyle {
  const { x, y, width, height } = clampSpotlightRect(r, pad, viewport)
  return {
    left: `${x}px`,
    top: `${y}px`,
    width: `${width}px`,
    height: `${height}px`,
  }
}

/** Under `fill-rule="evenodd"`, the hole subpath is what lets input through. */
export function hitRegionPath(
  viewport: Viewport,
  hole: SpotlightRect | null,
): string {
  const outer = `M0 0H${viewport.width}V${viewport.height}H0Z`
  if (!hole) return outer
  const { x, y, width, height } = hole
  return `${outer}M${x} ${y}h${width}v${height}h${-width}Z`
}

export function noTargetCardLeft(viewportWidth: number): number {
  return Math.max(VIEWPORT_MARGIN, (viewportWidth - CARD_WIDTH) / 2)
}

/** Floats the cursor in the gap on the card edge facing the target. */
const CURSOR_EDGE_CLASS = {
  top: '-top-7 left-1/2 -translate-x-1/2 rotate-45',
  bottom: '-bottom-7 left-1/2 -translate-x-1/2 -rotate-[135deg]',
  left: '-left-7 top-1/2 -translate-y-1/2 -rotate-45',
  right: '-right-7 top-1/2 -translate-y-1/2 rotate-[135deg]',
} as const

const TARGET_FACING_EDGE = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
} as const

type Side = keyof typeof TARGET_FACING_EDGE

export function cursorEdgeClass(placement: Placement): string {
  const side = placement.split('-')[0] as Side
  return CURSOR_EDGE_CLASS[TARGET_FACING_EDGE[side]]
}

const TOP_BAR_HEIGHT_VAR = '--comfy-topbar-height'

/** The top bar's height, read from the theme token, plus the standard gap. */
export function topSafeInset(): number {
  const root = document.documentElement
  const raw = getComputedStyle(root).getPropertyValue(TOP_BAR_HEIGHT_VAR).trim()
  const px = raw.endsWith('rem')
    ? parseFloat(raw) * parseFloat(getComputedStyle(root).fontSize)
    : parseFloat(raw)
  return (Number.isFinite(px) ? px : 0) + CARD_GAP
}
