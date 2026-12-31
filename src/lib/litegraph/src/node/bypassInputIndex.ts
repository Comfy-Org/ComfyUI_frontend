import type { ISlotType } from '@comfyorg/graph-model/interfaces'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'

const isWildcard = (slotType: ISlotType) => slotType === '*' || slotType === ''

/**
 * The input a bypassed node passes through to its output `slot`, or `-1`.
 * `type` is the type of the input the bypassed output finally feeds.
 */
export function bypassInputIndex(
  inputs: readonly { type: ISlotType }[],
  outputType: ISlotType,
  slot: number,
  type: ISlotType,
): number {
  if (inputs.length === 0) return -1

  const sameSlot = inputs.at(slot)

  if (isWildcard(type)) {
    // Any type will do downstream, so go by what this output carries. A
    // wildcard output must not settle for a typed input just by its position.
    const carries = (inputType: ISlotType) =>
      isWildcard(outputType)
        ? isWildcard(inputType)
        : litegraph().isValidConnection(inputType, outputType)

    if (sameSlot && carries(sameSlot.type)) return slot

    const match = inputs.findIndex((input) => carries(input.type))
    if (match !== -1) return match

    return inputs.length > slot ? slot : 0
  }

  const accepts = (inputType: ISlotType) =>
    litegraph().isValidConnection(inputType, outputType) &&
    litegraph().isValidConnection(inputType, type)

  if (sameSlot && accepts(sameSlot.type)) return slot

  const exactMatch = inputs.findIndex((input) => input.type === type)
  if (exactMatch !== -1) return exactMatch

  return inputs.findIndex((input) => accepts(input.type))
}
