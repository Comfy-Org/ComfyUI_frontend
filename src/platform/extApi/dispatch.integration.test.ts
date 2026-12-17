import { registerDocBoundRootGraphProbe } from '@/lib/litegraph/src/docBoundGraphs'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ref } from 'vue'

import * as reportErrorModule from '@comfyorg/telemetry/reportError'
import {
  addToRoot,
  liveNode,
  removedNodeId,
  setupRealGraph,
  state
} from '@/platform/extApi/__tests__/realGraph'
import type {
  DispatchFailureReason,
  GraphOp,
  NodeId
} from '@/platform/extApi/types'
import { nodeReads } from '@/platform/nodeApi/shared/reads'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { ChangeTracker } from '@/scripts/changeTracker'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

describe('dispatch on a real graph and tracker', () => {
  it.for<{
    name: string
    ops: (ids: { sourceId: NodeId; targetId: NodeId }) => GraphOp[]
  }>([
    {
      name: 'setProperty',
      ops: ({ sourceId }) => [
        { op: 'setProperty', nodeId: sourceId, name: 'mood', value: 'bold' }
      ]
    },
    {
      name: 'patchSlot',
      ops: ({ sourceId }) => [
        {
          op: 'patchSlot',
          nodeId: sourceId,
          side: 'input',
          slot: { slot: 'model' },
          patch: { name: 'base', label: 'Base model' }
        }
      ]
    }
  ])(
    'applies $name as one undo step that undo reverts and redo repeats',
    async ({ ops }) => {
      const { document, tracker, sourceId, targetId } = await setupRealGraph()
      const before = state()

      const result = document.dispatch(ops({ sourceId, targetId }))
      const after = state()

      expect(result).toEqual({ ok: true, createdNodes: {} })
      expect(ChangeTracker.graphEqual(after, before)).toBe(false)
      expect(tracker.undoQueue).toHaveLength(1)
      await tracker.undo()
      expect(ChangeTracker.graphEqual(state(), before)).toBe(true)
      await tracker.redo()
      expect(ChangeTracker.graphEqual(state(), after)).toBe(true)
    }
  )

  it('removes a widget as one undo step that undo reverts', async () => {
    const { document, tracker, sourceId } = await setupRealGraph()
    const before = state()

    const result = document.dispatch([
      { op: 'removeWidget', nodeId: sourceId, name: 'steps' }
    ])

    expect(result.ok).toBe(true)
    expect(nodeReads.get(sourceId)?.widgets).toEqual([])
    expect(tracker.undoQueue).toHaveLength(1)
    await tracker.undo()
    expect(ChangeTracker.graphEqual(state(), before)).toBe(true)
  })

  it('stores the property a pack sets', async () => {
    const { document, sourceId } = await setupRealGraph()

    document.dispatch([
      { op: 'setProperty', nodeId: sourceId, name: 'mood', value: 'bold' }
    ])

    expect(liveNode(sourceId).properties.mood).toBe('bold')
  })

  it('writes a label patch to the widget label and the rest to its options', async () => {
    const { document, sourceId } = await setupRealGraph()

    document.dispatch([
      {
        op: 'setWidgetOptions',
        nodeId: sourceId,
        name: 'steps',
        patch: { label: 'Steps', max: 40 }
      }
    ])

    const widget = liveNode(sourceId).widgets?.find((w) => w.name === 'steps')
    expect(widget?.label).toBe('Steps')
    expect(widget?.options.max).toBe(40)
  })

  it('makes no undo step for a write equal to the state', async () => {
    const { document, tracker, sourceId } = await setupRealGraph()

    const result = document.dispatch([
      { op: 'setProperty', nodeId: sourceId, name: 'mood', value: 'calm' }
    ])

    expect(result.ok).toBe(true)
    expect(tracker.undoQueue).toHaveLength(0)
  })

  it('adds a type only LiteGraph knows and links it by a slot its constructor adds', async () => {
    const { document, sourceId } = await setupRealGraph()

    const result = document.dispatch([
      { op: 'addNode', type: 'LooseSetNode', tempId: 'pending:set' },
      {
        op: 'connect',
        source: { nodeId: sourceId, slot: { slot: 'MODEL' } },
        target: { nodeId: 'pending:set', slot: { slot: 'value' } }
      }
    ])

    assert(result.ok)
    const setId = result.createdNodes['pending:set']
    expect(nodeReads.get(setId)?.inputs[0]).toMatchObject({
      name: 'value',
      isConnected: true
    })
  })

  it('links an input added earlier in the same edit', async () => {
    const { document, sourceId, targetId } = await setupRealGraph()

    const result = document.dispatch([
      { op: 'addInput', nodeId: targetId, name: 'extra', type: 'MODEL' },
      {
        op: 'connect',
        source: { nodeId: sourceId, slot: { slot: 'MODEL' } },
        target: { nodeId: targetId, slot: { slot: 'extra' } }
      }
    ])

    expect(result.ok).toBe(true)
    expect(document.getLinks()).toHaveLength(1)
  })

  it.for<{
    name: string
    ops: (ids: { sourceId: NodeId; targetId: NodeId }) => GraphOp[]
    reason: DispatchFailureReason
  }>([
    {
      name: 'an unregistered type',
      ops: () => [{ op: 'addNode', type: 'NoSuchType' }],
      reason: 'unknown_node_type'
    },
    {
      name: 'a slot name in use',
      ops: ({ targetId }) => [
        { op: 'addInput', nodeId: targetId, name: 'model', type: 'MODEL' }
      ],
      reason: 'name_taken'
    },
    {
      name: 'a pack property',
      ops: ({ sourceId }) => [
        { op: 'setProperty', nodeId: sourceId, name: 'cnr_id', value: 'x' }
      ],
      reason: 'invalid_edit'
    },
    {
      name: 'a widget the node lacks',
      ops: ({ sourceId }) => [
        { op: 'removeWidget', nodeId: sourceId, name: 'seed' }
      ],
      reason: 'entity_not_found'
    },
    {
      name: 'a node gone',
      ops: () => [{ op: 'removeNode', nodeId: removedNodeId() }],
      reason: 'entity_not_found'
    },
    {
      name: 'a pack property on a node whose slots an earlier op changes',
      ops: ({ targetId }) => [
        { op: 'addInput', nodeId: targetId, name: 'x', type: 'INT' },
        { op: 'setProperty', nodeId: targetId, name: 'cnr_id', value: 'x' }
      ],
      reason: 'invalid_edit'
    },
    {
      name: 'a pack property on a node added earlier',
      ops: () => [
        { op: 'addNode', type: 'ModelNode', tempId: 'pending:t' },
        { op: 'setProperty', nodeId: 'pending:t', name: 'cnr_id', value: 'x' }
      ],
      reason: 'invalid_edit'
    }
  ])('refuses $name and changes nothing', async ({ ops, reason }) => {
    const { document, tracker, sourceId, targetId } = await setupRealGraph()
    const list = ops({ sourceId, targetId })
    tracker.reset(state())
    const before = state()

    const result = document.dispatch(list)

    expect(result).toMatchObject({ ok: false, reason, stage: 'check' })
    expect(state()).toEqual(before)
    expect(tracker.undoQueue).toHaveLength(0)
  })

  it('reads the links once per dispatch however many operations wait for their turn', async () => {
    const { document, sourceId } = await setupRealGraph()
    const root = useApp().rootGraph
    const links = root.links
    let reads = 0
    Object.defineProperty(root, 'links', {
      configurable: true,
      get: () => {
        reads++
        return links
      }
    })
    function countReads(ops: GraphOp[]) {
      reads = 0
      expect(document.dispatch(ops).ok).toBe(true)
      return reads
    }

    const plain = countReads([
      { op: 'setNodeFields', nodeId: sourceId, title: 'Plain' }
    ])
    const atTurn = countReads([
      { op: 'addNode', type: 'ModelNode', tempId: 'pending:t' },
      ...Array.from({ length: 10 }, (_, step) => ({
        op: 'setNodeFields' as const,
        nodeId: 'pending:t' as const,
        title: `Title ${step}`
      }))
    ])

    expect(atTurn).toBe(plain)
  })

  it('refuses a link after its input goes in the same edit, at its turn', async () => {
    const { document, tracker, sourceId, targetId } = await setupRealGraph()
    const before = state()

    const result = document.dispatch([
      { op: 'removeInput', nodeId: targetId, slot: { slot: 'model' } },
      {
        op: 'connect',
        source: { nodeId: sourceId, slot: { slot: 'MODEL' } },
        target: { nodeId: targetId, slot: { slot: 'model' } }
      }
    ])

    expect(result).toMatchObject({
      ok: false,
      reason: 'entity_not_found',
      stage: 'apply',
      failedIndex: 1
    })
    expect(tracker.undoQueue).toHaveLength(1)
    await tracker.undo()
    expect(ChangeTracker.graphEqual(state(), before)).toBe(true)
  })

  it.for([
    {
      name: 'an input type that does not fit',
      from: 'LooseSetNode',
      to: 'ModelNode',
      reason: 'incompatible_connection'
    },
    {
      name: 'a node that refuses it',
      from: 'ModelNode',
      to: 'RefusingNode',
      reason: 'connection_vetoed'
    }
  ])(
    'gives $reason when LiteGraph makes no link to $name',
    async ({ from, to, reason }) => {
      const { document } = await setupRealGraph()
      const source = addToRoot(from)
      const target = addToRoot(to)

      const result = document.dispatch([
        {
          op: 'connect',
          source: { nodeId: source, slot: { index: 0 } },
          target: { nodeId: target, slot: { index: 0 } }
        }
      ])

      expect(result).toMatchObject({ ok: false, reason, stage: 'apply' })
      expect(document.getLinks()).toEqual([])
    }
  )

  it('gives connection_vetoed when a pack connection rule refuses the link', async () => {
    const { runtime, document, sourceId } = await setupRealGraph()
    const target = addToRoot('ModelNode')
    const rule = vi.fn(() => false)
    runtime.packContext('rule-pack').rules.registerConnectionRule(rule)

    const result = document.dispatch([
      {
        op: 'connect',
        source: { nodeId: sourceId, slot: { slot: 'MODEL' } },
        target: { nodeId: target, slot: { slot: 'model' } }
      }
    ])

    expect(result).toMatchObject({
      ok: false,
      reason: 'connection_vetoed',
      stage: 'apply'
    })
    expect(rule).toHaveBeenCalled()
    expect(document.getLinks()).toEqual([])
  })

  it('gives document_closed once the workflow closes', async () => {
    const { document, workflow, sourceId } = await setupRealGraph()

    await useWorkflowStore().closeWorkflow(workflow)
    const result = document.dispatch([
      { op: 'setNodeFields', nodeId: sourceId, title: 'Closed' }
    ])

    expect(result).toMatchObject({ ok: false, reason: 'document_closed' })
  })

  it('refuses a rename onto a slot added earlier in the same edit, at its turn', async () => {
    const { document, targetId } = await setupRealGraph()

    const result = document.dispatch([
      { op: 'addOutput', nodeId: targetId, name: 'extra', type: 'MODEL' },
      {
        op: 'patchSlot',
        nodeId: targetId,
        side: 'output',
        slot: { slot: 'MODEL' },
        patch: { name: 'extra' }
      }
    ])

    expect(result).toMatchObject({
      ok: false,
      reason: 'name_taken',
      stage: 'apply',
      failedIndex: 1
    })
  })

  it('gives property_vetoed when the node keeps another value', async () => {
    const { document } = await setupRealGraph()
    const refusing = addToRoot('RefusingNode')

    const result = document.dispatch([
      { op: 'setProperty', nodeId: refusing, name: 'mood', value: 'bold' }
    ])

    expect(result).toMatchObject({
      ok: false,
      reason: 'property_vetoed',
      stage: 'apply'
    })
    expect(liveNode(refusing).properties.mood).toBeUndefined()
  })

  it('catches a V1 throw as apply_failed, reports it once, and one undo reverts the earlier writes', async () => {
    const report = vi.spyOn(reportErrorModule, 'reportError')
    const { document, tracker, sourceId } = await setupRealGraph()
    const throwing = addToRoot('ThrowingNode')
    tracker.reset(state())
    const before = state()
    const ops: GraphOp[] = [
      { op: 'setNodeFields', nodeId: sourceId, title: 'Kept' },
      {
        op: 'connect',
        source: { nodeId: sourceId, slot: { slot: 'MODEL' } },
        target: { nodeId: throwing, slot: { slot: 'model' } }
      }
    ]

    const result = document.dispatch(ops)
    document.dispatch(ops)

    expect(result).toMatchObject({
      ok: false,
      reason: 'apply_failed',
      stage: 'apply',
      failedIndex: 1,
      createdNodes: {}
    })
    expect(liveNode(sourceId).title).toBe('Kept')
    expect(
      report.mock.calls.filter(
        ([, options]) => options.errorType === 'ext_api_pack_failure'
      )
    ).toHaveLength(1)
    expect(tracker.undoQueue).toHaveLength(1)
    await tracker.undo()
    expect(ChangeTracker.graphEqual(state(), before)).toBe(true)
  })
})

it('keeps the positional order of shared saved widgets while allowing the last one to be removed', async () => {
  const { document, sourceId, tracker } = await setupRealGraph()
  const node = liveNode(sourceId)
  node.addWidget('number', 'scale', 5, () => undefined)
  onTestFinished(registerDocBoundRootGraphProbe(() => useApp().rootGraph.id))
  tracker.reset(state())
  const before = state()
  expect(
    document.dispatch([{ op: 'removeWidget', nodeId: sourceId, name: 'steps' }])
  ).toMatchObject({ ok: false, reason: 'unsupported_in_shared_doc' })
  expect(state()).toEqual(before)
  expect(tracker.undoQueue).toHaveLength(0)
  expect(
    document.dispatch([{ op: 'removeWidget', nodeId: sourceId, name: 'scale' }])
      .ok
  ).toBe(true)
})
