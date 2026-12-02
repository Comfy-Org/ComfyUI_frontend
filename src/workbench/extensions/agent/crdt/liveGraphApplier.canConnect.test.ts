import type { WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LinkConnector } from '@/lib/litegraph/src/canvas/LinkConnector'
import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'
import {
  hostNodeDef,
  registerHostType
} from '@/platform/nodeApi/v4/defs/__fixtures__/hostNodeTypes'

import { followedDoc } from './__fixtures__/followedDoc'
import { LiveGraphApplier } from './liveGraphApplier'

const SOURCE = 'Pack/RemoteSource'
const SINK = 'Pack/RemoteSink'
const CATALOG: WidgetCatalog = {
  types: { [SOURCE]: { widget_order: [] }, [SINK]: { widget_order: [] } }
}

describe('canConnect and links a remote peer applies', () => {
  it('applies a remote link a local canConnect would refuse, and a local drag to the same input is still refused', () => {
    const graph = new LGraph()
    const api = createComfyApi({ getGraph: () => graph })
    const packId = registerTestPack(api)
    registerHostType(api.host.nodeTypeHooks, hostNodeDef(SOURCE))
    registerHostType(api.host.nodeTypeHooks, hostNodeDef(SINK))
    const refuse = vi.fn(() => false)
    onTestFinished(
      api.comfy.defs.extend(packId, SINK, (builder) =>
        builder.canConnect(refuse)
      )
    )
    const { doc, collector } = followedDoc(
      {
        nodes: [
          {
            id: 1,
            type: SOURCE,
            pos: [0, 0],
            size: [200, 100],
            outputs: [{ name: 'image', type: 'IMAGE', links: [] }]
          },
          {
            id: 2,
            type: SINK,
            pos: [400, 0],
            size: [200, 100],
            inputs: [{ name: 'image', type: 'IMAGE', link: null }]
          }
        ],
        links: [[7, 1, 0, 2, 0, 'IMAGE']]
      },
      CATALOG
    )

    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      { actor: 'agent:test', opIds: ['op-1'] }
    )

    expect(graph.links.get(toLinkId(7))).toMatchObject({
      origin_id: toNodeId(1),
      target_id: toNodeId(2)
    })
    expect(refuse).not.toHaveBeenCalled()

    const sink = graph.getNodeById(toNodeId(2))
    assert(sink)
    const local = new LGraphNode('Local')
    local.addOutput('image', 'IMAGE')
    graph.add(local)
    const connector = new LinkConnector(() => {})
    connector.dragNewFromOutput(graph, local, local.outputs[0])
    const valid = connector.isInputValidDrop(sink, sink.inputs[0])
    connector.connectToNode(sink, fromPartial<CanvasPointerEvent>({}))
    connector.reset()

    expect(valid).toBe(false)
    expect(refuse).toHaveBeenCalled()
    expect(graph.links.get(toLinkId(7))).toMatchObject({
      origin_id: toNodeId(1)
    })
    expect(graph.links.size).toBe(1)
  })
})
