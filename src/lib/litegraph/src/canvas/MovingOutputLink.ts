import type {
  LGraphNode,
  LLink,
  Reroute,
  SubgraphInput,
} from '@comfyorg/graph-model/entityRegistry'

import { transferLinkPresentation } from '@/core/graph/transferLinkPresentation'
import {
  canMoveLinkTo,
  carryOutputName,
} from '@/core/graph/namedOutputs/namedOutputs'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

import type { CustomEventTarget } from '@/lib/litegraph/src/infrastructure/CustomEventTarget'
import type { LinkConnectorEventMap } from '@comfyorg/graph-model/LinkConnectorEventMap'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import type { SlotIndex } from '@comfyorg/graph-model/interfaces'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { LinkNetwork } from '@comfyorg/graph-model/linkNetwork'

import { LinkDirection } from '@comfyorg/graph-model/globalEnums'
import type { SubgraphIO } from '@comfyorg/graph-model/serialisation'

import { MovingLinkBase } from './MovingLinkBase'

export class MovingOutputLink extends MovingLinkBase {
  override readonly toType = 'output'

  readonly node: LGraphNode
  readonly fromSlot: INodeInputSlot
  readonly fromPos: Point
  readonly fromDirection: LinkDirection
  readonly fromSlotIndex: SlotIndex

  constructor(
    network: LinkNetwork,
    link: LLink,
    fromReroute?: Reroute,
    dragDirection: LinkDirection = LinkDirection.CENTER,
  ) {
    super(network, link, 'output', fromReroute, dragDirection)

    this.node = this.inputNode
    this.fromSlot = this.inputSlot
    this.fromPos = fromReroute?.pos ?? this.inputPos
    this.fromDirection = LinkDirection.LEFT
    this.fromSlotIndex = this.inputIndex
  }

  canConnectToInput(): false {
    return false
  }

  canConnectToOutput(
    outputNode: LGraphNode,
    output: INodeOutputSlot | SubgraphIO,
  ): boolean {
    return (
      canMoveLinkTo(outputNode, this.presentation) &&
      outputNode.canConnectTo(this.node, this.inputSlot, output)
    )
  }

  canConnectToReroute(reroute: Reroute): boolean {
    return reroute.origin_id !== this.outputNode.id
  }

  canConnectToSubgraphInput(input: SubgraphInput): boolean {
    return input.isValidTarget(this.fromSlot)
  }

  connectToInput(): never {
    throw new Error('MovingOutputLink cannot connect to an input.')
  }

  connectToOutput(
    outputNode: LGraphNode,
    output: INodeOutputSlot,
    events: CustomEventTarget<LinkConnectorEventMap>,
  ): LLink | null | undefined {
    if (output === this.outputSlot) return

    const graph = this.inputNode.graph
    if (!graph) return
    const scope = graphScopeOf(graph)

    const link = outputNode.connectSlots(
      output,
      this.inputNode,
      this.inputSlot,
      this.link.parentId,
    )
    transferLinkPresentation(scope, this.presentation, link?.id)
    if (!link) return link
    carryOutputName(
      graph,
      this.presentation,
      { node: this.outputNode, slot: this.outputIndex },
      { node: outputNode, slot: outputNode.outputs.indexOf(output) },
    )
    events.dispatch('output-moved', this)
    return link
  }

  connectToSubgraphInput(
    input: SubgraphInput,
    events?: CustomEventTarget<LinkConnectorEventMap>,
  ): void {
    const graph = this.inputNode.graph
    if (!graph) return
    const scope = graphScopeOf(graph)

    const newLink = input.connect(
      this.fromSlot,
      this.node,
      this.fromReroute?.id,
    )
    transferLinkPresentation(scope, this.presentation, newLink?.id)
    events?.dispatch('link-created', newLink)
  }

  connectToSubgraphOutput(): void {
    throw new Error('MovingOutputLink cannot connect to a subgraph output.')
  }

  connectToRerouteInput(): never {
    throw new Error('MovingOutputLink cannot connect to an input.')
  }

  connectToRerouteOutput(
    reroute: Reroute,
    outputNode: LGraphNode,
    output: INodeOutputSlot,
    events: CustomEventTarget<LinkConnectorEventMap>,
  ): void {
    const { inputNode, inputSlot, fromReroute } = this
    const graph = this.inputNode.graph
    if (!graph) return
    const scope = graphScopeOf(graph)

    const wasFloatingTerminusBeforeConnect =
      reroute.floating?.slotType === 'output'

    if (fromReroute) {
      fromReroute.parentId = reroute.id
    } else {
      this.link.parentId = reroute.id
    }
    const newLink = outputNode.connectSlots(
      output,
      inputNode,
      inputSlot,
      this.link.parentId,
    )
    transferLinkPresentation(scope, this.presentation, newLink?.id)
    if (newLink)
      carryOutputName(
        graph,
        this.presentation,
        { node: this.outputNode, slot: this.outputIndex },
        { node: outputNode, slot: outputNode.outputs.indexOf(output) },
      )
    if (wasFloatingTerminusBeforeConnect) reroute.removeAllFloatingLinks()

    events.dispatch('output-moved', this)
  }

  disconnect(): boolean {
    return this.outputNode.disconnectOutput(this.outputIndex, this.inputNode)
  }
}

type RegisteredMovingOutputLink = MovingOutputLink

declare module '@comfyorg/graph-model/entityRegistry' {
  interface MovingOutputLink extends RegisteredMovingOutputLink {}
}
