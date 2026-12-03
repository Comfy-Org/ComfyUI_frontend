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
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { attachDocOpMinter } from '@/workbench/extensions/agent/crdt/docOpMinter'
import type { GraphOperation } from '@/workbench/extensions/agent/crdt/graphOperations'

import { createComfyExtApiHost } from '@/platform/extApi/hostAdapter'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import type { DocumentReader, NodeDraft } from '@/platform/extApi/types'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

class EditTestNode extends LGraphNode {
  constructor() {
    super('Edit Test Node')
    this.addInput('model', 'MODEL')
    this.addOutput('MODEL', 'MODEL')
    this.addWidget('number', 'steps', 20, () => {})
  }
}

async function setup() {
  LiteGraph.registerNodeType('EditTestNode', EditTestNode)
  useNodeDefStore().updateNodeDefs([
    {
      name: 'EditTestNode',
      display_name: 'Edit Test Node',
      category: 'test',
      python_module: 'test',
      description: '',
      input: { required: { model: ['MODEL'] } },
      output: ['MODEL'],
      output_name: ['MODEL'],
      output_is_list: [false],
      output_node: false
    }
  ])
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
    docInputNames: () => null,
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
  it('creates, configures, and wires pending nodes through history and semantic replication', async () => {
    const { document, tracker, submissions } = await setup()
    let source: NodeDraft | undefined
    let target: NodeDraft | undefined
    const result = document.edit((tx) => {
      source = tx
        .addNode('EditTestNode', { position: { x: 71, y: 123 } })
        .title('Source')
      target = tx.addNode('EditTestNode').title('Target').widgets({ steps: 37 })
      tx.connect(
        { nodeId: source.id, slot: { slot: 'MODEL' } },
        { nodeId: target.id, slot: { slot: 'model' } }
      )
    })
    assert.isTrue(result.ok)
    assert.exists(source)
    assert.exists(target)
    const sourceId = result.createdNodes[source.id]
    const targetId = result.createdNodes[target.id]
    expect(document.getNode(sourceId)).toMatchObject({
      title: 'Source',
      position: { x: 71, y: 123 }
    })
    expect(document.getWidgetValue(targetId, 'steps')).toBe(37)
    expect(document.getLinks()).toMatchObject([
      { source: { nodeId: sourceId }, target: { nodeId: targetId } }
    ])
    expect(tracker.undoQueue).toHaveLength(1)
    await Promise.resolve()
    expect(
      submissions.flat().filter((op) => op.op === 'add_node')
    ).toHaveLength(2)
    expect(submissions.flat().filter((op) => op.op === 'connect')).toHaveLength(
      1
    )
  })

  it.for([
    { label: 'missing factory result', create: () => null },
    {
      label: 'throwing constructor',
      create: () => {
        throw new Error('Constructor failed')
      }
    }
  ])('stops dependent edits after $label', async ({ create: failCreation }) => {
    const { document, tracker } = await setup()
    const create = LiteGraph.createNode.bind(LiteGraph)
    vi.spyOn(LiteGraph, 'createNode')
      .mockImplementationOnce(create)
      .mockImplementationOnce(failCreation)
    const result = document.edit((tx) => {
      tx.addNode('EditTestNode').title('Retained')
      tx.addNode('EditTestNode').title('Not applied')
      tx.addNode('EditTestNode').title('Not attempted')
    })
    expect(result).toMatchObject({
      ok: false,
      reason: 'node_creation_failed',
      failedIndex: 2
    })
    assert.isFalse(result.ok)
    assert(result.reason === 'node_creation_failed')
    expect(Object.values(result.createdNodes)).toHaveLength(1)
    expect(document.queryNodes().map((node) => node.title)).toContain(
      'Retained'
    )
    expect(document.queryNodes()).toHaveLength(3)
    expect(tracker.undoQueue).toHaveLength(1)
  })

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
