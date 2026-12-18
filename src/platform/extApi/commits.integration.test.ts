import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ref } from 'vue'

import { fromPartial } from '@total-typescript/shoehorn'

import * as reportErrorModule from '@comfyorg/telemetry/reportError'
import {
  addToRoot,
  liveNode,
  setupRealGraph
} from '@/platform/extApi/__tests__/realGraph'
import type { DocumentCommitEvent, NodeId } from '@/platform/extApi/types'
import { provideDocumentReaders } from '@/platform/nodeApi/shared/edits'
import { runningUpdate } from '@/platform/nodeApi/shared/runningAs'
import { createApi } from '@/platform/nodeApi/v4/api'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

const api = createApi({
  registerPack: vi.fn(),
  isInteracting: () => false
})
const { nodes } = api

type RealGraph = Awaited<ReturnType<typeof setupRealGraph>>

function heardBy(
  real: RealGraph,
  pack: string,
  react?: (event: DocumentCommitEvent) => void
): DocumentCommitEvent[] {
  const document = real.runtime.packContext(pack).documents.active()
  assert(document)
  const heard: DocumentCommitEvent[] = []
  onTestFinished(
    document.onCommit((event) => {
      heard.push(event)
      react?.(event)
    })
  )
  return heard
}

function nodeAtSavedIdOf(nodeId: NodeId): () => LGraphNode | null {
  const savedId = liveNode(nodeId).id
  return () => useApp().rootGraph.getNodeById(savedId)
}

function setMood(real: RealGraph, nodeId: NodeId, value: string) {
  return real.document.dispatch([
    { op: 'setProperty', nodeId, name: 'mood', value }
  ])
}

describe('commits on a real graph and tracker', () => {
  it('delivers an edit once as local pass 1, with the next version and the node it changed', async () => {
    const real = await setupRealGraph()
    const heard = heardBy(real, 'pack-a')

    setMood(real, real.sourceId, 'bold')

    expect(heard).toEqual([
      expect.objectContaining({
        source: 'local',
        ops: [
          {
            op: 'setProperty',
            nodeId: real.sourceId,
            name: 'mood',
            value: 'bold'
          }
        ],
        version: 2,
        pass: 1,
        addedNodeIds: [],
        changedNodeIds: [real.sourceId],
        removedNodeIds: [],
        changedWidgets: [],
        changedLinks: []
      })
    ])
    expect(heard[0].doc.info.uid).toBe(real.document.info.uid)
  })

  it('omits unsaved widget changes from an unrelated edit', async () => {
    const real = await setupRealGraph()
    const events = heardBy(real, 'a')
    const node = liveNode(real.sourceId)
    node.serialize_widgets = false
    real.tracker.captureCanvasState()
    events.length = 0
    const widget = node.widgets?.[0]
    assert(widget)
    widget.value = 38
    setMood(real, real.targetId, 'bright')
    expect(events).toHaveLength(1)
    expect(events[0].changedWidgets).toEqual([])
  })

  it('omits widgets marked serialize=false even when the node saves other widgets', async () => {
    const real = await setupRealGraph()
    const events = heardBy(real, 'check')
    const node = liveNode(real.sourceId)
    const widget = node.widgets?.[0]
    assert(widget)
    widget.serialize = false
    real.tracker.captureCanvasState()
    events.length = 0
    widget.value = 47
    setMood(real, real.targetId, 'bold')
    expect(events[0].changedWidgets).toEqual([])
  })
  it('rejects a non-JSON widget value before visiting the first change', async () => {
    const real = await setupRealGraph()
    const events = heardBy(real, 'check')
    real.document.dispatch([
      { op: 'setWidgetValues', nodeId: real.sourceId, values: { steps: 25 } }
    ])
    const change = events[0].changedWidgets[0]
    assert(change)
    const body = vi.fn()
    Reflect.apply(nodes.forEach, undefined, [
      [change, { ...change, value: BigInt(10) }],
      'ModelNode',
      body
    ])
    expect(body).not.toHaveBeenCalled()
  })

  it('honours a pack deactivated by an earlier listener', async () => {
    const real = await setupRealGraph()
    heardBy(real, 'a', () => real.runtime.deactivatePack('b'))
    const events = heardBy(real, 'b', () =>
      setMood(real, real.targetId, 'disposed')
    )
    setMood(real, real.sourceId, 'bold')
    expect([events.length, liveNode(real.targetId).properties.mood]).toEqual([
      0,
      'calm'
    ])
  })

  it('isolates event arrays shared by two packs', async () => {
    const real = await setupRealGraph()
    heardBy(real, 'a', (event) =>
      Reflect.set(event.changedNodeIds, 'length', 0)
    )
    const events = heardBy(real, 'b')
    setMood(real, real.sourceId, 'bold')
    expect(events[0].changedNodeIds).toEqual([real.sourceId])
  })

  it('preserves both endpoint notifications on a link-only change', async () => {
    const real = await setupRealGraph()
    const link = liveNode(real.sourceId).connect(0, liveNode(real.targetId), 0)
    assert(link)
    real.tracker.captureCanvasState()
    const events = heardBy(real, 'a')
    link.type = 'IMAGE'
    real.tracker.captureCanvasState()
    expect(events[0].changedLinks).toEqual([String(link.id)])
    expect(events[0].changedNodeIds).toEqual([real.sourceId, real.targetId])
  })

  it('treats a replacement at the same saved id as removal followed by addition', async () => {
    const real = await setupRealGraph()
    const events = heardBy(real, 'a')
    const old = liveNode(real.sourceId)
    const savedId = old.id
    const replacement = LiteGraph.createNode('LooseSetNode')
    assert(replacement)
    const root = useApp().rootGraph
    real.tracker.runTransaction(() => {
      root.remove(old)
      replacement.id = savedId
      root.add(replacement)
    })
    const next = real.document
      .queryNodes()
      .find((n) => n.type === 'LooseSetNode')
    assert(next)
    expect(next.id).not.toBe(real.sourceId)
    expect(events.map((e) => [e.addedNodeIds, e.removedNodeIds])).toEqual([
      [[next.id], [real.sourceId]]
    ])
    expect(events[0].changedNodeIds).not.toContain(next.id)
  })

  it('preflights malformed widget changes before running any body', async () => {
    const real = await setupRealGraph()
    const seen = vi.fn()
    const invalid = {
      get nodeId() {
        throw new Error('getter failed')
      }
    }
    Reflect.apply(nodes.forEach, undefined, [
      [real.sourceId, invalid],
      'ModelNode',
      seen
    ])
    expect(seen).not.toHaveBeenCalled()
  })

  it('skips malformed items without partial callback edits', async () => {
    const real = await setupRealGraph()
    const seen = vi.fn()
    Reflect.apply(nodes.forEach, undefined, [
      [real.sourceId, { nodeId: real.sourceId }],
      'ModelNode',
      seen
    ])
    expect(seen).not.toHaveBeenCalled()
  })

  it('does not use pack toString for thrown callbacks', async () => {
    const real = await setupRealGraph()
    const seen: NodeId[] = []
    function visitor(id: NodeId) {
      seen.push(id)
      throw new Error('fail')
    }
    visitor.toString = () => {
      throw new Error('format failed')
    }
    nodes.forEach([real.sourceId, real.targetId], 'ModelNode', visitor)
    expect(seen).toEqual([real.sourceId, real.targetId])
  })

  it('reports rejections of both kinds of pack callbacks', async () => {
    const real = await setupRealGraph()
    const report = vi.spyOn(reportErrorModule, 'reportError')
    const error = new Error('async')
    const failure = Promise.reject(error)
    onTestFinished(real.document.onCommit(() => failure))
    setMood(real, real.sourceId, 'bold')
    nodes.forEach([real.sourceId], 'ModelNode', () => failure)
    await failure.catch(() => {})
    expect(report).toHaveBeenCalledTimes(2)
  })

  it('keeps widget change details stable across listeners', async () => {
    const real = await setupRealGraph()
    heardBy(real, 'a', (event) =>
      Reflect.set(event.changedWidgets[0], 'value', 99)
    )
    const events = heardBy(real, 'b')
    real.document.dispatch([
      { op: 'setWidgetValues', nodeId: real.sourceId, values: { steps: 25 } }
    ])
    expect(events[0].changedWidgets[0].value).toBe(25)
  })

  it('treats widget callbacks at distinct locations as distinct', async () => {
    const real = await setupRealGraph()
    const report = vi.spyOn(reportErrorModule, 'reportError')
    nodes.forEach([real.sourceId], 'ModelNode', () => {
      throw new Error('both')
    })
    nodes.forEach([real.sourceId], 'ModelNode', () => {
      throw new Error('both')
    })
    expect(
      report.mock.calls.filter(([, c]) => c.tags?.event === 'nodes.forEach')
    ).toHaveLength(2)
  })

  it('reports an invalid commit subscription up front', async () => {
    const real = await setupRealGraph()
    const report = vi.spyOn(reportErrorModule, 'reportError')
    const stop = Reflect.apply(real.document.onCommit, undefined, [42])
    expect(typeof stop).toBe('function')
    expect(report).toHaveBeenCalledTimes(1)
    setMood(real, real.sourceId, 'bold')
    setMood(real, real.sourceId, 'bolder')
    expect(report).toHaveBeenCalledTimes(1)
  })

  it('makes no commit for a write of the value already there', async () => {
    const real = await setupRealGraph()
    const heard = heardBy(real, 'pack-a')

    expect(setMood(real, real.sourceId, 'calm')).toMatchObject({ ok: true })

    expect(heard).toEqual([])
  })

  it('lists nothing for a node added and removed within one change', async () => {
    const real = await setupRealGraph()
    const heard = heardBy(real, 'pack-a')
    const added = addToRoot('ModelNode')
    useApp().rootGraph.remove(liveNode(added))
    liveNode(real.sourceId).title = 'Renamed'

    real.tracker.captureCanvasState()

    expect(heard).toEqual([
      expect.objectContaining({
        addedNodeIds: [],
        changedNodeIds: [real.sourceId],
        removedNodeIds: []
      })
    ])
  })

  it('lists a node a canvas action adds and the one it removes', async () => {
    const real = await setupRealGraph()
    const heard = heardBy(real, 'pack-a')
    const added = addToRoot('ModelNode')
    useApp().rootGraph.remove(liveNode(real.targetId))

    real.tracker.captureCanvasState()

    expect(heard).toEqual([
      expect.objectContaining({
        source: 'local',
        addedNodeIds: [added],
        changedNodeIds: [],
        removedNodeIds: [real.targetId]
      })
    ])
  })

  it('nets the writes of one widget in a change into one entry, and drops one written back to its start', async () => {
    const real = await setupRealGraph()
    const heard = heardBy(real, 'pack-a')
    function write(value: number) {
      return {
        op: 'setWidgetValues' as const,
        nodeId: real.sourceId,
        values: { steps: value }
      }
    }

    real.document.dispatch([write(21), write(22), write(23)])
    real.document.dispatch([
      write(24),
      write(23),
      { op: 'setProperty', nodeId: real.sourceId, name: 'mood', value: 'bold' }
    ])

    expect(heard.map((event) => event.changedWidgets)).toEqual([
      [
        expect.objectContaining({
          nodeId: real.sourceId,
          name: 'steps',
          value: 23,
          previous: 20
        })
      ],
      []
    ])
  })

  it('delivers the edits of pass 1 as pass 2, in the same undo step', async () => {
    const real = await setupRealGraph()
    const heard = heardBy(real, 'pack-a', (event) => {
      if (event.pass === 1) setMood(real, real.targetId, 'bold')
    })

    setMood(real, real.sourceId, 'bold')

    expect(
      heard.map(({ pass, source, changedNodeIds }) => ({
        pass,
        source,
        changedNodeIds
      }))
    ).toEqual([
      { pass: 1, source: 'local', changedNodeIds: [real.sourceId] },
      { pass: 2, source: 'local', changedNodeIds: [real.targetId] }
    ])
    expect(real.tracker.undoQueue).toHaveLength(1)
    const target = nodeAtSavedIdOf(real.targetId)
    await real.tracker.undo()
    expect(target()?.properties.mood).toBe('calm')
  })

  it('makes one pass 2 when two packs each edit in pass 1', async () => {
    const real = await setupRealGraph()
    const passes = heardBy(real, 'pack-a', (event) => {
      if (event.pass === 1) setMood(real, real.sourceId, 'bold')
    })
    heardBy(real, 'pack-b', (event) => {
      if (event.pass === 1) setMood(real, real.targetId, 'bold')
    })

    liveNode(real.sourceId).title = 'Renamed'
    real.tracker.captureCanvasState()

    expect(passes.map(({ pass }) => pass)).toEqual([1, 2])
    expect(passes[1].changedNodeIds).toEqual([real.sourceId, real.targetId])
  })

  it('delivers no pass 5 and reports the cap once', async () => {
    const real = await setupRealGraph()
    const reportError = vi.spyOn(reportErrorModule, 'reportError')
    let flips = 0
    const passes = heardBy(real, 'pack-a', () => {
      flips++
      setMood(real, real.sourceId, `mood ${flips}`)
    })

    liveNode(real.targetId).title = 'Renamed'
    real.tracker.captureCanvasState()
    liveNode(real.targetId).title = 'Renamed again'
    real.tracker.captureCanvasState()

    expect(passes.map(({ pass }) => pass)).toEqual([1, 2, 3, 4, 1, 2, 3, 4])
    expect(
      reportError.mock.calls.filter(
        ([, context]) => context.errorType === 'ext_api_update_pass_cap'
      )
    ).toHaveLength(1)
    expect(real.tracker.undoQueue).toHaveLength(2)
  })

  it('makes a canvas action and the edit its update makes one undo step', async () => {
    const real = await setupRealGraph()
    heardBy(real, 'pack-a', (event) => {
      if (event.pass === 1) setMood(real, real.sourceId, 'bold')
    })
    const steps = liveNode(real.sourceId).widgets?.[0]
    assert(steps)

    real.tracker.beforeChange()
    steps.value = 30
    real.tracker.afterChange()

    expect(liveNode(real.sourceId).properties.mood).toBe('bold')
    expect(real.tracker.undoQueue).toHaveLength(1)
    const source = nodeAtSavedIdOf(real.sourceId)
    await real.tracker.undo()
    expect(source()?.properties.mood).toBe('calm')
    expect(source()?.widgets?.[0].value).toBe(20)
  })

  it('raises the version for a legacy write only the squash finds, listing its node', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const real = await setupRealGraph()
    const heard = heardBy(real, 'pack-a')
    liveNode(real.sourceId).title = 'Captured'
    real.tracker.captureCanvasState()

    liveNode(real.targetId).title = 'Written late'
    await vi.advanceTimersByTimeAsync(50)

    expect(
      heard.map(({ version, changedNodeIds }) => ({ version, changedNodeIds }))
    ).toEqual([
      { version: 2, changedNodeIds: [real.sourceId] },
      { version: 3, changedNodeIds: [real.targetId] }
    ])
  })

  it.for(['undo', 'redo'] as const)(
    'refuses a saved-document edit in a %s update and allows a view call',
    async (direction) => {
      const real = await setupRealGraph()
      const selectNodes = vi.fn()
      vi.spyOn(useApp(), 'canvasOrUndefined', 'get').mockReturnValue(
        fromPartial({ selectNodes })
      )
      const target = nodeAtSavedIdOf(real.targetId)
      setMood(real, real.sourceId, 'bold')
      if (direction === 'redo') await real.tracker.undo()
      const tried: unknown[] = []
      heardBy(real, 'pack-a', (event) => {
        if (event.source !== direction || event.pass !== 1) return
        tried.push(setMood(real, real.targetId, 'bold'))
        tried.push(event.doc.select([]))
      })

      await real.tracker[direction]()

      expect(tried).toEqual([
        expect.objectContaining({ ok: false, reason: 'edit_not_allowed' }),
        true
      ])
      expect(target()?.properties.mood).toBe('calm')
      expect(selectNodes).toHaveBeenCalledOnce()
    }
  )
})

describe('comfy.nodes.forEach', () => {
  it('runs for each listed id of the node types named, a removed id included while its update runs', async () => {
    const real = await setupRealGraph()
    const seen: Record<string, NodeId[]> = { removed: [], added: [], model: [] }
    heardBy(real, 'pack-a', (event) => {
      nodes.forEach(event.removedNodeIds, 'ModelNode', (id) =>
        seen.removed.push(id)
      )
      nodes.forEach(event.addedNodeIds, ['LooseSetNode'], (id) =>
        seen.added.push(id)
      )
      nodes.forEach(event.addedNodeIds, 'ModelNode', (id) =>
        seen.model.push(id)
      )
    })
    const added = addToRoot('LooseSetNode')
    useApp().rootGraph.remove(liveNode(real.targetId))

    real.tracker.captureCanvasState()
    const after: NodeId[] = []
    nodes.forEach([real.targetId], 'ModelNode', (id) => after.push(id))

    expect(seen).toEqual({
      removed: [real.targetId],
      added: [added],
      model: []
    })
    expect(after).toEqual([])
  })

  it('runs for each widget change on a node of the types named', async () => {
    const real = await setupRealGraph()
    const names: string[] = []
    heardBy(real, 'pack-a', (event) =>
      nodes.forEach(event.changedWidgets, 'ModelNode', (change) =>
        names.push(change.name)
      )
    )

    real.document.dispatch([
      { op: 'setWidgetValues', nodeId: real.sourceId, values: { steps: 30 } }
    ])

    expect(names).toEqual(['steps'])
  })

  it('runs the next entry after one throws, and reports the throw once per call site', async () => {
    const { sourceId, targetId } = await setupRealGraph()
    const reportError = vi.spyOn(reportErrorModule, 'reportError')
    const seen: NodeId[] = []
    function failing(id: NodeId) {
      seen.push(id)
      throw new Error('pack code failed')
    }

    nodes.forEach([sourceId, targetId], 'ModelNode', failing)
    nodes.forEach([sourceId, targetId], 'ModelNode', failing)

    expect(seen).toEqual([sourceId, targetId, sourceId, targetId])
    expect(
      reportError.mock.calls.filter(
        ([, context]) => context.tags?.event === 'nodes.forEach'
      )
    ).toHaveLength(1)
  })

  it.for<{ name: string; args: [unknown, unknown, unknown]; message: string }>([
    {
      name: 'a list',
      args: ['n1', 'ModelNode', () => {}],
      message: "nodes.forEach needs a list of ids or widget changes, not 'n1'."
    },
    {
      name: 'node types',
      args: [[], ['ModelNode', 3], () => {}],
      message: 'nodes.forEach needs a node type or a list of them, not a list.'
    },
    {
      name: 'a function',
      args: [[], 'ModelNode', 'fn'],
      message: "nodes.forEach needs a function to call, not 'fn'."
    }
  ])(
    'refuses an argument that is not $name, running nothing and reporting it once',
    async ({ args, message }) => {
      await setupRealGraph()
      const reportError = vi.spyOn(reportErrorModule, 'reportError')

      Reflect.apply(nodes.forEach, undefined, args)
      Reflect.apply(nodes.forEach, undefined, args)

      expect(
        reportError.mock.calls
          .filter(
            ([, context]) => context.errorType === 'node_api_invalid_argument'
          )
          .map(([error]) => (error instanceof Error ? error.message : error))
      ).toEqual([message])
    }
  )
})

it('keeps pack operations until a surrounding canvas action commits', async () => {
  const real = await setupRealGraph()
  const events = heardBy(real, 'reader')
  real.tracker.beforeChange()
  const result = setMood(real, real.sourceId, 'bold')
  real.tracker.afterChange()
  expect(result.ok).toBe(true)
  expect(events.map(({ ops }) => ops)).toEqual([
    [{ op: 'setProperty', nodeId: real.sourceId, name: 'mood', value: 'bold' }]
  ])
})

it('reports the applied title even if a pack reuses its operation before the batch ends', async () => {
  const real = await setupRealGraph()
  const events = heardBy(real, 'reuse')
  const op = {
    op: 'setNodeFields' as const,
    nodeId: real.sourceId,
    title: 'Warm'
  }
  api.batch(() => {
    expect(real.document.dispatch([op]).ok).toBe(true)
    op.title = 'Cold'
  })
  expect(liveNode(real.sourceId).title).toBe('Warm')
  expect(events[0]?.ops[0]).toMatchObject({ title: 'Warm' })
})

it('rejects a new undo batch during a remote reaction but accepts a direct layout update', async () => {
  const real = await setupRealGraph()
  provideDocumentReaders((uid) => real.runtime.getDocumentReader(uid))
  onTestFinished(() => provideDocumentReaders(() => undefined))
  const events = heardBy(real, 'observer')
  setMood(real, real.sourceId, 'bright')
  const [commit] = events
  assert(commit)
  const { sourceId } = real
  const position = { x: 310, y: 270 }
  const before = [...liveNode(sourceId).pos]
  const move = vi.fn(() => nodes.setPosition(sourceId, position))
  runningUpdate({ ...commit, source: 'remote' }, 'observer', () => {
    expect(api.batch(move)).toBeUndefined()
    expect(move).not.toHaveBeenCalled()
    expect([...liveNode(sourceId).pos]).toEqual(before)
    expect(nodes.setTitle(sourceId, 'Forbidden')).toMatchObject({
      ok: false,
      reason: 'unsupported_in_shared_doc'
    })
    expect(move().ok).toBe(true)
  })
  expect([...liveNode(sourceId).pos]).toEqual([position.x, position.y])
  expect(liveNode(sourceId).title).not.toBe('Forbidden')
})
