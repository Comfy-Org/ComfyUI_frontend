import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { LiveGraphApplier } from '@/workbench/extensions/agent/crdt/liveGraphApplier'
import { followedDoc } from '@/workbench/extensions/agent/crdt/__fixtures__/followedDoc'
import { attachDocOpMinter } from '@/workbench/extensions/agent/crdt/docOpMinter'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import { assert, expect, it, onTestFinished, vi } from 'vitest'
import { ref } from 'vue'
import { liveNode, setupRealGraph } from '@/platform/extApi/__tests__/realGraph'
import { useApp } from '@/scripts/appInstance'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

it('does not offer a remote commit to onLocalCommit, or mint a reply', async () => {
  const real = await setupRealGraph()
  const graph = useApp().rootGraph
  const attempts: string[] = []
  const sources: string[] = []
  onTestFinished(
    real.document.onCommit((event) => {
      sources.push(event.source)
      if (event.pass !== 1) return
      const result = event.doc.dispatch([
        { op: 'setWidgetValues', nodeId: real.sourceId, values: { steps: 44 } }
      ])
      attempts.push(result.ok ? 'accepted' : result.reason)
    })
  )
  const enqueue = vi.fn()
  const minter = attachDocOpMinter({
    isEnabled: () => true,
    isDocBound: () => true,
    isBoundWorkflow: () => true,
    getGraph: () => graph,
    boundRootGraphId: () => toRootGraphId(graph.id),
    docInputNames: () => [],
    docWidgetValue: () => undefined,
    docPromotedWidgets: () => null,
    mayWritePromotedHost: () => true,
    docHasSubgraphDefinition: () => true,
    onWidgetWriteRefused: () => {},
    enqueue
  })
  onTestFinished(() => minter.detach())
  const element = document.createElement('canvas')
  element.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  const canvas = new LGraphCanvas(element, graph, {
    skip_render: true,
    skip_events: true
  })
  onTestFinished(() => canvas.graph?.detachCanvas(canvas))
  element.addEventListener('litegraph:canvas', (event) => {
    if (!(event instanceof CustomEvent)) return
    if (event.detail.subType === 'before-change') real.tracker.beforeChange()
    if (event.detail.subType === 'after-change') real.tracker.afterChange()
  })
  const applier = new LiveGraphApplier({
    getGraph: () => graph,
    getCanvas: () => canvas
  })
  const reactions: unknown[] = []
  onTestFinished(
    real.runtime.packContext('local').documents.onLocalCommit((event) => {
      if (event.pass !== 1) return
      reactions.push(
        event.doc.dispatch([
          {
            op: 'setWidgetValues',
            nodeId: real.sourceId,
            values: { steps: 37 }
          }
        ])
      )
    })
  )
  const { doc, collector } = followedDoc(
    {
      nodes: [
        {
          id: 42,
          type: 'ModelNode',
          pos: [80, 120],
          size: [200, 100],
          widgets_values: [12]
        }
      ],
      links: []
    },
    { types: { ModelNode: { widget_order: ['steps'] } } }
  )
  const result = applier.applyChanges(doc, collector.take(), {
    actor: 'agent:test',
    opIds: ['op-1']
  })
  expect(result.failureCount).toBe(0)
  expect(result.createdNodeIds.map(String)).toEqual(['42'])
  expect(sources).toEqual([])
  await Promise.resolve()
  expect({ attempts, sources, reactions, queued: enqueue.mock.calls }).toEqual({
    attempts: ['unsupported_in_shared_doc'],
    sources: ['remote'],
    reactions: [],
    queued: []
  })
  const widget = liveNode(real.sourceId).widgets?.[0]
  assert(widget)
  widget.value = 45
  await Promise.resolve()
  expect(enqueue.mock.calls.flat(2)).toEqual([
    expect.objectContaining({ op: 'set_widget', widget: 'steps', value: 45 })
  ])
})
