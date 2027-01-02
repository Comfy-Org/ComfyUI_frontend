import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import type { SizeTuple } from '@comfyorg/shared-frontend-utils/geometry'

/** Clips `ctx` to a node's rendering shape, in node space, as litegraph does for `clip_area`. */
export function clipToNodeShape(
  ctx: CanvasRenderingContext2D,
  shape: RenderShape,
  [width, height]: Readonly<SizeTuple>,
  radius: number,
): void {
  ctx.beginPath()
  if (shape == RenderShape.BOX) {
    ctx.rect(0, 0, width, height)
  } else if (shape == RenderShape.ROUND || shape == RenderShape.CARD) {
    ctx.roundRect(
      0,
      0,
      width,
      height,
      shape == RenderShape.CARD ? [radius, radius, 0, 0] : [radius],
    )
  } else if (shape == RenderShape.CIRCLE) {
    ctx.arc(width * 0.5, height * 0.5, width * 0.5, 0, Math.PI * 2)
  }
  ctx.clip()
}
