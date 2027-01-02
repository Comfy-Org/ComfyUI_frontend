import {
  toOwningGraphId,
  toRootGraphId,
} from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { INodeInputSlot } from '@/lib/litegraph/src/litegraph'
import { useLinkStore } from '@/stores/linkStore'
import type { UUID } from '@/utils/uuid'

vi.mock(import('@/scripts/app'))

import { applyFirstWidgetValueToGraph } from './widgetValuePropagation'

type SourceNode = Pick<LGraphNode, 'id' | 'graph' | 'widgets'>
type TargetNode = Pick<LGraphNode, 'id' | 'inputs' | 'widgets'>

const GRAPH_ID: UUID = 'graph-test'
const GRAPH_SCOPE = {
  rootGraphId: toRootGraphId(GRAPH_ID),
  owningGraphId: toOwningGraphId(GRAPH_ID),
}
const SOURCE_NODE_ID = toNodeId(1)

function createWidget(
  name: string,
  value: IBaseWidget['value'],
  callback = vi.fn(),
): IBaseWidget {
  return fromPartial<IBaseWidget>({
    name,
    value,
    callback,
  })
}

function createTargetNode(widget: IBaseWidget, id = 7): TargetNode {
  return fromPartial<TargetNode>({
    id: toNodeId(id),
    inputs: [
      fromPartial<INodeInputSlot>({
        widget: { name: widget.name },
      }),
    ],
    widgets: [widget],
  })
}

function createSourceNode(options: {
  targetNode: TargetNode
  widgets?: IBaseWidget[]
}): SourceNode {
  useLinkStore().registerLink(GRAPH_SCOPE, {
    id: toLinkId(1),
    graphId: GRAPH_SCOPE.owningGraphId,
    originNodeId: SOURCE_NODE_ID,
    originSlot: 0,
    targetNodeId: options.targetNode.id,
    targetSlot: 0,
    type: 'INT',
  })
  return {
    id: SOURCE_NODE_ID,
    graph: {
      id: GRAPH_ID,
      rootGraph: { id: GRAPH_ID },
      getNodeById: vi.fn((id: TargetNode['id']) =>
        id === options.targetNode.id ? options.targetNode : null,
      ),
    } as unknown as NonNullable<LGraphNode['graph']>,
    widgets: options.widgets ?? [],
  }
}

describe('applyFirstWidgetValueToGraph', () => {
  it('returns early when the source widget is missing', () => {
    const targetCallback = vi.fn()
    const targetWidget = createWidget('value', 'unchanged', targetCallback)
    const targetNode = createTargetNode(targetWidget)
    const sourceNode = createSourceNode({ targetNode })

    expect(() => applyFirstWidgetValueToGraph(sourceNode)).not.toThrow()
    expect(targetWidget.value).toBe('unchanged')
    expect(targetCallback).not.toHaveBeenCalled()
  })

  it('propagates the first widget value to the linked widget', () => {
    const targetCallback = vi.fn()
    const targetWidget = createWidget('value', 'old', targetCallback)
    const targetNode = createTargetNode(targetWidget)
    const sourceNode = createSourceNode({
      targetNode,
      widgets: [createWidget('source', 'new value')],
    })

    applyFirstWidgetValueToGraph(sourceNode)

    expect(targetWidget.value).toBe('new value')
    expect(targetCallback).toHaveBeenCalledOnce()
    expect(targetCallback).toHaveBeenCalledWith(
      'new value',
      expect.anything(),
      targetNode,
      [0, 0],
      expect.anything(),
    )
  })

  it('applies a transform before propagating the widget value', () => {
    const targetWidget = createWidget('value', 'old')
    const targetNode = createTargetNode(targetWidget)
    const sourceNode = createSourceNode({
      targetNode,
      widgets: [createWidget('source', 'draft')],
    })

    applyFirstWidgetValueToGraph(sourceNode, [], (value) => `${value}-saved`)

    expect(targetWidget.value).toBe('draft-saved')
  })

  it('propagates through chained Reroute nodes to the downstream widget', () => {
    const targetWidget = createWidget('seed', 222222)
    const targetNode = createTargetNode(targetWidget, 7)
    const firstReroute = fromPartial({
      id: toNodeId(3),
      type: 'Reroute',
    }) as unknown as LGraphNode
    const secondReroute = fromPartial({
      id: toNodeId(4),
      type: 'Reroute',
    }) as unknown as LGraphNode
    const sourceNode = createSourceNode({
      targetNode: firstReroute,
      widgets: [createWidget('source', 888888)],
    })

    const nodes = [firstReroute, secondReroute, targetNode]
    const links: Record<number, { targetNodeId: NodeId; targetSlot: number }> = {
      2: { targetNodeId: secondReroute.id, targetSlot: 0 },
      3: { targetNodeId: targetNode.id, targetSlot: 0 },
    }
    useLinkStore().registerLink(GRAPH_SCOPE, {
      id: toLinkId(2),
      graphId: GRAPH_SCOPE.owningGraphId,
      originNodeId: firstReroute.id,
      originSlot: 0,
      targetNodeId: secondReroute.id,
      targetSlot: 0,
      type: 'INT',
    })
    useLinkStore().registerLink(GRAPH_SCOPE, {
      id: toLinkId(3),
      graphId: GRAPH_SCOPE.owningGraphId,
      originNodeId: secondReroute.id,
      originSlot: 0,
      targetNodeId: targetNode.id,
      targetSlot: 0,
      type: 'INT',
    })
    sourceNode.graph!.getNodeById = vi.fn((id: NodeId) =>
      nodes.find((node) => node.id === id) ?? null,
    ) as unknown as NonNullable<LGraphNode['graph']>['getNodeById']
    sourceNode.graph!.getLink = vi.fn((id: number) =>
      links[id]
        ? fromPartial({
            id: toLinkId(id),
            target_id: links[id].targetNodeId,
            target_slot: links[id].targetSlot,
          })
        : null,
    ) as unknown as NonNullable<LGraphNode['graph']>['getLink']

    applyFirstWidgetValueToGraph(sourceNode)

    expect(targetWidget.value).toBe(888888)
  })

  it('propagates to multiple widget inputs on the same target node', () => {
    const firstCallback = vi.fn()
    const secondCallback = vi.fn()
    const firstWidget = createWidget('first', 'old1', firstCallback)
    const secondWidget = createWidget('second', 'old2', secondCallback)
    const targetNode = fromPartial<TargetNode>({
      id: toNodeId(7),
      inputs: [
        fromPartial<INodeInputSlot>({ widget: { name: 'first' } }),
        fromPartial<INodeInputSlot>({ widget: { name: 'second' } }),
      ],
      widgets: [firstWidget, secondWidget],
    })
    const sourceNode = createSourceNode({
      targetNode,
      widgets: [createWidget('source', 'new value')],
    })
    useLinkStore().registerLink(GRAPH_SCOPE, {
      id: toLinkId(2),
      graphId: GRAPH_SCOPE.owningGraphId,
      originNodeId: SOURCE_NODE_ID,
      originSlot: 0,
      targetNodeId: targetNode.id,
      targetSlot: 1,
      type: 'INT',
    })

    applyFirstWidgetValueToGraph(sourceNode)

    expect(firstWidget.value).toBe('new value')
    expect(secondWidget.value).toBe('new value')
    expect(firstCallback).toHaveBeenCalledOnce()
    expect(secondCallback).toHaveBeenCalledOnce()
  })
})
