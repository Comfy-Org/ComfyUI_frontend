import { mint } from '@comfyorg/comfy-multi-player'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { getActivePinia } from 'pinia'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest'
import { computed, defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import * as Y from 'yjs'

import { render, screen, within } from '@testing-library/vue'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { ISerialisedGraph } from '@comfyorg/graph-model/serialisation'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useNodeDataStore } from '@/stores/nodeDataStore'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { AgentCrdtProjection } from '@/workbench/extensions/agent/crdt/agentCrdtProjection'
import { FollowerDoc } from '@/workbench/extensions/agent/crdt/followerDoc'

import NodeContent from './components/NodeContent.vue'

class MediaNode extends LGraphNode {
  static override title = 'Media Node'
}

class OtherMediaNode extends LGraphNode {
  static override title = 'Other Media Node'
}

const WORKFLOW_ID = 'wf-media'
const CATALOG: WidgetCatalog = {
  types: {
    MediaNode: { widget_order: [] },
    OtherMediaNode: { widget_order: [] },
  },
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function toWorkflowJson({ nodes, ...rest }: ISerialisedGraph): WorkflowJSON {
  return {
    ...rest,
    nodes: nodes.map(({ flags, ...node }) => ({
      ...node,
      flags: { ...flags },
    })),
  }
}

function buildLiveGraph() {
  const graph = new LGraph()
  const node = LiteGraph.createNode('MediaNode')
  if (!(node instanceof MediaNode)) throw new Error('MediaNode not registered')
  graph.add(node)
  return { graph, node }
}

function stableVideoUrlFor(nodeId: string | number): string {
  return `/api/view?filename=clip-${nodeId}.mp4&type=output`
}

function videoItemFor(nodeId: string | number): AugmentedResultItem {
  return {
    filename: `clip-${nodeId}.mp4`,
    subfolder: '',
    type: 'output',
    mediaType: 'video',
    nodeId,
    previewUrl: stableVideoUrlFor(nodeId),
  }
}

function renderCanvasHost(graph: LGraph) {
  const scope = graphScopeOf(graph)
  const nodeDataStore = useNodeDataStore()
  const host = defineComponent({
    setup() {
      const allNodes = computed(() =>
        nodeDataStore.getGraphNodesFor(scope.rootGraphId, scope.owningGraphId),
      )
      return () =>
        h(
          'div',
          allNodes.value.map((nodeData) =>
            h(
              'div',
              { key: nodeData.id, 'data-testid': `node-${nodeData.id}` },
              [
                h(NodeContent, {
                  nodeId: nodeData.id,
                  media: { type: 'video', items: [videoItemFor(nodeData.id)] },
                }),
              ],
            ),
          ),
        )
    },
  })
  const { unmount } = render(host, {
    global: { plugins: [getActivePinia()!, i18n] },
  })
  onTestFinished(unmount)
  const videoFor = (nodeId: string | number): HTMLVideoElement | null => {
    const node = screen.queryByTestId(`node-${nodeId}`)
    if (!node) return null
    const region = within(node).queryByRole('region')
    // oxlint-disable-next-line testing-library/no-node-access
    return region?.querySelector('video') ?? null
  }
  return {
    videoFor,
    recordIds: () =>
      nodeDataStore
        .getGraphNodesFor(scope.rootGraphId, scope.owningGraphId)
        .map(({ id }) => String(id)),
  }
}

function bindProjection(graph: LGraph, saved: ISerialisedGraph) {
  const host = mint(toWorkflowJson(saved), CATALOG)
  const follower = new FollowerDoc()
  const projection = new AgentCrdtProjection(() => graph)
  projection.bind(WORKFLOW_ID, follower)
  let seq = 0
  const deliverTo = (target: FollowerDoc, doc: Y.Doc) => {
    const update = Y.encodeStateAsUpdate(doc)
    target.applyRemoteUpdate(update)
    return projection.applyFrame({
      workflowId: WORKFLOW_ID,
      seq: ++seq,
      update,
      actor: 'agent:comfy:host',
      opIds: [],
    })
  }
  expect(deliverTo(follower, host)).toMatchObject({ applied: true })
  onTestFinished(() => {
    projection.destroy()
    follower.destroy()
    host.destroy()
  })

  const replaceLineage = async (replacement: ISerialisedGraph) => {
    projection.replaceOnNextFrame(WORKFLOW_ID)
    await nextTick()
    const successor = new FollowerDoc()
    const lineage = mint(toWorkflowJson(replacement), CATALOG)
    onTestFinished(() => {
      successor.destroy()
      lineage.destroy()
    })
    projection.bind(WORKFLOW_ID, successor)
    return deliverTo(successor, lineage)
  }
  return { replaceLineage }
}

beforeEach(() => {
  LiteGraph.registerNodeType('MediaNode', MediaNode)
  LiteGraph.registerNodeType('OtherMediaNode', OtherMediaNode)
})

describe('a node video element survives an agent lineage reset', () => {
  it('keeps the node, its record and its video element across the replacement', async () => {
    const { graph, node } = buildLiveGraph()
    const saved = structuredClone(graph.serialize())
    const { replaceLineage } = bindProjection(graph, saved)
    const canvas = renderCanvasHost(graph)

    const playing = canvas.videoFor(node.id)
    assert.exists(playing, 'the node renders a video element')

    expect(await replaceLineage(saved)).toMatchObject({ applied: true })
    await nextTick()

    expect(graph.getNodeById(node.id)).toBe(node)
    expect(canvas.recordIds()).toEqual([String(node.id)])
    expect(canvas.videoFor(node.id)).toBe(playing)
    expect(playing.getAttribute('src')).toBe(stableVideoUrlFor(node.id))
  })

  it('keeps the video element even when the replacement recreates the node', async () => {
    const { graph, node } = buildLiveGraph()
    const saved = structuredClone(graph.serialize())
    const { replaceLineage } = bindProjection(graph, saved)
    const canvas = renderCanvasHost(graph)

    const playing = canvas.videoFor(node.id)
    assert.exists(playing, 'the node renders a video element')

    expect(
      await replaceLineage({
        ...saved,
        nodes: saved.nodes.map((serialized) => ({
          ...serialized,
          type: 'OtherMediaNode',
        })),
      }),
    ).toMatchObject({ applied: true })
    await nextTick()

    expect(graph.getNodeById(node.id)).not.toBe(node)
    expect(canvas.videoFor(node.id)).toBe(playing)
    expect(playing.getAttribute('src')).toBe(stableVideoUrlFor(node.id))
  })

  it('loses the video element when the id leaves the store for a render', async () => {
    const { graph, node } = buildLiveGraph()
    const saved = structuredClone(graph.serialize())
    bindProjection(graph, saved)
    const canvas = renderCanvasHost(graph)

    const playing = canvas.videoFor(node.id)
    assert.exists(playing, 'the node renders a video element')

    graph.remove(node)
    await nextTick()
    expect(canvas.videoFor(node.id)).toBeNull()

    const readded = LiteGraph.createNode('MediaNode')!
    readded.id = node.id
    graph.add(readded)
    await nextTick()

    expect(canvas.videoFor(node.id)).not.toBeNull()
    expect(canvas.videoFor(node.id)).not.toBe(playing)
  })
})
