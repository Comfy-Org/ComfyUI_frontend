import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { SlotLayout } from '@comfyorg/graph-model/layout'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import type { LinkConnector } from '@/lib/litegraph/src/canvas/LinkConnector'
import type { RenderLink } from '@/lib/litegraph/src/canvas/RenderLink'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { RerouteId } from '@/lib/litegraph/src/Reroute'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isSubgraph } from '@/utils/typeGuardUtil'

const adapterByGraph = new WeakMap<LGraph, LinkConnectorAdapter>()

export class LinkConnectorAdapter {
  constructor(
    readonly network: LGraph,
    readonly linkConnector: LinkConnector,
  ) {}

  get renderLinks(): ReadonlyArray<RenderLink> {
    return this.linkConnector.renderLinks
  }

  beginFromOutput(
    nodeId: NodeId,
    outputIndex: number,
    opts?: { moveExisting?: boolean; fromRerouteId?: RerouteId },
  ): void {
    const node = this.network.getNodeById(nodeId)
    const output = node?.outputs[outputIndex]
    if (!node || !output) return

    const fromReroute = this.network.getReroute(opts?.fromRerouteId)

    if (opts?.moveExisting) {
      this.linkConnector.moveOutputLink(this.network, node, output)
    } else {
      this.linkConnector.dragNewFromOutput(
        this.network,
        node,
        output,
        fromReroute,
      )
    }
  }

  beginFromInput(
    nodeId: NodeId,
    inputIndex: number,
    opts?: {
      fromRerouteId?: RerouteId
      layout?: SlotLayout
      moveExisting?: boolean
    },
  ): void {
    const node = this.network.getNodeById(nodeId)
    const input = node?.inputs[inputIndex]
    if (!node || !input) return

    const fromReroute = this.network.getReroute(opts?.fromRerouteId)

    if (opts?.moveExisting) {
      const startPoint: Point | undefined = opts.layout
        ? [opts.layout.position.x, opts.layout.position.y]
        : undefined
      this.linkConnector.moveInputLink(this.network, node, input, {
        startPoint,
      })
    } else {
      this.linkConnector.dragNewFromInput(
        this.network,
        node,
        input,
        fromReroute,
      )
    }
  }

  isNodeValidDrop(nodeId: NodeId): boolean {
    const node = this.network.getNodeById(nodeId)
    if (!node) return false
    return this.linkConnector.isNodeValidDrop(node)
  }

  isInputValidDrop(nodeId: NodeId, inputIndex: number): boolean {
    const node = this.network.getNodeById(nodeId)
    const input = node?.inputs[inputIndex]
    if (!node || !input) return false
    return this.linkConnector.isInputValidDrop(node, input)
  }

  isOutputValidDrop(nodeId: NodeId, outputIndex: number): boolean {
    const node = this.network.getNodeById(nodeId)
    const output = node?.outputs[outputIndex]
    if (!node || !output) return false
    return this.linkConnector.renderLinks.some((link) =>
      link.canConnectToOutput(node, output),
    )
  }

  isRerouteValidDrop(rerouteId: RerouteId): boolean {
    const reroute = this.network.getReroute(rerouteId)
    if (!reroute) return false
    return this.linkConnector.isRerouteValidDrop(reroute)
  }

  disconnectMovingLinks(): void {
    this.linkConnector.disconnectLinks()
  }

  dropOnCanvas(event: CanvasPointerEvent): void {
    if (isSubgraph(this.network)) {
      const { canvasX, canvasY } = event
      const ioNode = this.network.getIoNodeOnPos(canvasX, canvasY)
      if (ioNode) {
        this.linkConnector.dropOnIoNode(ioNode, event)
        return
      }
    }
    this.linkConnector.dropOnNothing(event)
  }

  reset(): void {
    this.linkConnector.reset()
  }
}

export function createLinkConnectorAdapter(): LinkConnectorAdapter | null {
  const canvas = useCanvasStore().canvas
  const graph = canvas?.graph
  if (!graph) return null
  const connector = canvas.linkConnector

  const adapter = adapterByGraph.get(graph)
  if (adapter && adapter.linkConnector === connector) {
    return adapter
  }

  const newAdapter = new LinkConnectorAdapter(graph, connector)
  adapterByGraph.set(graph, newAdapter)
  return newAdapter
}
