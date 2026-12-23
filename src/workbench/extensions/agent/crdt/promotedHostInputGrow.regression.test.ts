import { applyOps, mint, project } from '@comfyorg/comfy-multi-player'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { withGraphIntentSource } from '@comfyorg/graph-state/graphIntents'
import { LGraph, LGraphNode, LiteGraph } from '@comfyorg/litegraph/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { z } from 'zod'

import { readDocPromotedWidgets } from './agentSubgraphDefinitions'
import { attachDocOpMinter } from './docOpMinter'
import type { DocOpMinter } from './docOpMinter'
import type { GraphOperation } from './graphOperations'
import { readDocSlotNames, readDocWidgetValue } from './liveGraphApplier'
import { mintWireOps } from './opEnvelope'

vi.mock(import('@comfyorg/telemetry/reportError'))

class WidgetInputNode extends LGraphNode {
  constructor() {
    super('widget-input')
    const input = this.addInput('value', 'NUMBER')
    input.widget = { name: 'value' }
    this.addWidget('number', 'value', 1, () => {})
  }
}

class NumberSource extends LGraphNode {
  constructor() {
    super('number-source')
    this.addOutput('value', 'NUMBER')
  }
}

const CATALOG: WidgetCatalog = {
  types: {
    'widget-input': { widget_order: ['value'] },
    'number-source': { widget_order: [] },
  },
}

const zDocInputs = z.array(
  z.object({ name: z.string(), link: z.number().nullable() }).passthrough(),
)

beforeEach(() => {
  LiteGraph.registerNodeType('widget-input', WidgetInputNode)
  LiteGraph.registerNodeType('number-source', NumberSource)
})

describe('a hand-wired link into a subgraph host input the document lacks', () => {
  let minter: DocOpMinter | undefined

  afterEach(() => minter?.detach())

  function bench() {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [
        { name: 'steps', type: 'NUMBER' },
        { name: 'extra', type: 'NUMBER' },
      ],
    })
    graph.subgraphs.set(subgraph.id, subgraph)
    const interior = LiteGraph.createNode('widget-input')
    assert.exists(interior)
    interior.id = toNodeId(7)
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(interior.inputs[0], interior)

    let source: LGraphNode | undefined
    const host = createTestSubgraphNode(subgraph, { id: 2 })
    withGraphIntentSource('load', () => {
      source = LiteGraph.createNode('number-source') ?? undefined
      assert.exists(source)
      graph.add(source)
      graph.add(host)
    })
    assert.exists(source)
    expect(host.inputs.map((input) => input.name)).toEqual(['extra', 'steps'])

    const saved = JSON.parse(JSON.stringify(graph.serialize())) as WorkflowJSON
    const workflow: WorkflowJSON = {
      ...saved,
      nodes: saved.nodes.map((node) =>
        String(node.id) === String(host.id) ? { ...node, inputs: [] } : node,
      ),
    }
    const doc = mint(workflow, CATALOG)
    onTestFinished(() => doc.destroy())

    const unsent: GraphOperation[] = []
    minter = attachDocOpMinter({
      isEnabled: () => true,
      isDocBound: () => true,
      isBoundWorkflow: () => true,
      enqueue: (operations) => unsent.push(...operations),
      getGraph: () => graph,
      boundRootGraphId: () => toRootGraphId(graph.id),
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

    let version = 1
    function echo() {
      const baseVersion = ++version
      const ops = unsent
        .splice(0)
        .flatMap((operation) =>
          mintWireOps([operation], { actor: 'human:user:tab', baseVersion }),
        )
      return applyOps(doc, ops, CATALOG).outcomes.map(({ outcome }) => outcome)
    }

    function docHostInputs() {
      const node = project(doc, CATALOG).nodes.find(
        (candidate) => String(candidate.id) === String(host.id),
      )
      assert.exists(node)
      return zDocInputs
        .parse(node.inputs ?? [])
        .map(({ name, link }) => [name, link])
    }

    return { host, source, unsent, echo, docHostInputs }
  }

  function afterFlush(): Promise<void> {
    return new Promise((resolve) => queueMicrotask(resolve))
  }

  function reportedErrorTypes(): string[] {
    return vi.mocked(reportError).mock.calls.map(([, meta]) => meta.errorType)
  }

  it.for([
    { input: 'steps', slot: 1, widget: { widget: 'steps' } },
    { input: 'extra', slot: 0, widget: {} },
  ])(
    'grows the declared $input input by name instead of dropping the link',
    async ({ input, slot, widget }) => {
      const { host, source, unsent, echo, docHostInputs } = bench()
      const link = source.connect(0, host, slot)
      assert.exists(link)
      await afterFlush()

      expect(unsent).toHaveLength(1)
      expect(unsent[0]).toMatchObject({
        op: 'connect',
        link_id: link.id,
        to_slot: null,
        grow: {
          name: input,
          type: 'NUMBER',
          ...widget,
          promoted: true,
        },
      })
      expect(echo()).toEqual(['applied'])
      expect(docHostInputs()).toEqual([[input, link.id]])
      expect(reportedErrorTypes()).not.toContain(
        'agent_crdt_link_slot_not_in_doc',
      )
    },
  )

  it('keeps a link to an input declared only in the live definition local', async () => {
    const { host, source, unsent, docHostInputs } = bench()
    host.subgraph.addInput('local_only', 'NUMBER')
    const slot = host.inputs.findIndex(({ name }) => name === 'local_only')
    expect(slot).toBeGreaterThanOrEqual(0)

    assert.exists(source.connect(0, host, slot))
    await afterFlush()

    expect(unsent).toEqual([])
    expect(docHostInputs()).toEqual([])
    expect(reportedErrorTypes()).toContain('agent_crdt_link_slot_not_in_doc')
  })

  it('addresses a later disconnect by the grown name', async () => {
    const { host, source, unsent, echo, docHostInputs } = bench()
    source.connect(0, host, 0)
    await afterFlush()
    expect(unsent).toHaveLength(1)

    host.disconnectInput(0)
    await afterFlush()
    expect(unsent).toHaveLength(1)

    expect(echo()).toEqual(['applied'])
    await vi.waitFor(() => expect(unsent).toHaveLength(1))
    expect(unsent).toMatchObject([{ op: 'disconnect', to_slot: 0 }])
    expect(echo()).toEqual(['applied'])
    expect(docHostInputs()).toEqual([['extra', null]])
    expect(reportedErrorTypes()).toEqual([])
  })
})
