import { RenderShape } from '@comfyorg/graph-model/globalEnums'

export interface ShapeClassVariants {
  readonly box: string
  readonly card: string
  readonly default: string
}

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
