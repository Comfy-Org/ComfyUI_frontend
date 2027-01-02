import type { ISlotType } from '@comfyorg/graph-model/interfaces'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'

const isWildcard = (slotType: ISlotType) =>
  slotType === '*' || slotType === '' || slotType === 0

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

function unionMembers(slotType: ISlotType): readonly string[] | undefined {
  if (Array.isArray(slotType)) return slotType
  if (typeof slotType === 'string' && slotType.includes(','))
    return slotType.split(',')
  return undefined
}

/**
 * Slot type forwarded through a bypassed node's matched input,
 * or `undefined` to keep the input's own type.
 */
export function bypassPassthroughType(
  inputType: ISlotType,
  downstreamType: ISlotType,
): ISlotType | undefined {
  if (isWildcard(inputType))
    return isWildcard(downstreamType) ? undefined : downstreamType

  const members = unionMembers(inputType)
  if (!members) return inputType
  if (isWildcard(downstreamType)) return undefined
  if (members.some(isWildcard)) return downstreamType

  const accepted = members.filter((member) =>
    litegraph().isValidConnection(member, downstreamType),
  )
  return accepted.length > 0 ? accepted.join(',') : undefined
}
