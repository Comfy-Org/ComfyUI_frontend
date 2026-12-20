import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import { isInRectangle } from '@/lib/litegraph/src/measure'
import { isHiddenAutogrowGroupInput } from '@/lib/litegraph/src/node/autogrowGroupInput'

const INPUT_ICON_WIDTH = 20
const APPROXIMATE_CHAR_WIDTH = 7

function approximateInputHitWidth(nameLength: number): number {
  return INPUT_ICON_WIDTH + (nameLength || 3) * APPROXIMATE_CHAR_WIDTH
}

export function getNodeInputOnPos(
  node: LGraphNode,
  x: number,
  y: number,
): { index: number; input: INodeInputSlot; pos: Point } | undefined {
  const { inputs } = node

  for (const [index, input] of inputs.entries()) {
    if (isHiddenAutogrowGroupInput(node, input)) continue
    const pos = node.getInputPos(index)

    const nameLength =
      input.label?.length ?? input.localized_name?.length ?? input.name.length
    const width = approximateInputHitWidth(nameLength)

    if (isInRectangle(x, y, pos[0] - 10, pos[1] - 10, width, 20)) {
      return { index, input, pos }
    }
  }
}

export function getNodeOutputOnPos(
  node: LGraphNode,
  x: number,
  y: number,
): { index: number; output: INodeOutputSlot; pos: Point } | undefined {
  const { outputs } = node

  for (const [index, output] of outputs.entries()) {
    const pos = node.getOutputPos(index)

    if (isInRectangle(x, y, pos[0] - 10, pos[1] - 10, 40, 20)) {
      return { index, output, pos }
    }
  }
}

export function isOverNodeInput(
  node: LGraphNode,
  canvasx: number,
  canvasy: number,
  slot_pos?: Point,
): number {
  const result = getNodeInputOnPos(node, canvasx, canvasy)
  if (!result) return -1

  if (slot_pos) {
    slot_pos[0] = result.pos[0]
    slot_pos[1] = result.pos[1]
  }
  return result.index
}

export function isOverNodeOutput(
  node: LGraphNode,
  canvasx: number,
  canvasy: number,
  slot_pos?: Point,
): number {
  const result = getNodeOutputOnPos(node, canvasx, canvasy)
  if (!result) return -1

  if (slot_pos) {
    slot_pos[0] = result.pos[0]
    slot_pos[1] = result.pos[1]
  }
  return result.index
}
