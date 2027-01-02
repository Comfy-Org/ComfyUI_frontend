import type { ISlotType } from '@comfyorg/graph-model/interfaces'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'

/**
 * The input a bypassed node passes through to its output `slot`, or `-1`.
 * `type` is the type of the input the bypassed output finally feeds.
 * Autogrow group slots (`COMFY_AUTOGROW_V3`, or named in `autogrowGroups`) carry
 * no value, so they are skipped when pairing inputs with outputs.
 */
export function bypassInputIndex(
  inputs: readonly { name: string; type: ISlotType }[],
  outputType: ISlotType,
  slot: number,
  type: ISlotType,
  autogrowGroups?: object,
): number {
  const candidates = inputs
    .map((input, index) => ({ input, index }))
    .filter(
      ({ input }) =>
        input.type !== 'COMFY_AUTOGROW_V3' &&
        (!autogrowGroups || !Object.hasOwn(autogrowGroups, input.name)),
    )
  if (candidates.length === 0) return -1

  const sameSlot = candidates.at(slot)

  if (type === '*' || type === '') return (sameSlot ?? candidates[0]).index

  const accepts = (inputType: ISlotType) =>
    litegraph().isValidConnection(inputType, outputType) &&
    litegraph().isValidConnection(inputType, type)

  if (sameSlot && accepts(sameSlot.input.type)) return sameSlot.index

  const exactMatch = candidates.find(({ input }) => input.type === type)
  if (exactMatch) return exactMatch.index

  return candidates.find(({ input }) => accepts(input.type))?.index ?? -1
}
