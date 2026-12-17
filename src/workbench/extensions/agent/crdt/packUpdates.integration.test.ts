import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { LiveGraphApplier } from '@/workbench/extensions/agent/crdt/liveGraphApplier'
import { followedDoc } from '@/workbench/extensions/agent/crdt/__fixtures__/followedDoc'
import { attachDocOpMinter } from '@/workbench/extensions/agent/crdt/docOpMinter'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import { assert, expect, it, onTestFinished, vi } from 'vitest'
import { ref, nextTick, watch } from 'vue'
import * as Y from 'yjs'
import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { AgentCrdtProjection, graphForProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'
import { liveNode, setupRealGraph } from '@/platform/extApi/__tests__/realGraph'
import {
  nodeEdits,
  widgetEdits,
  provideDocumentReaders
} from '@/platform/nodeApi/shared/edits'
import { widgetReads } from '@/platform/nodeApi/shared/reads'
import { useApp } from '@/scripts/appInstance'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

it.for(['direct', 'nested', 'collected', 'preview'])(
  'keeps a %s agent frame out of local listeners and refuses replies',
  async (mode) => {
    const real = await setupRealGraph()
    const graph = useApp().rootGraph
    const attempts: string[] = []
    const layout: unknown[] = []
    provideDocumentReaders((uid) => real.runtime.getDocumentReader(uid))
    const writer = real.runtime
      .packContext('other')
      .present.getEphemeralWriter(real.document.info.uid)
    assert(writer)
    const requested = vi.fn()
    const sources: string[] = []
    onTestFinished(
      real.document.onCommit((event) => {
        sources.push(event.source)
        if (event.pass !== 1 || !event.addedNodeIds.length) return
        writer.requestEdit(event.doc.info.uid, 'reply', requested)
        const result = event.doc.dispatch([
          {
            op: 'setWidgetValues',
            nodeId: real.sourceId,
            values: { steps: 44 }
          }
        ])
        attempts.push(result.ok ? 'accepted' : result.reason)
        const steps = widgetReads.find(real.sourceId, 'steps')
        assert(steps)
        layout.push(nodeEdits.setPosition(real.sourceId, { x: 24, y: 150 }))
        layout.push(
          nodeEdits.setSize(real.sourceId, { width: 275, height: 180 })
        )
        layout.push(widgetEdits.setLabel(steps, 'Local steps'))
        layout.push(
          event.doc.dispatch([
            {
              op: 'moveNodes',
              moves: [{ nodeId: real.sourceId, position: { x: 87, y: 41 } }]
            },
            { op: 'setNodeFields', nodeId: real.sourceId, title: 'Reply' }
          ])
        )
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
        if (event.pass !== 1 || !event.addedNodeIds.length) return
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
    const deferred = mode === 'collected' || mode === 'preview'
    if (deferred) {
      const follower = new FollowerDoc()
      function available() {
        return graphForProjection(graph, real.tracker)
      }
      const projection = new AgentCrdtProjection(available, {
        getCanvas: () => canvas
      })
      projection.bind('tab', follower)
      onTestFinished(() => {
        projection.destroy()
        follower.destroy()
      })
      const ready = vi.fn()
      onTestFinished(
        watch(available, (next) => {
          if (next) ready(projection.applyCollected('tab'))
        })
      )
      const endPreview =
        mode === 'preview' ? real.tracker.beginPreview(vi.fn()) : undefined
      if (!endPreview) real.tracker.beforeChange()
      liveNode(real.sourceId).pos = [400, 250]
      await nextTick()
      const update = Y.encodeStateAsUpdate(doc)
      follower.applyRemoteUpdate(update)
      const result = projection.applyFrame({
        workflowId: 'tab',
        seq: 1,
        actor: 'agent:test',
        opIds: ['op-1'],
        update
      })
      expect(result.applied).toBe(false)
      expect(ready).not.toHaveBeenCalled()
      expect(real.tracker.undoQueue).toHaveLength(0)
      if (endPreview) endPreview()
      else real.tracker.afterChange()
      expect(enqueue).not.toHaveBeenCalled()
      expect(attempts).toEqual([])
      expect(sources).toEqual(['local'])
      expect(real.tracker.undoQueue).toHaveLength(1)
      await nextTick()
      expect(ready).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          applied: true,
          failureCount: 0,
          createdNodeIds: ['42']
        })
      )
    } else {
      if (mode === 'nested') real.tracker.beforeChange()
      const result = applier.applyChanges(doc, collector.take(), {
        actor: 'agent:test',
        opIds: ['op-1']
      })
      if (mode === 'nested') real.tracker.afterChange()
      expect(result.failureCount).toBe(0)
      expect(result.createdNodeIds.map(String)).toEqual(['42'])
      expect(sources).toEqual([])
    }
    expect(real.tracker.undoQueue).toHaveLength(deferred ? 2 : 1)
    await Promise.resolve()
    expect({
      attempts,
      sources,
      reactions,
      queued: enqueue.mock.calls
    }).toEqual({
      attempts: ['unsupported_in_shared_doc'],
      sources: deferred ? ['local', 'remote'] : ['remote'],
      reactions: [],
      queued: []
    })
    await Promise.resolve()
    expect(requested).not.toHaveBeenCalled()
    expect(layout).toEqual([
      expect.objectContaining({ ok: true }),
      expect.objectContaining({ ok: true }),
      expect.objectContaining({ ok: true }),
      expect.objectContaining({
        ok: false,
        reason: 'unsupported_in_shared_doc'
      })
    ])
    expect(liveNode(real.sourceId).pos[0]).toBe(24)
    expect(liveNode(real.sourceId).size[0]).toBe(275)
    expect(liveNode(real.sourceId).widgets?.[0]?.label).toBe('Local steps')
    expect(real.tracker.undoQueue).toHaveLength(deferred ? 2 : 1)
    const widget = liveNode(real.sourceId).widgets?.[0]
    assert(widget)
    widget.value = 45
    await Promise.resolve()
    expect(enqueue.mock.calls.flat(2)).toEqual([
      expect.objectContaining({ op: 'set_widget', widget: 'steps', value: 45 })
    ])
  }
)

it('withholds the graph until both history restore and loading finish', async () => {
  const real = await setupRealGraph()
  const graph = useApp().rootGraph
  const visible = vi.fn()
  onTestFinished(
    watch(
      () => graphForProjection(graph, real.tracker),
      (value) => visible(value)
    )
  )
  real.tracker._restoringState = true
  await nextTick()
  expect(visible).toHaveBeenCalledExactlyOnceWith(null)
  beginGraphLoad(graph)
  real.tracker._restoringState = false
  await nextTick()
  expect(visible).toHaveBeenCalledTimes(1)
  endGraphLoad(graph)
  await nextTick()
  expect(visible).toHaveBeenLastCalledWith(graph)
})
