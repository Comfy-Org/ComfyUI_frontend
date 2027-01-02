import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EffectScope, shallowRef } from 'vue'

import {
  emitGraphIntent,
  withGraphIntentSource,
} from '@/lib/litegraph/src/graphIntents'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { emitGraphRestored } from '@/scripts/graphRestore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import type { AgentPanelOpMinterInputs } from './agentPageOpMinter'
import {
  destroyAgentPageOpMinters,
  retainDocOpMinterForPage,
} from './agentPageOpMinter'
import { workflowsHoldingNode } from './composables/agent/useAgentWorkflowContext'
import type { AgentDocFrameTransport } from './crdt/agentDocFrameTransport'
import type { GraphOperation } from './crdt/graphOperations'
import type { AgentFollowerSession } from './crdt/useAgentCrdtFollower'

const VISIBLE_WORKFLOW_ID = 'visible-workflow'

let held = shallowRef<AgentFollowerSession | null>(null)

vi.mock(import('./crdt/useAgentCrdtFollower'), () => ({
  retainedAgentFollowerSessionRef: () => held,
}))

class TestSource extends LGraphNode {
  constructor() {
    super('Test Source')
    this.addWidget('number', 'steps', 20, () => {})
    this.addOutput('image', 'IMAGE')
    this.serialize_widgets = true
  }
}

function afterFlush(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve))
}

function fakeSession(
  sink: GraphOperation[],
  waitingEditWorkflowIds = shallowRef<ReadonlySet<string>>(new Set()),
): AgentFollowerSession {
  return fromPartial<AgentFollowerSession>({
    status: shallowRef({ connected: true }),
    waitingEditWorkflowIds,
    subscriptionSent: () => true,
    enqueueHumanOperations: (operations: GraphOperation[]) =>
      sink.push(...operations),
    noteUnboundLocalIntent: () => {},
    docInputNames: () => null,
    docWidgetValue: () => undefined,
    docPromotedWidgets: () => null,
    docStoresWidgetsOpaquely: () => false,
    mayWritePromotedHost: () => true,
    isPreMintBinding: () => false,
    docHasSubgraphDefinition: () => false,
    notifyWidgetWriteRefused: () => {},
  })
}

describe('retainDocOpMinterForPage', () => {
  const transport = fromPartial<AgentDocFrameTransport>({})
  let graph: LGraph
  let rootGraphId: RootGraphId
  let boundWorkflow: ComfyWorkflow
  let minted: GraphOperation[]
  let unboundVisibleIntents: string[]

  function panelInputs(
    overrides: Partial<AgentPanelOpMinterInputs> = {},
  ): AgentPanelOpMinterInputs {
    return {
      isEnabled: () => true,
      isTargetActive: () => true,
      getGraph: () => graph,
      isBoundWorkflow: (workflow) => workflow === boundWorkflow,
      boundRootGraphId: () => rootGraphId,
      visibleWorkflowIdFor: () => VISIBLE_WORKFLOW_ID,
      ...overrides,
    }
  }

  beforeEach(() => {
    held = shallowRef<AgentFollowerSession | null>(null)
    LiteGraph.registerNodeType('TestSource', TestSource)
    graph = new LGraph()
    rootGraphId = toRootGraphId(graph.id)
    boundWorkflow = fromPartial<ComfyWorkflow>({ path: 'workflows/bound.json' })
    minted = []
    unboundVisibleIntents = []
    held.value = fakeSession(minted)
  })

  afterEach(() => {
    destroyAgentPageOpMinters()
  })

  it('mints an edit made after the panel released its follower lease', async () => {
    retainDocOpMinterForPage(transport, panelInputs())

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted.map((operation) => operation.op)).toEqual(['add_node'])
  })

  it('sends interior creates and links routed through the sole host', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    const source = new TestSource()
    const target = new TestSource()
    target.addInput('image', 'IMAGE')
    withGraphIntentSource('load', () => {
      graph.add(createTestSubgraphNode(subgraph))
      subgraph.add(source)
      subgraph.add(target)
    })
    held.value = {
      ...fakeSession(minted),
      docAddsInteriorThroughHost: () => true,
      docRoutesInteriorThroughHost: () => true,
      docInteriorInputNames: () => ['image'],
      docFeedsInteriorInputFromIo: () => false,
      unechoedInteriorAdd: () => false,
    }
    retainDocOpMinterForPage(transport, panelInputs())

    subgraph.add(new TestSource())
    source.connect(0, target, 0)
    await afterFlush()
    await afterFlush()

    const host = graph.nodes.find((node) => node.isSubgraphNode())
    expect(
      minted.map((operation) => ({
        op: operation.op,
        path: 'path' in operation ? operation.path : undefined,
      })),
    ).toEqual([
      { op: 'add_node', path: [String(host?.id)] },
      { op: 'connect', path: [String(host?.id)] },
    ])
    const reported = vi
      .mocked(reportError)
      .mock.calls.map(([, options]) => options.errorType)
    expect(reported).not.toContain(
      'agent_crdt_unrepresentable_subgraph_node_create',
    )
    expect(reported).not.toContain(
      'agent_crdt_unrepresentable_subgraph_connect',
    )
  })

  it('mints an interior widget write from the bound tab with its path while another tab is on the canvas', async () => {
    const boundGraph = new LGraph()
    rootGraphId = toRootGraphId(boundGraph.id)
    const subgraph = createTestSubgraph({ rootGraph: boundGraph })
    boundGraph.subgraphs.set(subgraph.id, subgraph)
    const host = createTestSubgraphNode(subgraph)
    const interior = new TestSource()
    withGraphIntentSource('load', () => {
      subgraph.add(interior)
      boundGraph.add(host)
    })
    retainDocOpMinterForPage(
      transport,
      panelInputs({ boundGraph: () => boundGraph }),
    )

    emitGraphIntent({
      type: 'set_widget',
      graphId: boundGraph.id,
      nodeId: interior.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: interior.id,
        widget: 'steps',
        value: 21,
        path: [String(host.id), String(interior.id)],
        inner_widget: 'steps',
      },
    ])
  })

  function tab(path: string, root: LGraph): ComfyWorkflow {
    return fromPartial<ComfyWorkflow>({ path, graph: root })
  }

  function openTabs(...tabs: ComfyWorkflow[]) {
    return {
      openWorkflowsHoldingNode: (graphId: string, nodeId: NodeId) =>
        workflowsHoldingNode(tabs, graphId, nodeId),
    }
  }

  function reportedGraphIds(): unknown[] {
    return vi
      .mocked(reportError)
      .mock.calls.map(([, options]) => options.context?.graphId)
  }

  function subgraphNode(root: LGraph, definitionId?: string) {
    const subgraph = createTestSubgraph({ rootGraph: root })
    const id = definitionId ?? subgraph.id
    root.subgraphs.set(id, subgraph)
    const node = new TestSource()
    withGraphIntentSource('load', () => subgraph.add(node))
    useWidgetValueStore().registerWidget(widgetId(id, node.id, 'steps'), {
      name: 'steps',
      type: 'number',
      value: 20,
      options: {},
      serialize: true,
    })
    return { graphId: id, node }
  }

  function writeSteps(graphId: string, nodeId: NodeId) {
    emitGraphIntent({
      type: 'set_widget',
      graphId,
      nodeId,
      name: 'steps',
      value: 21,
      previous: 20,
    })
  }

  it('drops a widget write from a background tab, but reports one from no open tab', async () => {
    const backgroundGraph = new LGraph()
    const hidden = new TestSource()
    backgroundGraph.add(hidden)
    const unknownGraph = new LGraph()
    const orphan = new TestSource()
    unknownGraph.add(orphan)
    retainDocOpMinterForPage(
      transport,
      panelInputs(
        openTabs(
          tab('workflows/background.json', backgroundGraph),
          tab('workflows/visible.json', graph),
        ),
      ),
    )

    hidden.widgets![0].value = 21
    orphan.widgets![0].value = 22
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedGraphIds()).toEqual([unknownGraph.id])
  })

  it('drops a root-keyed widget write from inside a background tab subgraph', async () => {
    const backgroundGraph = new LGraph()
    const subgraph = createTestSubgraph({ rootGraph: backgroundGraph })
    backgroundGraph.add(createTestSubgraphNode(subgraph))
    const interior = new TestSource()
    interior.id = toNodeId(99)
    withGraphIntentSource('load', () => subgraph.add(interior))
    retainDocOpMinterForPage(
      transport,
      panelInputs(
        openTabs(
          tab('workflows/background.json', backgroundGraph),
          tab('workflows/visible.json', graph),
        ),
      ),
    )

    interior.widgets![0].value = 21
    await afterFlush()

    expect(backgroundGraph.getNodeById(interior.id)).toBeNull()
    expect(minted).toEqual([])
    expect(reportedGraphIds()).toEqual([])
  })

  it('reports a late write in the bound workflow subgraph after the canvas switched tabs', async () => {
    const boundGraph = new LGraph()
    rootGraphId = toRootGraphId(boundGraph.id)
    boundWorkflow = tab('workflows/bound.json', boundGraph)
    const { graphId, node } = subgraphNode(boundGraph)
    retainDocOpMinterForPage(
      transport,
      panelInputs(
        openTabs(boundWorkflow, tab('workflows/visible.json', graph)),
      ),
    )

    writeSteps(graphId, node.id)
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedGraphIds()).toEqual([graphId])
  })

  it('reports a write whose subgraph id a background tab shares with the bound workflow', async () => {
    const boundGraph = new LGraph()
    rootGraphId = toRootGraphId(boundGraph.id)
    boundWorkflow = tab('workflows/bound.json', boundGraph)
    const { graphId, node } = subgraphNode(boundGraph)
    const copyGraph = new LGraph()
    const copied = new TestSource()
    const copy = createTestSubgraph({ rootGraph: copyGraph })
    copyGraph.subgraphs.set(graphId, copy)
    withGraphIntentSource('load', () => copy.add(copied))
    expect(copied.id).toBe(node.id)
    retainDocOpMinterForPage(
      transport,
      panelInputs(
        openTabs(
          tab('workflows/copy.json', copyGraph),
          boundWorkflow,
          tab('workflows/visible.json', graph),
        ),
      ),
    )

    writeSteps(graphId, node.id)
    await afterFlush()

    expect(reportedGraphIds()).toEqual([graphId])
  })

  it('reports an unresolved write on the visible graph even when a background tab holds the node', async () => {
    const { graphId, node } = subgraphNode(new LGraph())
    const visibleDefinition = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(graphId, visibleDefinition)
    const backgroundGraph = node.graph!.rootGraph
    retainDocOpMinterForPage(
      transport,
      panelInputs(
        openTabs(
          tab('workflows/background.json', backgroundGraph),
          tab('workflows/visible.json', graph),
        ),
      ),
    )

    writeSteps(graphId, node.id)
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedGraphIds()).toEqual([graphId])
  })

  it('resolves the page-held session per call, so a rebind redirects the mint', async () => {
    retainDocOpMinterForPage(transport, panelInputs())
    const rebound: GraphOperation[] = []
    held.value = fakeSession(rebound)

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
    expect(rebound.map((operation) => operation.op)).toEqual(['add_node'])
  })

  it('keeps reporting waiting edits from the page-held session after the panel answers change', async () => {
    const waiting = shallowRef<ReadonlySet<string>>(new Set())
    held.value = fakeSession(minted, waiting)
    const firstPanel: string[][] = []
    const remountedPanel: string[][] = []
    const tabPathForWorkflow = (workflowId: string) =>
      `workflows/${workflowId}.json`
    retainDocOpMinterForPage(
      transport,
      panelInputs({
        tabPathForWorkflow,
        showWaitingEdits: (paths) => firstPanel.push([...paths]),
      }),
    )
    expect(firstPanel).toEqual([[]])

    retainDocOpMinterForPage(
      transport,
      panelInputs({
        tabPathForWorkflow,
        showWaitingEdits: (paths) => remountedPanel.push([...paths]),
      }),
    )
    waiting.value = new Set([VISIBLE_WORKFLOW_ID])
    await afterFlush()

    expect(firstPanel).toEqual([[]])
    expect(remountedPanel).toEqual([[`workflows/${VISIBLE_WORKFLOW_ID}.json`]])

    held.value = null
    await afterFlush()
    expect(remountedPanel.at(-1)).toEqual([])
  })

  it('moves the waiting mark when a waiting workflow is rebound to another tab', async () => {
    const waiting = shallowRef<ReadonlySet<string>>(
      new Set([VISIBLE_WORKFLOW_ID]),
    )
    held.value = fakeSession(minted, waiting)
    const boundPath = shallowRef<string | undefined>('workflows/old.json')
    const shown: string[][] = []
    retainDocOpMinterForPage(
      transport,
      panelInputs({
        tabPathForWorkflow: () => boundPath.value,
        showWaitingEdits: (paths) => shown.push([...paths]),
      }),
    )
    expect(shown).toEqual([['workflows/old.json']])

    boundPath.value = 'workflows/renamed.json'
    await afterFlush()
    expect(shown.at(-1)).toEqual(['workflows/renamed.json'])

    boundPath.value = 'workflows/line\nbreak.json'
    await afterFlush()
    expect(shown.at(-1)).toEqual(['workflows/line\nbreak.json'])

    boundPath.value = undefined
    await afterFlush()
    expect(shown.at(-1)).toEqual([])
  })

  it('attaches one producer across a remount rather than a second', async () => {
    retainDocOpMinterForPage(transport, panelInputs())
    retainDocOpMinterForPage(transport, panelInputs())
    retainDocOpMinterForPage(transport, panelInputs())

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted.map((operation) => operation.op)).toEqual(['add_node'])
  })

  it('installs the remounted panel answers rather than the stale ones', async () => {
    retainDocOpMinterForPage(transport, panelInputs())
    retainDocOpMinterForPage(transport, panelInputs({ isEnabled: () => false }))

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('holds the edit as unbound local intent while the document is not subscribed', async () => {
    const noted: string[] = []
    held.value = fromPartial<AgentFollowerSession>({
      status: shallowRef({ connected: false }),
      waitingEditWorkflowIds: shallowRef(new Set()),
      subscriptionSent: () => false,
      noteUnboundLocalIntent: () => noted.push('noted'),
      docInputNames: () => null,
      docWidgetValue: () => undefined,
      docPromotedWidgets: () => null,
      docStoresWidgetsOpaquely: () => false,
      mayWritePromotedHost: () => true,
      isPreMintBinding: () => false,
      docHasSubgraphDefinition: () => false,
    })
    retainDocOpMinterForPage(transport, panelInputs())

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
    expect(noted).not.toEqual([])
  })

  it('delivers a held restore when the page session reconnects without a panel', async () => {
    const status = shallowRef({ connected: false })
    let subscribed = false
    held.value = fromPartial<AgentFollowerSession>({
      status,
      waitingEditWorkflowIds: shallowRef(new Set()),
      subscriptionSent: () => subscribed,
      enqueueHumanOperations: (operations: GraphOperation[]) =>
        minted.push(...operations),
      noteUnboundLocalIntent: () => {},
      docInputNames: () => null,
      docWidgetValue: () => undefined,
      docPromotedWidgets: () => null,
      docStoresWidgetsOpaquely: () => false,
      mayWritePromotedHost: () => true,
      isPreMintBinding: () => false,
      docHasSubgraphDefinition: () => false,
      notifyWidgetWriteRefused: () => {},
    })
    retainDocOpMinterForPage(transport, panelInputs())
    const removed = new TestSource()
    graph.add(removed)
    await afterFlush()
    minted = []
    const previous = structuredClone(graph.serialize()) as ComfyWorkflowJSON

    graph.remove(removed)
    emitGraphRestored({
      workflow: boundWorkflow,
      graph,
      previous,
      next: structuredClone(graph.serialize()) as ComfyWorkflowJSON,
    })
    await afterFlush()
    expect(minted).toEqual([])

    subscribed = true
    status.value = { connected: true }
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([
      { op: 'delete_node', node_id: removed.id, removed_links: [] },
    ])
  })

  it('survives the page holding no session at all', async () => {
    held.value = null
    retainDocOpMinterForPage(transport, panelInputs())

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('routes an unbound visible edit to the page session, not the panel', async () => {
    const noted: string[] = []
    held.value = fromPartial<AgentFollowerSession>({
      status: shallowRef({ connected: true }),
      waitingEditWorkflowIds: shallowRef(new Set()),
      subscriptionSent: () => true,
      noteUnboundLocalIntent: (target?: string) => noted.push(String(target)),
      docInputNames: () => null,
      docWidgetValue: () => undefined,
      docPromotedWidgets: () => null,
      docStoresWidgetsOpaquely: () => false,
      mayWritePromotedHost: () => true,
      isPreMintBinding: () => false,
      docHasSubgraphDefinition: () => false,
    })
    retainDocOpMinterForPage(
      transport,
      panelInputs({
        boundRootGraphId: () => toRootGraphId('some-other-root-graph'),
        visibleWorkflowIdFor: (rootGraph) =>
          unboundVisibleIntents.push(rootGraph.id) ? VISIBLE_WORKFLOW_ID : null,
      }),
    )

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
    expect(unboundVisibleIntents).toEqual([graph.id])
    expect(noted).toEqual([VISIBLE_WORKFLOW_ID])
  })

  it('reports the edit rather than dropping it when the claim goes before flush', async () => {
    retainDocOpMinterForPage(transport, panelInputs())

    graph.add(new TestSource())
    held.value = null
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'failure_syncing_agent_edit_undeliverable',
      }),
      expect.objectContaining({
        tags: expect.objectContaining({ code: 'no_page_session' }),
      }),
    )
  })

  it('stops minting once the page session is torn down', async () => {
    retainDocOpMinterForPage(transport, panelInputs())
    destroyAgentPageOpMinters()

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('re-attaches after a teardown, so a second page session mints again', async () => {
    retainDocOpMinterForPage(transport, panelInputs())
    destroyAgentPageOpMinters()
    retainDocOpMinterForPage(transport, panelInputs())

    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted.map((operation) => operation.op)).toEqual(['add_node'])
  })

  it('still detaches the producer when its scope disposal throws', async () => {
    retainDocOpMinterForPage(transport, panelInputs())
    vi.spyOn(EffectScope.prototype, 'stop').mockImplementationOnce(() => {
      throw new Error('scope stop failed')
    })

    destroyAgentPageOpMinters()
    graph.add(new TestSource())
    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'scope stop failed' }),
      expect.objectContaining({
        errorType: 'failure_detaching_agent_page_op_minter',
        tags: { step: 'scope' },
      }),
    )
  })

  it('exposes no way for a panel close to stop the producer', () => {
    const handle = retainDocOpMinterForPage(transport, panelInputs())

    expect('detach' in handle).toBe(false)
  })
})
