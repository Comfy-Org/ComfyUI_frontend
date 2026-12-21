import { LGraphEventMode, RenderShape } from '@comfyorg/graph-model/globalEnums'

export interface ShapeClassVariants {
  readonly box: string
  readonly card: string
  readonly default: string
}

/**
 * Picks the class variant matching a node's render shape, treating every
 * shape other than BOX and CARD as the default rounding.
 */
export function shapeVariantClass(
  shape: RenderShape | undefined,
  variants: ShapeClassVariants,
): string {
  switch (shape) {
    case RenderShape.BOX:
      return variants.box
    case RenderShape.CARD:
      return variants.card
    default:
      return variants.default
  }
}

/** Opacity of a Vue node: the global node opacity, reduced for ghost, bypassed and muted nodes. */
export function vueNodeOpacity(
  { mode, ghost }: { mode?: LGraphEventMode; ghost?: boolean },
  globalOpacity: number,
): number {
  if (ghost) return globalOpacity * 0.6
  if (mode === LGraphEventMode.BYPASS || mode === LGraphEventMode.NEVER)
    return globalOpacity * 0.5
  return globalOpacity
}
