import type {
  LGraphNode,
  LLink,
  Reroute,
  SubgraphOutput,
} from '@comfyorg/graph-model/entityRegistry'
import { LinkDirection } from '@comfyorg/graph-model/globalEnums'
import type { SlotIndex } from '@comfyorg/graph-model/interfaces'
import type { LinkConnectorEventMap } from '@comfyorg/graph-model/LinkConnectorEventMap'
import type { LinkNetwork } from '@comfyorg/graph-model/linkNetwork'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import type { CustomEventTarget } from '@/lib/litegraph/src/infrastructure/CustomEventTarget'
import type { NodeLike } from '@/lib/litegraph/src/types/NodeLike'

import type { RenderLink } from './RenderLink'

/** Connecting TO an input slot. */

export class ToInputRenderLink implements RenderLink {
  readonly toType = 'input'
  readonly fromPos: Point
  get fromSlotIndex(): SlotIndex {
    return this.node.outputs.indexOf(this.fromSlot)
  }
  fromDirection: LinkDirection = LinkDirection.RIGHT

  constructor(
    readonly network: LinkNetwork,
    readonly node: LGraphNode,
    readonly fromSlot: INodeOutputSlot,
    readonly fromReroute?: Reroute,
    public dragDirection: LinkDirection = LinkDirection.CENTER,
  ) {
    const outputIndex = node.outputs.indexOf(fromSlot)
    if (outputIndex === -1)
      throw new Error(
        `Creating render link for node [${this.node.id}] failed: Slot index not found.`,
      )

    this.fromPos = fromReroute
      ? fromReroute.pos
      : this.node.getOutputPos(outputIndex)
  }

  canConnectToInput(inputNode: NodeLike, input: INodeInputSlot): boolean {
    return this.node.canConnectTo(inputNode, input, this.fromSlot)
  }

  canConnectToOutput(): false {
    return false
  }

  connectToInput(
    node: LGraphNode,
    input: INodeInputSlot,
    events: CustomEventTarget<LinkConnectorEventMap>,
  ) {
    const { node: outputNode, fromSlot, fromReroute } = this
    if (node === outputNode) return

    const newLink = outputNode.connectSlots(
      fromSlot,
      node,
      input,
      fromReroute?.id,
    )
    events.dispatch('link-created', newLink)
  }

  connectToSubgraphOutput(
    output: SubgraphOutput,
    events: CustomEventTarget<LinkConnectorEventMap>,
  ) {
    const newLink = output.connect(
      this.fromSlot,
      this.node,
      this.fromReroute?.id,
    )
    events.dispatch('link-created', newLink)
  }

  connectToRerouteInput(
    reroute: Reroute,
    {
      node: inputNode,
      input,
      link,
    }: { node: LGraphNode; input: INodeInputSlot; link: LLink },
    events: CustomEventTarget<LinkConnectorEventMap>,
    originalReroutes: Reroute[],
  ) {
    const { node: outputNode, fromSlot, fromReroute } = this

    // Check before creating new link overwrites the value
    const floatingTerminus = fromReroute?.floating?.slotType === 'output'

    // Set the parentId of the reroute we dropped on, to the reroute we dragged from
    reroute.parentId = fromReroute?.id

    const newLink = outputNode.connectSlots(
      fromSlot,
      inputNode,
      input,
      link.parentId,
    )

    // Connecting from the final reroute of a floating reroute chain
    if (floatingTerminus) fromReroute.removeAllFloatingLinks()

    // Clean up reroutes
    for (const reroute of originalReroutes) {
      if (reroute.id === fromReroute?.id) break

      if (reroute.totalLinks === 0) {
        if (link.isFloating) {
          // Cannot float from both sides - remove
          reroute.remove()
        } else {
          // Convert to floating
          const cl = link.toFloating('output', reroute.id)
          this.network.addFloatingLink(cl)
          reroute.floating = { slotType: 'output' }
        }
      }
    }
    events.dispatch('link-created', newLink)
  }

  connectToOutput() {
    throw new Error('ToInputRenderLink cannot connect to an output.')
  }

  connectToSubgraphInput(): void {
    throw new Error('ToInputRenderLink cannot connect to a subgraph input.')
  }

  connectToRerouteOutput() {
    throw new Error('ToInputRenderLink cannot connect to an output.')
  }
}

type RegisteredToInputRenderLink = ToInputRenderLink

declare module '@comfyorg/graph-model/entityRegistry' {
  interface ToInputRenderLink extends RegisteredToInputRenderLink {}
}
