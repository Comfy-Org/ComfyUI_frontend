import type {
  LGraphNode,
  LLink,
  Reroute,
  SubgraphOutput,
} from '@comfyorg/graph-model/entityRegistry'
import { LinkDirection } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { SlotIndex } from '@comfyorg/graph-model/interfaces'
import type { LinkConnectorEventMap } from '@comfyorg/graph-model/LinkConnectorEventMap'
import type { LinkNetwork } from '@comfyorg/graph-model/linkNetwork'
import type { SubgraphIO } from '@comfyorg/graph-model/serialisation'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import { transferLinkPresentation } from '@/core/graph/transferLinkPresentation'
import type { CustomEventTarget } from '@/lib/litegraph/src/infrastructure/CustomEventTarget'
import type { NodeLike } from '@/lib/litegraph/src/types/NodeLike'

import { MovingLinkBase } from './MovingLinkBase'

export class MovingInputLink extends MovingLinkBase {
  override readonly toType = 'input'

  readonly node: LGraphNode
  readonly fromSlot: INodeOutputSlot
  readonly fromPos: Point
  readonly fromDirection: LinkDirection
  get fromSlotIndex(): SlotIndex {
    return this.node.outputs.indexOf(this.fromSlot)
  }
  disconnectOnDrop: boolean
  readonly disconnectOrigin?: Point

  constructor(
    network: LinkNetwork,
    link: LLink,
    fromReroute?: Reroute,
    dragDirection: LinkDirection = LinkDirection.CENTER,
    startPoint?: Point,
  ) {
    super(network, link, 'input', fromReroute, dragDirection)

    this.node = this.outputNode
    this.fromSlot = this.outputSlot
    this.fromPos = fromReroute?.pos ?? this.outputPos
    this.fromDirection = LinkDirection.NONE
    this.disconnectOnDrop = true
    this.disconnectOrigin = startPoint ?? this.inputPos
  }

  canConnectToInput(
    inputNode: NodeLike,
    input: INodeInputSlot | SubgraphIO,
  ): boolean {
    return this.node.canConnectTo(inputNode, input, this.outputSlot)
  }

  canConnectToOutput(): false {
    return false
  }

  canConnectToReroute(reroute: Reroute): boolean {
    return reroute.origin_id !== this.inputNode.id
  }

  connectToInput(
    inputNode: LGraphNode,
    input: INodeInputSlot,
    events: CustomEventTarget<LinkConnectorEventMap>,
  ): LLink | null | undefined {
    if (input === this.inputSlot) return

    const graph = this.inputNode.graph
    if (!graph) return
    const scope = graphScopeOf(graph)

    this.inputNode.disconnectInput(this.inputIndex, true)
    const link = this.outputNode.connectSlots(
      this.outputSlot,
      inputNode,
      input,
      this.fromReroute?.id,
    )
    transferLinkPresentation(scope, this.presentation, link?.id)
    if (link) events.dispatch('input-moved', this)
    return link
  }

  connectToOutput(): never {
    throw new Error('MovingInputLink cannot connect to an output.')
  }

  connectToSubgraphInput(): void {
    throw new Error('MovingInputLink cannot connect to a subgraph input.')
  }

  connectToSubgraphOutput(
    output: SubgraphOutput,
    events?: CustomEventTarget<LinkConnectorEventMap>,
  ): void {
    const graph = this.inputNode.graph
    if (!graph) return
    const scope = graphScopeOf(graph)

    const newLink = output.connect(
      this.fromSlot,
      this.node,
      this.fromReroute?.id,
    )
    transferLinkPresentation(scope, this.presentation, newLink?.id)
    events?.dispatch('link-created', newLink)
  }

  connectToRerouteInput(
    reroute: Reroute,
    {
      node: inputNode,
      input,
      link: existingLink,
    }: { node: LGraphNode; input: INodeInputSlot; link: LLink },
    events: CustomEventTarget<LinkConnectorEventMap>,
    originalReroutes: Reroute[],
  ): void {
    const { outputNode, outputSlot, fromReroute } = this
    const graph = this.inputNode.graph
    if (!graph) return
    const scope = graphScopeOf(graph)

    // Clean up reroutes
    for (const reroute of originalReroutes) {
      if (reroute.id === this.link.parentId) break

      if (reroute.totalLinks === 1) reroute.remove()
    }
    // Set the parentId of the reroute we dropped on, to the reroute we dragged from
    reroute.parentId = fromReroute?.id

    const newLink = outputNode.connectSlots(
      outputSlot,
      inputNode,
      input,
      existingLink.parentId,
    )
    transferLinkPresentation(scope, this.presentation, newLink?.id)
    if (newLink) events.dispatch('input-moved', this)
  }

  connectToRerouteOutput(): never {
    throw new Error('MovingInputLink cannot connect to an output.')
  }

  disconnect(): boolean {
    return this.inputNode.disconnectInput(this.inputIndex, true)
  }
}

type RegisteredMovingInputLink = MovingInputLink

declare module '@comfyorg/graph-model/entityRegistry' {
  interface MovingInputLink extends RegisteredMovingInputLink {}
}
