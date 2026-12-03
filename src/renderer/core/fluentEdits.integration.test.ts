import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { markRaw, ref } from 'vue'

import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { validateComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { bindCanvasTracker } from '@/platform/workflow/core/canvasTrackerOwnership'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { app } from '@/scripts/app'
import { ChangeTracker } from '@/scripts/changeTracker'
import { attachDocOpMinter } from '@/workbench/extensions/agent/crdt/docOpMinter'
import type { GraphOperation } from '@/workbench/extensions/agent/crdt/graphOperations'

import { createComfyExtApiHost } from '@/platform/extApi/hostAdapter'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import type { DocumentReader } from '@/platform/extApi/types'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

async function setup() {
  LiteGraph.registerNodeType('EditTestNode', LGraphNode)
  const first = LiteGraph.createNode('EditTestNode')
  const second = LiteGraph.createNode('EditTestNode')
  assert.exists(first)
  assert.exists(second)
  app.rootGraph.add(first)
  app.rootGraph.add(second)
  const store = useWorkflowStore()
  store.provideChangeTracker(ChangeTracker)
  const workflow = store.createTemporary('fluent-edits.json')
  workflow.adoptGraph(app.rootGraph)
  const initialState = await validateComfyWorkflow(app.rootGraph.serialize())
  assert.exists(initialState)
  const tracker = markRaw(new ChangeTracker(workflow, initialState))
  workflow.changeTracker = tracker
  store.activeWorkflow = await workflow.load()
  bindCanvasTracker(tracker)

  const submissions: GraphOperation[][] = []
  const minter = attachDocOpMinter({
    isEnabled: () => true,
    isDocBound: () => true,
    isBoundWorkflow: (candidate) => candidate === workflow,
    enqueue: (ops) => submissions.push([...ops]),
    getGraph: () => app.rootGraph,
    boundRootGraphId: () => toRootGraphId(app.rootGraph.id),
    docInputNames: () => [],
    docWidgetValue: () => undefined,
    docPromotedWidgets: () => null,
    mayWritePromotedHost: () => true,
    docHasSubgraphDefinition: () => false,
    onWidgetWriteRefused: () => assert.fail('Unexpected widget refusal')
  })
  onTestFinished(() => minter.detach())
  const runtime = createExtensionRuntime(createComfyExtApiHost())
  onTestFinished(() => runtime.dispose())
  let document: DocumentReader | undefined
  const activation = await runtime.activatePack('edit-test', (ctx) => {
    document = ctx.documents.active()
  })
  expect(activation.ok).toBe(true)
  assert.exists(document)
  const [firstRecord, secondRecord] = document.queryNodes()
  assert.exists(firstRecord)
  assert.exists(secondRecord)
  return {
    document,
    first,
    second,
    firstRecord,
    secondRecord,
    tracker,
    submissions
  }
}

describe('fluent edit host integration', () => {
  it('uses one undo step and the existing semantic and layout CRDT paths', async () => {
    const {
      document,
      first,
      second,
      firstRecord,
      secondRecord,
      tracker,
      submissions
    } = await setup()
    const result = document.edit((tx) => {
      tx.node(firstRecord.id).title('Draft').move({ x: 71, y: 123 })
      tx.node(secondRecord.id).title('Final').mode('bypass')
    })

    expect(result).toEqual({ ok: true, createdNodes: {} })
    expect([first.title, second.title]).toEqual(['Draft', 'Final'])
    expect(tracker.undoQueue).toHaveLength(1)
    expect(tracker.undoQueue[0].nodes.map((node) => node.title)).not.toContain(
      'Draft'
    )
    expect(
      layoutStore.getNodeLayout(app.rootGraph.id, first.id)?.position
    ).toEqual({ x: 71, y: 123 })
    await Promise.resolve()
    expect(submissions).toHaveLength(1)
    expect(submissions[0]).toEqual([
      {
        op: 'set_node_field',
        node_id: String(first.id),
        field: 'title',
        value: 'Draft'
      },
      {
        op: 'set_node_field',
        node_id: String(second.id),
        field: 'title',
        value: 'Final'
      },
      {
        op: 'set_node_field',
        node_id: String(second.id),
        field: 'mode',
        value: 4
      }
    ] satisfies GraphOperation[])
  })

  it('does not mutate, capture undo, or mint operations when building throws', async () => {
    const { document, first, firstRecord, tracker, submissions } = await setup()
    const title = first.title
    const result = document.edit((tx) => {
      tx.node(firstRecord.id).title('Never applied')
      throw new Error('Cancelled')
    })
    expect(result).toMatchObject({ ok: false, reason: 'invalid_edit' })

    await Promise.resolve()
    expect(first.title).toBe(title)
    expect(tracker.undoQueue).toEqual([])
    expect(submissions).toEqual([])
  })

  it('preflights the whole edit before applying a valid write preceding a stale ID', async () => {
    const {
      document,
      first,
      second,
      firstRecord,
      secondRecord,
      tracker,
      submissions
    } = await setup()
    app.rootGraph.remove(first)
    await Promise.resolve()
    const before = app.rootGraph.serialize()
    const submissionCount = submissions.length

    const result = document.edit((tx) => {
      tx.node(secondRecord.id).title('Must not apply')
      tx.node(firstRecord.id).title('Retired')
    })

    await Promise.resolve()
    expect(result).toMatchObject({
      ok: false,
      reason: 'entity_not_found',
      failedIndex: 1
    })
    expect(app.rootGraph.serialize()).toEqual(before)
    expect(second.title).toBe(secondRecord.title)
    expect(tracker.undoQueue).toEqual([])
    expect(submissions).toHaveLength(submissionCount)
  })
})
