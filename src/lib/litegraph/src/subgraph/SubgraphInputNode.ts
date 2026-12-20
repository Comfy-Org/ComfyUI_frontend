import { idMintModeFor } from '@/lib/litegraph/src/docBoundGraphs'
import type {
  LGraphNode,
  LinkConnector,
  SubgraphInput,
  SubgraphOutput,
} from '@comfyorg/graph-model/entityRegistry'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { LLink, slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import {
  linkIdReservations,
  mintLinkId,
} from '@/lib/litegraph/src/idAllocation'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'

import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import type {
  DefaultConnectionColors,
  ISlotType,
  Positionable,
} from '@comfyorg/graph-model/interfaces'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { NodeLike } from '@/lib/litegraph/src/types/NodeLike'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { findFreeSlotOfType } from '@/lib/litegraph/src/utils/collections'
import { nextUniqueName } from '@/lib/litegraph/src/strings'

import { EmptySubgraphInput } from './EmptySubgraphInput'
import { SubgraphIONodeBase } from './SubgraphIONodeBase'

import { provideSubgraphInputGuard } from './subgraphTypeGuards'

const EMPTY_SLOT_INDEX = -1

export class SubgraphInputNode
  extends SubgraphIONodeBase<SubgraphInput>
  implements Positionable
{
  readonly id: NodeId = SUBGRAPH_INPUT_ID
  readonly slotDirection = 'output'

  readonly emptySlot: EmptySubgraphInput = new EmptySubgraphInput(this)

  get slots() {
    return this.subgraph.inputs
  }

  override get allSlots(): SubgraphInput[] {
    return [...this.slots, this.emptySlot]
  }

  protected override fitSize(width: number, height: number): Point {
    const [requestedWidth, requestedHeight] = this.size
    return [Math.max(requestedWidth, width), Math.max(requestedHeight, height)]
  }

  protected override dragNewLink(
    linkConnector: LinkConnector,
    slot: SubgraphInput,
  ): void {
    linkConnector.dragNewFromSubgraphInput(this.subgraph, this, slot)
  }

  override renameSlot(slot: SubgraphInput, name: string): void {
    this.subgraph.renameInput(slot, name)
  }

  override removeSlot(slot: SubgraphInput): void {
    this.subgraph.removeInput(slot)
  }

  canConnectTo(
    inputNode: NodeLike,
    input: INodeInputSlot,
    fromSlot: SubgraphInput,
  ): boolean {
    return inputNode.canConnectTo(this, input, fromSlot)
  }

  connectSlots(
    fromSlot: SubgraphInput,
    inputNode: LGraphNode,
    input: INodeInputSlot,
    afterRerouteId: RerouteId | undefined,
  ): LLink {
    const { subgraph } = this

    const outputIndex = this.slots.indexOf(fromSlot)
    const inputIndex = inputNode.inputs.indexOf(input)

    if (outputIndex === -1 || inputIndex === -1)
      throw new Error('Invalid slot indices.')

    const linkId = mintLinkId(
      subgraph.state,
      linkIdReservations(subgraph.rootGraph),
      idMintModeFor(subgraph),
    )

    return new LLink(
      linkId,
      input.type || fromSlot.type,
      this.id,
      outputIndex,
      inputNode.id,
      inputIndex,
      afterRerouteId,
    )
  }

  connectByType(
    slot: number,
    target_node: LGraphNode,
    target_slotType: ISlotType,
    optsIn?: { afterRerouteId?: RerouteId },
  ): LLink | undefined {
    const inputSlot = target_node.findInputByType(target_slotType)
    if (!inputSlot) return

    if (slot === EMPTY_SLOT_INDEX) {
      const existingNames = this.subgraph.inputs.map((input) => input.name)
      const uniqueName = nextUniqueName(inputSlot.slot.name, existingNames)
      const newSubgraphInput = this.subgraph.addInput(
        uniqueName,
        String(inputSlot.slot.type),
      )
      const newSlotIndex = this.slots.indexOf(newSubgraphInput)
      if (newSlotIndex === -1) {
        console.error('Could not find newly created subgraph input slot.')
        return
      }
      slot = newSlotIndex
    }

    return this.slots[slot].connect(
      inputSlot.slot,
      target_node,
      optsIn?.afterRerouteId,
    )
  }

  findOutputSlot(name: string): SubgraphInput | undefined {
    return this.slots.find((output) => output.name === name)
  }

  findOutputByType(type: ISlotType): SubgraphInput | undefined {
    return findFreeSlotOfType(
      this.slots,
      type,
      (slot) => slot.linkIds.length > 0,
    )?.slot
  }

  _disconnectNodeInput(
    node: LGraphNode,
    input: INodeInputSlot,
    link: LLink | undefined,
  ): void {
    const { subgraph } = this

    const inputIndex = node.inputs.indexOf(input)
    for (const floatingLink of slotFloatingLinks(
      subgraph,
      'input',
      node.id,
      inputIndex,
    )) {
      subgraph.removeFloatingLink(floatingLink)
    }

    subgraph.setDirtyCanvas(false, true)

    if (!link) return

    const subgraphInputIndex = link.origin_slot
    link.disconnect(subgraph, 'output')
    subgraph.incrementVersion()

    const subgraphInput = this.slots.at(subgraphInputIndex)
    if (!subgraphInput) {
      console.warn(
        'disconnectNodeInput: subgraphInput not found',
        this,
        subgraphInputIndex,
      )
      return
    }

    const index = subgraphInput.linkIds.indexOf(link.id)
    if (index !== -1) {
      subgraphInput.linkIds.splice(index, 1)
    } else {
      console.warn(
        'disconnectNodeInput: link ID not found in subgraphInput linkIds',
        link.id,
      )
    }

    if (subgraphInput.linkIds.length === 0) {
      subgraphInput._widget = undefined
    }
    subgraphInput.events.dispatch('input-disconnected', {
      input: subgraphInput,
    })

    if (inputIndex !== -1) {
      node.onConnectionsChange?.(
        NodeSlotType.INPUT,
        inputIndex,
        false,
        link,
        subgraphInput,
      )
    }
  }

  override drawProtected(
    ctx: CanvasRenderingContext2D,
    colorContext: DefaultConnectionColors,
    fromSlot?:
      | INodeInputSlot
      | INodeOutputSlot
      | SubgraphInput
      | SubgraphOutput,
    editorAlpha?: number,
  ): void {
    const { roundedRadius } = SubgraphIONodeBase
    const transform = ctx.getTransform()

    const [x, y, width, height] = this.boundingRect
    ctx.translate(x, y)

    ctx.strokeStyle = this.sideStrokeStyle
    ctx.lineWidth = this.sideLineWidth
    ctx.beginPath()
    ctx.arc(
      width - roundedRadius,
      roundedRadius,
      roundedRadius,
      Math.PI * 1.5,
      0,
    )

    ctx.moveTo(width, roundedRadius)
    ctx.lineTo(width, height - roundedRadius)

    ctx.arc(
      width - roundedRadius,
      height - roundedRadius,
      roundedRadius,
      0,
      Math.PI * 0.5,
    )
    ctx.stroke()

    ctx.setTransform(transform)

    this.drawSlots(ctx, colorContext, fromSlot, editorAlpha)
  }
}

function isSubgraphInput(slot: unknown): slot is SubgraphInput {
  return (
    slot != null &&
    typeof slot === 'object' &&
    'parent' in slot &&
    slot.parent instanceof SubgraphInputNode
  )
}

provideSubgraphInputGuard(isSubgraphInput)

type RegisteredSubgraphInputNode = SubgraphInputNode

declare module '@comfyorg/graph-model/entityRegistry' {
  interface SubgraphInputNode extends RegisteredSubgraphInputNode {}
}
