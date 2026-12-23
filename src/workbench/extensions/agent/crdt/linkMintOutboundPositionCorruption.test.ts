import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished } from 'vitest'

import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { applyOps, mint, project } from '@comfyorg/comfy-multi-player'

import { emitGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { readDocPromotedWidgets } from './agentSubgraphDefinitions'
import { readDocSlotNames, readDocWidgetValue } from './liveGraphApplier'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { attachDocOpMinter } from './docOpMinter'
import type { GraphOperation } from './graphOperations'
import { mintWireOps } from './opEnvelope'

const ROOT_GRAPH_ID = toRootGraphId('root-uuid')

const liveNode2WithRefVideo1Regrown = new LGraphNode(
  'MultiAutogrowReferenceNode',
)
liveNode2WithRefVideo1Regrown.id = toNodeId(2)
for (const [name, type] of [
  ['ref_images.ref_image_1', 'IMAGE'],
  ['ref_images.ref_image_2', 'IMAGE'],
  ['ref_images.ref_image_3', 'IMAGE'],
  ['ref_videos.ref_video_2', 'VIDEO'],
  ['ref_videos.ref_video_3', 'VIDEO'],
  ['prompt', 'STRING'],
  ['ref_videos.ref_video_1', 'VIDEO'],
  ['ref_image_size', 'INT'],
]) {
  liveNode2WithRefVideo1Regrown.addInput(name, type)
}
const rootGraph: LGraph = fromPartial<LGraph>({
  id: ROOT_GRAPH_ID,
  isRootGraph: true,
  getNodeById: (id: unknown) =>
    String(id) === '2' ? liveNode2WithRefVideo1Regrown : null,
})
Object.assign(rootGraph, { rootGraph })

const CATALOG: WidgetCatalog = {
  types: {
    VideoSource: { widget_order: [] },
    MultiAutogrowReferenceNode: { widget_order: [] },
  },
}

function buildDocOrderInputsWithRefVideo1RegrownLastInGroup(): {
  name: string
  type: string
  link: null
}[] {
  return [
    { name: 'ref_images.ref_image_1', type: 'IMAGE', link: null },
    { name: 'ref_images.ref_image_2', type: 'IMAGE', link: null },
    { name: 'ref_images.ref_image_3', type: 'IMAGE', link: null },
    { name: 'ref_videos.ref_video_2', type: 'VIDEO', link: null },
    { name: 'ref_videos.ref_video_3', type: 'VIDEO', link: null },
    { name: 'ref_videos.ref_video_1', type: 'VIDEO', link: null },
    { name: 'prompt', type: 'STRING', link: null },
    { name: 'ref_image_size', type: 'INT', link: null },
  ]
}

const REF_VIDEO_1_DOC_INDEX = 5
const PROMPT_DOC_INDEX = 6

const REF_VIDEO_1_LIVE_INDEX = liveNode2WithRefVideo1Regrown.inputs.findIndex(
  ({ name }) => name === 'ref_videos.ref_video_1',
)

function buildSeedWorkflow(): WorkflowJSON {
  return {
    nodes: [
      {
        id: 1,
        type: 'VideoSource',
        pos: [0, 0],
        widgets_values: [],
        inputs: [],
        outputs: [{ name: 'video', type: 'VIDEO', links: [] }],
      },
      {
        id: 2,
        type: 'MultiAutogrowReferenceNode',
        pos: [400, 0],
        widgets_values: [],
        inputs: buildDocOrderInputsWithRefVideo1RegrownLastInGroup(),
        outputs: [],
      },
    ],
    links: [],
  }
}

interface ProjectedInput {
  name: string
  type: string
  link: unknown
}

interface ProjectedNode {
  inputs: ProjectedInput[]
  outputs: { name: string; type: string; links: unknown[] }[]
}

function projectedNode(doc: ReturnType<typeof mint>, nodeId: number) {
  const workflow = project(doc, CATALOG)
  const node = workflow.nodes.find((n) => String(n.id) === String(nodeId))
  if (!node) throw new Error(`node ${nodeId} missing from projection`)
  if (!Array.isArray(node.inputs)) {
    throw new Error(`node ${nodeId} projected with no inputs array`)
  }
  if (!Array.isArray(node.outputs)) {
    throw new Error(`node ${nodeId} projected with no outputs array`)
  }
  return node as unknown as ProjectedNode
}

function requireInput(
  node: ProjectedNode,
  index: number,
  nodeId: number,
): ProjectedInput {
  const input = node.inputs.at(index)
  if (!input) throw new Error(`node ${nodeId} has no input at index ${index}`)
  return input
}

describe('agent CRDT outbound leg (#18275): link mint by live position vs. doc order', () => {
  it('lands the link on the named VIDEO input it was drawn to, not on whatever input the doc happens to hold at that live index', async () => {
    expect(
      REF_VIDEO_1_LIVE_INDEX,
      'the live slot index collides with the doc position of prompt; that collision is the bug',
    ).toBe(PROMPT_DOC_INDEX)

    const doc = mint(buildSeedWorkflow(), CATALOG)

    const minted: GraphOperation[] = []
    const port = attachDocOpMinter({
      isEnabled: () => true,
      isDocBound: () => true,
      isBoundWorkflow: () => true,
      enqueue: (operations) => minted.push(...operations),
      getGraph: () => rootGraph,
      boundRootGraphId: () => ROOT_GRAPH_ID,
      docInputNames: (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs'),
      docWidgetValue: (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName),

      docPromotedWidgets: (nodeId) =>
        readDocPromotedWidgets(doc, String(nodeId)),
      mayWritePromotedHost: () => true,
      docHasSubgraphDefinition: () => true,
      onWidgetWriteRefused: () => {},
    })
    onTestFinished(() => port.detach())

    emitGraphIntent({
      type: 'connect',
      graph: rootGraph,
      link: fromPartial<LLink>({
        id: 204,
        origin_id: toNodeId(1),
        origin_slot: 0,
        target_id: toNodeId(2),
        target_slot: REF_VIDEO_1_LIVE_INDEX,
        type: 'VIDEO',
      }),
    })
    await new Promise<void>((resolve) => queueMicrotask(resolve))

    expect(
      minted,
      'the connect intent for the live slot mints the document position of the same named input',
    ).toEqual([
      {
        op: 'connect',
        link_id: 204,
        from_node: toNodeId(1),
        from_slot: 0,
        to_node: toNodeId(2),
        to_slot: REF_VIDEO_1_DOC_INDEX,
        link_type: 'VIDEO',
      },
    ])

    const [wireOp] = mintWireOps(minted, {
      actor: 'human:u1:tab',
      baseVersion: 1,
    })
    const result = applyOps(doc, [wireOp], CATALOG)
    port.detach()

    expect(result.outcomes).toEqual([
      { op_id: wireOp.op_id, outcome: 'applied' },
    ])

    const node1 = projectedNode(doc, 1)
    const node2 = projectedNode(doc, 2)

    const targetInput = requireInput(node2, REF_VIDEO_1_DOC_INDEX, 2)
    expect(targetInput.name).toBe('ref_videos.ref_video_1')
    expect(targetInput.type).toBe('VIDEO')
    expect(
      targetInput.link,
      'the link lands on the named VIDEO input the canvas drew it to',
    ).toBe(204)

    const promptInput = requireInput(node2, PROMPT_DOC_INDEX, 2)
    expect(promptInput.name).toBe('prompt')
    expect(promptInput.type).toBe('STRING')
    expect(
      promptInput.link,
      'the STRING input the live index collides with stays unlinked',
    ).toBeNull()

    expect(
      node1.outputs[0]?.links,
      'the source end agrees the link exists, so the connect was not half-applied',
    ).toContain(204)
    const { links } = project(doc, CATALOG)
    expect(
      links.some((link) => Array.isArray(link) && link[0] === 204),
      'the top-level links agree the link exists, so the connect was not half-applied',
    ).toBe(true)
  })
})
