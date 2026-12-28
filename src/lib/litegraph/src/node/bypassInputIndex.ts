import type { ISlotType } from '@comfyorg/graph-model/interfaces'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'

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

  if (type === '*' || type === '') return inputs.length > slot ? slot : 0

  const accepts = (inputType: ISlotType) =>
    litegraph().isValidConnection(inputType, outputType) &&
    litegraph().isValidConnection(inputType, type)

  const sameSlot = inputs.at(slot)
  if (sameSlot && accepts(sameSlot.type)) return slot

  const exactMatch = inputs.findIndex((input) => input.type === type)
  if (exactMatch !== -1) return exactMatch

  return inputs.findIndex((input) => accepts(input.type))
}
