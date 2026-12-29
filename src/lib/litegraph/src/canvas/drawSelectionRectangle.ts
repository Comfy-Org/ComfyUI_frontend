import type { LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'

const FILL_OPACITY = 0.2

export function drawSelectionRectangle(
  ctx: CanvasRenderingContext2D,
  { dpr, dragging_rectangle, pointer }: LGraphCanvas,
): void {
  const { eDown, eMove } = pointer
  if (!dragging_rectangle || !eDown || !eMove) return

  const left = Math.round(Math.min(eDown.safeOffsetX, eMove.safeOffsetX) * dpr)
  const right = Math.round(Math.max(eDown.safeOffsetX, eMove.safeOffsetX) * dpr)
  const top = Math.round(Math.min(eDown.safeOffsetY, eMove.safeOffsetY) * dpr)
  const bottom = Math.round(
    Math.max(eDown.safeOffsetY, eMove.safeOffsetY) * dpr,
  )
  const width = right - left
  const height = bottom - top
  const border = Math.floor(dpr)
  const theme = getComputedStyle(ctx.canvas)

  ctx.save()
  ctx.globalAlpha = FILL_OPACITY
  ctx.fillStyle = theme.getPropertyValue('--color-blue-500')
  ctx.fillRect(left, top, width, height)
  ctx.globalAlpha = 1
  ctx.strokeStyle = theme.getPropertyValue('--color-blue-400')
  ctx.lineWidth = border
  ctx.strokeRect(
    left + border / 2,
    top + border / 2,
    width - border,
    height - border,
  )
  ctx.restore()
}
