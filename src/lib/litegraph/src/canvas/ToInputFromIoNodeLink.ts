import type {
  LGraphNode,
  LLink,
  Reroute,
  SubgraphInput,
  SubgraphInputNode,
} from '@comfyorg/graph-model/entityRegistry'
import { LinkDirection } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { SlotIndex } from '@comfyorg/graph-model/interfaces'
import type { LinkConnectorEventMap } from '@comfyorg/graph-model/LinkConnectorEventMap'
import type { LinkNetwork } from '@comfyorg/graph-model/linkNetwork'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import { transferLinkPresentation } from '@/core/graph/transferLinkPresentation'
import type { CustomEventTarget } from '@/lib/litegraph/src/infrastructure/CustomEventTarget'
import type { NodeLike } from '@/lib/litegraph/src/types/NodeLike'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import type { RenderLink } from './RenderLink'

/** Connecting TO an input slot. */

export class ToInputFromIoNodeLink implements RenderLink {
  readonly toType = 'input'
  get fromSlotIndex(): SlotIndex {
    return this.node.slots.indexOf(this.fromSlot)
  }
  readonly fromPos: Point
  fromDirection: LinkDirection = LinkDirection.RIGHT
  readonly existingLink?: LLink
  disconnectOnDrop: boolean
  readonly disconnectOrigin?: Point
  readonly isIoNodeLink = true
  private readonly presentation: Readonly<LinkPresentation> | undefined

  constructor(
    readonly network: LinkNetwork,
    readonly node: SubgraphInputNode,
    readonly fromSlot: SubgraphInput,
    readonly fromReroute?: Reroute,
    public dragDirection: LinkDirection = LinkDirection.CENTER,
    existingLink?: LLink,
  ) {
    const outputIndex = node.slots.indexOf(fromSlot)
    if (outputIndex === -1 && fromSlot !== node.emptySlot) {
      throw new Error(
        `Creating render link for node [${this.node.id}] failed: Slot index not found.`,
      )
    }

    this.fromPos = fromReroute ? fromReroute.pos : fromSlot.pos
    this.existingLink = existingLink
    this.disconnectOnDrop = true
    this.presentation = existingLink
      ? useLinkPresentationStore().getPresentation(
          graphScopeOf(node.subgraph),
          existingLink.id,
        )
      : undefined

    if (!existingLink) return
    const toNode = network.getNodeById(existingLink.target_id)
    this.disconnectOrigin = toNode?.getInputPos(existingLink.target_slot)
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
    const { fromSlot, fromReroute, existingLink } = this
    if (
      existingLink &&
      node.id === existingLink.target_id &&
      node.inputs[existingLink.target_slot] === input
    )
      return

    const scope = graphScopeOf(this.node.subgraph)
    const newLink = fromSlot.connect(input, node, fromReroute?.id)

    if (existingLink) {
      // Moving an existing link
      transferLinkPresentation(scope, this.presentation, newLink?.id)
      const { input, inputNode } = existingLink.resolve(this.network)
      if (inputNode && input)
        this.node._disconnectNodeInput(inputNode, input, existingLink)
      events.dispatch('input-moved', this)
      fromSlot.events.dispatch('input-disconnected', { input: fromSlot })
    } else {
      // Creating a new link
      events.dispatch('link-created', newLink)
    }
  }

  connectToSubgraphOutput(): void {
    throw new Error('Not implemented')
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
    const { fromSlot, fromReroute } = this

    const scope = graphScopeOf(this.node.subgraph)

    // Check before creating new link overwrites the value
    const floatingTerminus = fromReroute?.floating?.slotType === 'output'

    // Set the parentId of the reroute we dropped on, to the reroute we dragged from
    reroute.parentId = fromReroute?.id

    const newLink = fromSlot.connect(input, inputNode, link.parentId)
    transferLinkPresentation(scope, this.presentation, newLink?.id)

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

    if (this.existingLink) {
      // Moving an existing link
      events.dispatch('input-moved', this)
    } else {
      // Creating a new link
      events.dispatch('link-created', newLink)
    }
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
  disconnect(): boolean {
    if (!this.existingLink) return false
    const { input, inputNode, subgraphInput } = this.existingLink.resolve(
      this.network,
    )
    if (!inputNode || !input) return false
    this.node._disconnectNodeInput(inputNode, input, this.existingLink)

    if (subgraphInput)
      subgraphInput.events.dispatch('input-disconnected', {
        input: subgraphInput,
      })

    return true
  }
}

type RegisteredToInputFromIoNodeLink = ToInputFromIoNodeLink

declare module '@comfyorg/graph-model/entityRegistry' {
  interface ToInputFromIoNodeLink extends RegisteredToInputFromIoNodeLink {}
}
