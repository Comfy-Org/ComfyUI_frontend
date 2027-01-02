import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { serializeNodeId, toNodeId } from '@comfyorg/graph-model/nodeId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import type {
  ClipboardItems,
  ExportedSubgraph,
  ISerialisedNode,
} from '@comfyorg/graph-model/serialisation'
import {
  assert,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import {
  CANVAS_CLIPBOARD_ID_KEY,
  CANVAS_CLIPBOARD_KEY,
  readClipboardStorage,
} from '@/core/graph/clipboard/clipboardStorage'
import { flushProxyWidgetMigration } from '@/core/graph/subgraph/migration/proxyWidgetMigration'
import { autoExposeKnownPreviewNodes } from '@/core/graph/subgraph/promotionUtils'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
  createUuidv4,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'
import { useRerouteStore } from '@/stores/rerouteStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

vi.mock(import('@/services/litegraphService'))
const telemetryMocks = vi.hoisted(() => ({ reportError: vi.fn() }))
vi.mock(import('@comfyorg/telemetry/reportError'), () => telemetryMocks)

function createSerializedNode(
  id: number,
  type: string,
  proxyWidgets?: Array<[string, string]>,
): ISerialisedNode {
  return {
    id,
    type,
    pos: [0, 0],
    size: [140, 80],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [],
    properties: proxyWidgets ? { proxyWidgets } : {},
  }
}

describe('clipboard ID allocation', () => {
  it('wraps at the safe-integer boundary without mutating clipboard data', () => {
    const nodeType = 'test/clipboard-id-wrap'
    registerClipboardNodeType(nodeType)
    const rootGraph = new LGraph()
    rootGraph.state.lastNodeId = Number.MAX_SAFE_INTEGER
    rootGraph.state.lastGroupId = Number.MAX_SAFE_INTEGER
    rootGraph.state.lastLinkId = toLinkId(Number.MAX_SAFE_INTEGER)
    rootGraph.state.lastRerouteId = toRerouteId(Number.MAX_SAFE_INTEGER)
    const canvas = createCanvas(rootGraph)
    const parsed: ClipboardItems = {
      nodes: [
        createSerializedNode(7, nodeType),
        createSerializedNode(8, nodeType),
      ],
      groups: [{ id: 7, title: 'Group', bounding: [0, 0, 100, 100] }],
      links: [
        {
          id: 7,
          origin_id: 7,
          origin_slot: 0,
          target_id: 8,
          target_slot: 0,
          type: '*',
          parentId: 7,
        },
      ],
      reroutes: [{ id: 7, pos: [0, 0], linkIds: [7] }],
    }
    const original = structuredClone(parsed)

    const result = canvas._deserializeItems(parsed, {})

    expect(parsed).toEqual(original)
    expect(result?.created).toHaveLength(4)
    expect(rootGraph.nodes.map((node) => node.id)).toEqual([
      toNodeId(1),
      toNodeId(2),
    ])
    expect(rootGraph.groups[0].id).toBe(1)
    expect([...rootGraph.links.keys()]).toEqual([toLinkId(1)])
    expect([...rootGraph.reroutes.keys()]).toEqual([toRerouteId(1)])
  })

  it('emits one complete canvas change pair for public paste', () => {
    const nodeType = 'test/clipboard-change-hooks'
    registerClipboardNodeType(nodeType)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const before = vi.spyOn(canvas, 'emitBeforeChange')
    const after = vi.spyOn(canvas, 'emitAfterChange')
    localStorage.setItem(
      'litegrapheditor_clipboard',
      JSON.stringify({ nodes: [createSerializedNode(1, nodeType)] }),
    )
    onTestFinished(() => localStorage.removeItem('litegrapheditor_clipboard'))

    canvas.pasteFromClipboard()

    expect(before).toHaveBeenCalledOnce()
    expect(after).toHaveBeenCalledOnce()
  })

  it('computes the execution order once per paste, after the pasted links exist', () => {
    const nodeType = 'test/clipboard-execution-order'
    registerClipboardNodeType(nodeType)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const chainNode = (id: number): ISerialisedNode => ({
      ...createSerializedNode(id, nodeType),
      inputs: [{ name: 'input', type: '*', link: null }],
      outputs: [{ name: 'output', type: '*', links: null }],
    })
    const link = (id: number, origin: number, target: number) => ({
      id,
      origin_id: origin,
      origin_slot: 0,
      target_id: target,
      target_slot: 0,
      type: '*',
    })
    const downstreamFirst: ClipboardItems = {
      nodes: [chainNode(9), chainNode(8), chainNode(7)],
      links: [link(1, 7, 8), link(2, 8, 9)],
    }
    const computeOrder = vi.spyOn(rootGraph, 'computeExecutionOrder')

    const result = canvas._deserializeItems(downstreamFirst, {})

    expect(computeOrder).toHaveBeenCalledOnce()
    expect(rootGraph.links.size).toBe(2)
    const pasted = (id: number) => result?.nodes.get(id)
    expect(rootGraph._nodes_in_order).toEqual([pasted(7), pasted(8), pasted(9)])
  })

  it('broadcasts from an add callback to the nodes pasted so far', () => {
    const nodeType = 'test/clipboard-add-broadcast'
    registerClipboardNodeType(nodeType)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const received: LGraphNode['id'][][] = []
    rootGraph.onNodeAdded = (added) => {
      const batch: LGraphNode['id'][] = []
      received.push(batch)
      for (const node of rootGraph.nodes)
        node.onAction = () => void batch.push(node.id)
      rootGraph.sendEventToAllNodes('onAction', ['added', { id: added.id }])
    }

    const result = canvas._deserializeItems(
      {
        nodes: [
          createSerializedNode(1, nodeType),
          createSerializedNode(2, nodeType),
        ],
      },
      {},
    )

    const first = result?.nodes.get(1)?.id
    const second = result?.nodes.get(2)?.id
    expect(received).toEqual([[first], [first, second]])
  })

  it('broadcasts once to a pasted node whose onAdded rebuilds the order', () => {
    const nodeType = 'test/clipboard-add-rebuild'
    const onAction = vi.fn()
    class OrderRebuildingNode extends LGraphNode {
      override onAdded(graph: LGraph) {
        this.onAction = onAction
        graph.updateExecutionOrder()
      }
    }
    LiteGraph.registerNodeType(nodeType, OrderRebuildingNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    rootGraph.onNodeAdded = () =>
      rootGraph.sendEventToAllNodes('onAction', ['added', {}])

    canvas._deserializeItems({ nodes: [createSerializedNode(1, nodeType)] }, {})

    expect(onAction).toHaveBeenCalledOnce()
  })

  it('does not broadcast to a pasted node that removes itself in onAdded', () => {
    const nodeType = 'test/clipboard-add-self-removal'
    const onAction = vi.fn()
    class SelfRemovingNode extends LGraphNode {
      override onAdded(graph: LGraph) {
        this.onAction = onAction
        graph.remove(this)
      }
    }
    LiteGraph.registerNodeType(nodeType, SelfRemovingNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    vi.spyOn(canvas, 'checkPanels').mockReturnValue()
    rootGraph.onNodeAdded = () =>
      rootGraph.sendEventToAllNodes('onAction', ['added', {}])

    canvas._deserializeItems({ nodes: [createSerializedNode(1, nodeType)] }, {})

    expect(onAction).not.toHaveBeenCalled()
  })

  it('preserves advisory model properties through a cached copy and paste', () => {
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    onTestFinished(() => {
      localStorage.removeItem(CANVAS_CLIPBOARD_KEY)
      localStorage.removeItem(CANVAS_CLIPBOARD_ID_KEY)
    })
    const node = createTestNode(rootGraph)
    node.properties.models = [{ name: 'local-model.safetensors' }]
    canvas.copyToClipboard([node])

    canvas.pasteFromClipboard()

    expect(rootGraph.nodes.map((pasted) => pasted.properties.models)).toEqual([
      [{ name: 'local-model.safetensors' }],
      [{ name: 'local-model.safetensors' }],
    ])
  })

  it('clones extension values that structuredClone cannot clone', () => {
    const nodeType = 'test/clipboard-function-property'
    registerClipboardNodeType(nodeType)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const extensionCallback = () => 'extension value'
    const node = createSerializedNode(1, nodeType)
    node.properties = { extensionCallback }

    const result = canvas._deserializeItems({ nodes: [node] }, {})

    const pasted = [...(result?.nodes.values() ?? [])][0]
    expect(pasted).toBeDefined()
    expect(pasted.properties.extensionCallback).toBe(extensionCallback)
    expect(node.id).toBe(1)
  })

  it('rolls back every created item when paste throws part-way through', () => {
    const workingType = 'test/clipboard-rollback-working'
    const throwingType = 'test/clipboard-rollback-throwing'
    class ProtectedClipboardNode extends LGraphNode {
      override configure(info: ISerialisedNode): void {
        super.configure(info)
        this.ignore_remove = true
      }
    }
    class ThrowingClipboardNode extends LGraphNode {
      override configure(info: ISerialisedNode): void {
        super.configure(info)
        throw new Error('configure failed')
      }
    }
    LiteGraph.registerNodeType(workingType, ProtectedClipboardNode)
    LiteGraph.registerNodeType(throwingType, ThrowingClipboardNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)

    expect(() =>
      canvas._deserializeItems(
        {
          groups: [{ id: 1, title: 'Group', bounding: [0, 0, 100, 100] }],
          nodes: [
            createSerializedNode(1, workingType),
            createSerializedNode(2, throwingType),
          ],
        },
        {},
      ),
    ).toThrow('configure failed')
    expect(rootGraph.nodes).toEqual([])
    expect(rootGraph.groups).toEqual([])
  })

  it('rolls back a node inserted before its onAdded callback throws', () => {
    const nodeType = 'test/clipboard-rollback-on-added'
    let callbackRan = false
    class ThrowingOnAddedNode extends LGraphNode {
      override onAdded(): void {
        callbackRan = true
        throw new Error('onAdded failed')
      }
    }
    LiteGraph.registerNodeType(nodeType, ThrowingOnAddedNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)

    expect(() =>
      canvas._deserializeItems(
        { nodes: [createSerializedNode(1, nodeType)] },
        {},
      ),
    ).toThrow('onAdded failed')
    expect(callbackRan).toBe(true)
    expect(rootGraph.nodes).toEqual([])
  })

  it('releases registered subgraphs after partial configuration', () => {
    const nodeType = 'test/subgraph-partial-configuration'
    let removalRan = false
    class PartiallyConfiguredNode extends LGraphNode {
      override configure(info: ISerialisedNode): void {
        super.configure(info)
        throw new Error('subgraph configure failed')
      }

      override onRemoved(): void {
        removalRan = true
      }
    }
    LiteGraph.registerNodeType(nodeType, PartiallyConfiguredNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const subgraph = createClipboardSubgraph(createUuidv4())
    subgraph.nodes = [createSerializedNode(1, nodeType)]

    expect(() =>
      canvas._deserializeItems({ subgraphs: [subgraph] }, {}),
    ).toThrow('subgraph configure failed')
    expect(removalRan).toBe(true)
    expect(rootGraph.subgraphs.size).toBe(0)
  })

  it('retains configuration and rollback failures', () => {
    const nodeType = 'test/subgraph-failed-rollback'
    const configurationError = new Error('subgraph configure failed')
    const rollbackError = new Error('subgraph rollback failed')
    class FailedRollbackNode extends LGraphNode {
      override configure(info: ISerialisedNode): void {
        super.configure(info)
        throw configurationError
      }

      override onRemoved(): void {
        throw rollbackError
      }
    }
    LiteGraph.registerNodeType(nodeType, FailedRollbackNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const subgraph = createClipboardSubgraph(createUuidv4())
    subgraph.nodes = [createSerializedNode(1, nodeType)]

    let thrown: unknown
    try {
      canvas._deserializeItems({ subgraphs: [subgraph] }, {})
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AggregateError)
    if (!(thrown instanceof AggregateError)) return
    expect(thrown.cause).toBe(configurationError)
    expect(thrown.errors).toEqual([configurationError, rollbackError])
    expect(rootGraph.subgraphs.size).toBe(0)
  })

  it('rolls back nodes, links, and reroutes after a late lifecycle failure', () => {
    const nodeType = 'test/clipboard-rollback-late'
    let topologyExisted = false
    class ThrowingConfiguredNode extends LGraphNode {
      override onGraphConfigured(): void {
        topologyExisted =
          this.graph?.links.size === 1 && this.graph.reroutes.size === 1
        throw new Error('graph configured failed')
      }

      override onRemoved(): void {
        throw new Error('node removal failed')
      }
    }
    LiteGraph.registerNodeType(nodeType, ThrowingConfiguredNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const selected = createTestNode(rootGraph)
    canvas.selectItems([selected])
    const origin = createSerializedNode(1, nodeType)
    const target = createSerializedNode(2, nodeType)
    origin.outputs = [{ name: 'output', type: '*', links: [1] }]
    target.inputs = [{ name: 'input', type: '*', link: 1 }]

    expect(() =>
      canvas._deserializeItems(
        {
          nodes: [origin, target],
          links: [
            {
              id: 1,
              origin_id: 1,
              origin_slot: 0,
              target_id: 2,
              target_slot: 0,
              type: '*',
              parentId: 1,
            },
          ],
          reroutes: [{ id: 1, pos: [20, 20], linkIds: [1] }],
        },
        {},
      ),
    ).toThrow('graph configured failed')
    expect(topologyExisted).toBe(true)
    expect(rootGraph.nodes).toEqual([selected])
    expect([...canvas.selectedItems]).toEqual([selected])
    expect(rootGraph.links.size).toBe(0)
    expect(rootGraph.reroutes.size).toBe(0)
  })

  it('retains the paste failure when change finalization also fails', () => {
    const nodeType = 'test/clipboard-operation-and-finalization-fail'
    const operationError = new Error('node configure failed')
    const finalizationError = new Error('after change failed')
    class ThrowingConfigureNode extends LGraphNode {
      override configure(): void {
        throw operationError
      }
    }
    LiteGraph.registerNodeType(nodeType, ThrowingConfigureNode)
    const rootGraph = new LGraph()
    rootGraph.onAfterChange = () => {
      throw finalizationError
    }
    const canvas = createCanvas(rootGraph)

    let thrown: unknown
    try {
      canvas._deserializeItems(
        { nodes: [createSerializedNode(1, nodeType)] },
        {},
      )
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AggregateError)
    if (!(thrown instanceof AggregateError)) return
    expect(thrown.cause).toBe(operationError)
    expect(thrown.errors).toEqual([operationError, finalizationError])
    expect(rootGraph.nodes).toEqual([])
  })

  it('rolls back a successful paste when change finalization fails', () => {
    const nodeType = 'test/clipboard-finalization-fail'
    LiteGraph.registerNodeType(nodeType, LGraphNode)
    const rootGraph = new LGraph()
    const finalizationError = new Error('after change failed')
    rootGraph.onAfterChange = () => {
      throw finalizationError
    }
    const canvas = createCanvas(rootGraph)
    const changeEvents: Array<{ nodeCount: number; subType: string }> = []
    const emitEvent = canvas.emitEvent.bind(canvas)
    vi.spyOn(canvas, 'emitEvent').mockImplementation((detail) => {
      changeEvents.push({
        nodeCount: rootGraph.nodes.length,
        subType: detail.subType,
      })
      emitEvent(detail)
    })

    expect(() =>
      canvas._deserializeItems(
        { nodes: [createSerializedNode(1, nodeType)] },
        {},
      ),
    ).toThrow(finalizationError)
    expect(rootGraph.nodes).toEqual([])
    expect(changeEvents).toEqual([
      { nodeCount: 0, subType: 'before-change' },
      { nodeCount: 0, subType: 'after-change' },
    ])
  })

  it('retains a falsy change finalization failure after rollback', () => {
    const nodeType = 'test/clipboard-falsy-finalization-fail'
    LiteGraph.registerNodeType(nodeType, LGraphNode)
    const rootGraph = new LGraph()
    vi.spyOn(rootGraph, 'afterChange').mockImplementationOnce(() => {
      throw undefined
    })
    const canvas = createCanvas(rootGraph)
    const selected = createTestNode(rootGraph)
    canvas.selectItems([selected])

    let completed = false
    try {
      canvas._deserializeItems(
        { nodes: [createSerializedNode(1, nodeType)] },
        {},
      )
      completed = true
    } catch (error) {
      expect(error).toBeUndefined()
    }

    expect(completed).toBe(false)
    expect(rootGraph.nodes).toEqual([selected])
    expect([...canvas.selectedItems]).toEqual([selected])
  })

  it('retains a falsy paste operation failure after rollback', () => {
    const nodeType = 'test/clipboard-falsy-operation-fail'
    class ThrowingConfigureNode extends LGraphNode {
      override configure(): void {
        throw undefined
      }
    }
    LiteGraph.registerNodeType(nodeType, ThrowingConfigureNode)
    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)

    let completed = false
    try {
      canvas._deserializeItems(
        { nodes: [createSerializedNode(1, nodeType)] },
        {},
      )
      completed = true
    } catch (error) {
      expect(error).toBeUndefined()
    }

    expect(completed).toBe(false)
    expect(rootGraph.nodes).toEqual([])
  })
})

function createClipboardSubgraph(id: string): ExportedSubgraph {
  return {
    id,
    version: 1,
    revision: 0,
    state: {
      lastNodeId: 0,
      lastLinkId: 0,
      lastGroupId: 0,
      lastRerouteId: 0,
    },
    config: {},
    name: 'Pasted Subgraph',
    inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 10, 10] },
    outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 10, 10] },
    inputs: [],
    outputs: [],
    widgets: [],
    nodes: [],
    links: [],
    groups: [],
  }
}

function createCanvas(graph: LGraph): LGraphCanvas {
  const el = document.createElement('canvas')
  el.width = 800
  el.height = 600
  el.getContext = vi.fn().mockReturnValue(createMockCanvasRenderingContext2D())
  el.getBoundingClientRect = vi
    .fn()
    .mockReturnValue({ left: 0, top: 0, width: 800, height: 600 })
  return new LGraphCanvas(el, graph, { skip_render: true, skip_events: true })
}

describe('link presentation transfer across recreation flows', () => {
  it.for([
    {
      name: 'valid',
      presentation: { hidden: true, label: 'Copied' },
      expected: { hidden: true, label: 'Copied' },
    },
    { name: 'absent', presentation: undefined, expected: undefined },
  ])(
    'preserves $name presentation through clipboard copy and paste',
    ({ presentation, expected }) => {
      const rootGraph = createTestRootGraph()
      const origin = createTestNode(rootGraph, [], ['number'])
      const target = createTestNode(rootGraph, ['number'])
      const link = origin.connect(0, target, 0)
      assert.exists(link, 'Failed to connect clipboard test link')
      if (presentation) {
        useLinkPresentationStore().patch(
          graphScopeOf(rootGraph),
          link.id,
          presentation,
        )
      }
      const canvas = createCanvas(rootGraph)

      const results = canvas._deserializeItems(
        canvas._serializeItems([origin, target]),
        {},
      )
      assert.exists(results, 'Paste produced no results')
      const { links } = results

      const pasted = [...links.values()][0]
      expect(pasted).toBeDefined()
      expect(pasted.id).not.toBe(link.id)
      expect(
        useLinkPresentationStore().getPresentation(
          graphScopeOf(rootGraph),
          pasted.id,
        ),
      ).toEqual(expected)
    },
  )

  it.for([
    { presentation: { hidden: 'false', label: 1 }, expected: undefined },
    { presentation: { hidden: true, label: null }, expected: { hidden: true } },
    { presentation: { hidden: 1, label: '' }, expected: { label: '' } },
  ])(
    'ignores invalid presentation fields in clipboard JSON %#',
    ({ presentation, expected }) => {
      const rootGraph = createTestRootGraph()
      const origin = createTestNode(rootGraph, [], ['number'])
      const target = createTestNode(rootGraph, ['number'])
      const link = origin.connect(0, target, 0)
      assert.exists(link, 'Failed to connect clipboard test link')
      const canvas = createCanvas(rootGraph)
      const items = canvas._serializeItems([origin, target])
      localStorage.setItem(
        'litegrapheditor_clipboard',
        JSON.stringify({
          ...items,
          links: items.links?.map((item) => ({ ...item, ...presentation })),
        }),
      )
      onTestFinished(() => localStorage.removeItem('litegrapheditor_clipboard'))

      const results = canvas._pasteFromClipboard()
      assert.exists(results, 'Paste produced no results')
      const pasted = [...results.links.values()][0]

      expect(pasted).toBeDefined()
      expect(pasted.id).not.toBe(link.id)
      expect(
        useLinkPresentationStore().getPresentation(
          graphScopeOf(rootGraph),
          pasted.id,
        ),
      ).toEqual(expected)
    },
  )
})

function registerClipboardNodeType(type: string): void {
  class ClipboardNode extends LGraphNode {
    constructor() {
      super('Clipboard Node')
      this.addInput('input', '*')
      this.addOutput('output', '*')
    }
  }
  LiteGraph.registerNodeType(type, ClipboardNode)
}

describe('_deserializeItems paste-time migration & auto-expose', () => {
  let originalFlush: typeof LGraph.proxyWidgetMigrationFlush
  let originalAutoExpose: typeof LGraph.autoExposePreviewNodes

  beforeEach(() => {
    originalFlush = LGraph.proxyWidgetMigrationFlush
    originalAutoExpose = LGraph.autoExposePreviewNodes
  })

  afterEach(() => {
    LGraph.proxyWidgetMigrationFlush = originalFlush
    LGraph.autoExposePreviewNodes = originalAutoExpose
  })

  it('prunes pasted reroutes that no pasted link passes through', () => {
    const nodeType = 'test/clipboard-reroute-prune'
    registerClipboardNodeType(nodeType)

    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)

    const source = LiteGraph.createNode(nodeType)!
    rootGraph.add(source)
    const target = LiteGraph.createNode(nodeType)!
    rootGraph.add(target)
    const link = source.connect(0, target, 0)!
    rootGraph.createReroute([50, 50], link)

    const result = canvas._deserializeItems(
      canvas._serializeItems([...rootGraph.reroutes.values()]),
      { position: [300, 300] },
    )

    expect(result?.reroutes.size).toBe(0)
    expect(result?.created).toHaveLength(0)
    expect(rootGraph.reroutes.size).toBe(1)
  })

  it('reconnects pasted inputs when clipboard node IDs differ from link endpoint types', () => {
    const nodeType = 'test/clipboard-node-id-normalization'
    registerClipboardNodeType(nodeType)

    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)

    const source = LiteGraph.createNode(nodeType)!
    source.id = toNodeId(1)
    rootGraph.add(source)

    const target = LiteGraph.createNode(nodeType)!
    target.id = toNodeId(2)
    rootGraph.add(target)
    source.connect(0, target, 0)

    const copied = canvas._serializeItems([target])
    expect(copied.nodes?.[0]?.id).toBe(2)
    expect(copied.links?.[0]?.origin_id).toBe(1)
    expect(copied.links?.[0]?.target_id).toBe(2)

    const copiedTarget = copied.nodes?.[0]
    assert.exists(copiedTarget, 'Expected copied target node')
    copiedTarget.id = '2'

    const result = canvas._deserializeItems(copied, {
      connectInputs: true,
      position: [300, 300],
    })

    const pastedTarget = result?.nodes.get(2)
    assert.exists(pastedTarget, 'Expected pasted target node')

    const pastedInputLinkId = pastedTarget.inputs[0].link
    expect(pastedInputLinkId).not.toBeNull()

    assert(pastedInputLinkId != null, 'Expected pasted input link')

    const pastedInputLink = rootGraph.links.get(pastedInputLinkId)
    expect(pastedInputLink?.origin_id).toBe(source.id)
    expect(pastedInputLink?.target_id).toBe(pastedTarget.id)
  })

  it('keeps each pasted link on its own slot when inputs share a name', () => {
    const sourceType = 'test/clipboard-duplicate-name-source'
    registerClipboardNodeType(sourceType)
    const targetType = 'test/clipboard-duplicate-name-target'
    class DuplicateNameNode extends LGraphNode {
      constructor() {
        super('Duplicate Name Node')
        this.addInput('image', '*')
        this.addInput('image', '*')
      }
    }
    LiteGraph.registerNodeType(targetType, DuplicateNameNode)

    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const first = LiteGraph.createNode(sourceType)!
    const second = LiteGraph.createNode(sourceType)!
    const target = LiteGraph.createNode(targetType)!
    rootGraph.add(first)
    rootGraph.add(second)
    rootGraph.add(target)
    first.connect(0, target, 0)
    second.connect(0, target, 1)

    const result = canvas._deserializeItems(
      canvas._serializeItems([first, second, target]),
      { position: [300, 300] },
    )

    const pastedFirst = result?.nodes.get(serializeNodeId(first.id))
    const pastedSecond = result?.nodes.get(serializeNodeId(second.id))
    const pastedTarget = result?.nodes.get(serializeNodeId(target.id))
    expect(
      pastedTarget?.inputs.map(
        ({ link }) => link != null && rootGraph.links.get(link)?.origin_id,
      ),
    ).toEqual([pastedFirst?.id, pastedSecond?.id])
  })

  it('connects each pasted link by slot name when its node definition reordered both ends', () => {
    const type = 'test/clipboard-definition-slots'
    class DefinitionSlotsNode extends LGraphNode {
      constructor() {
        super('Definition Slots Node')
        this.addInput('first', '*')
        this.addInput('second', '*')
        this.addOutput('first', '*')
        this.addOutput('second', '*')
      }

      override configure(info: ISerialisedNode): void {
        super.configure({ ...info, inputs: undefined, outputs: undefined })
      }
    }
    LiteGraph.registerNodeType(type, DefinitionSlotsNode)

    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const source = LiteGraph.createNode(type)!
    const target = LiteGraph.createNode(type)!
    rootGraph.add(source)
    rootGraph.add(target)
    source.connect(1, target, 1)
    const saved = canvas._serializeItems([source, target])
    for (const node of saved.nodes ?? []) {
      node.inputs?.reverse()
      node.outputs?.reverse()
    }
    for (const link of saved.links ?? []) {
      link.origin_slot = 0
      link.target_slot = 0
    }

    const result = canvas._deserializeItems(saved, { position: [300, 300] })

    const pastedTarget = result?.nodes.get(serializeNodeId(target.id))
    expect(
      pastedTarget?.inputs.map(({ link }) => {
        const pasted = link == null ? undefined : rootGraph.links.get(link)
        return (
          pasted &&
          rootGraph.getNodeById(pasted.origin_id)?.outputs[pasted.origin_slot]
            .name
        )
      }),
    ).toEqual([undefined, 'second'])
  })

  it('clears legacy proxyWidgets on a pasted SubgraphNode and applies host widget values', () => {
    LGraph.proxyWidgetMigrationFlush = (hostNode, nodeData) =>
      flushProxyWidgetMigration({
        hostNode,
        hostWidgetValues: nodeData?.widgets_values,
      })

    const rootGraph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(rootGraph))
    const canvas = createCanvas(rootGraph)

    const subgraphId = createUuidv4()
    const interiorId = 7
    const pastedSubgraph: ExportedSubgraph = {
      id: subgraphId,
      version: 1,
      revision: 0,
      state: {
        lastNodeId: interiorId,
        lastLinkId: 0,
        lastGroupId: 0,
        lastRerouteId: 0,
      },
      config: {},
      name: 'Pasted Subgraph',
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 10, 10] },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 10, 10] },
      inputs: [],
      outputs: [],
      widgets: [],
      nodes: [
        {
          id: interiorId,
          type: 'test/inner',
          pos: [0, 0],
          size: [140, 80],
          flags: {},
          order: 0,
          mode: 0,
          inputs: [],
          outputs: [],
          properties: {},
        },
      ],
      links: [],
      groups: [],
    }

    const hostInfo: ISerialisedNode = {
      id: 99,
      type: subgraphId,
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: { proxyWidgets: [[String(interiorId), 'seed']] },
      widgets_values: [42],
    }

    const parsed: ClipboardItems = {
      nodes: [hostInfo],
      groups: [],
      reroutes: [],
      links: [],
      subgraphs: [pastedSubgraph],
    }

    canvas._deserializeItems(parsed, {})

    const pastedHosts = rootGraph.nodes.filter(
      (n): n is SubgraphNode => n instanceof SubgraphNode,
    )
    expect(pastedHosts).toHaveLength(1)
    expect(pastedHosts[0].properties.proxyWidgets).toBeUndefined()
  })

  it('auto-exposes preview nodes for pasted subgraphs that lack previewExposures', () => {
    LGraph.autoExposePreviewNodes = (hostNode) =>
      autoExposeKnownPreviewNodes(hostNode)

    const rootGraph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(rootGraph))
    const canvas = createCanvas(rootGraph)

    const subgraphId = createUuidv4()
    const interiorPreviewId = 5
    const pastedSubgraph: ExportedSubgraph = {
      id: subgraphId,
      version: 1,
      revision: 0,
      state: {
        lastNodeId: interiorPreviewId,
        lastLinkId: 0,
        lastGroupId: 0,
        lastRerouteId: 0,
      },
      config: {},
      name: 'Pasted Subgraph',
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 10, 10] },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 10, 10] },
      inputs: [],
      outputs: [],
      widgets: [],
      nodes: [
        {
          id: interiorPreviewId,
          type: 'PreviewImage',
          pos: [0, 0],
          size: [140, 80],
          flags: {},
          order: 0,
          mode: 0,
          inputs: [],
          outputs: [],
          properties: {},
        },
      ],
      links: [],
      groups: [],
    }

    const hostInfo: ISerialisedNode = {
      id: 99,
      type: subgraphId,
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
    }

    const parsed: ClipboardItems = {
      nodes: [hostInfo],
      groups: [],
      reroutes: [],
      links: [],
      subgraphs: [pastedSubgraph],
    }

    canvas._deserializeItems(parsed, {})

    const pastedHost = rootGraph.nodes.find(
      (n): n is SubgraphNode => n instanceof SubgraphNode,
    )
    expect(pastedHost).toBeDefined()

    const exposures = usePreviewExposureStore().getExposures(
      rootGraph.id,
      String(pastedHost!.id),
    )
    const interiorIdAfterRemap = pastedHost!.subgraph.nodes[0].id
    expect(exposures).toEqual([
      expect.objectContaining({
        sourceNodeId: String(interiorIdAfterRemap),
        sourcePreviewName: '$$canvas-image-preview',
      }),
    ])
  })
})

describe('copyToClipboard', () => {
  it('stamps every copy with a new clipboard id, even for an equal payload', () => {
    const rootGraph = createTestRootGraph()
    const node = createTestNode(rootGraph, [], ['number'])
    const canvas = createCanvas(rootGraph)
    onTestFinished(() => {
      localStorage.removeItem('litegrapheditor_clipboard')
      localStorage.removeItem('litegrapheditor_clipboard_id')
    })

    const first = canvas.copyToClipboard([node])
    const second = canvas.copyToClipboard([node])

    expect(second).not.toBe(first)
    expect(localStorage.getItem('litegrapheditor_clipboard')).toBe(second)
    expect(JSON.parse(second)).toMatchObject({
      nodes: [{ id: Number(node.id) }],
      clipboardId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
  })

  it('reports unexpected failures from clipboard storage', () => {
    const rootGraph = createTestRootGraph()
    const node = createTestNode(rootGraph)
    const canvas = createCanvas(rootGraph)
    const storageError = new Error('Storage failed')
    const setItem = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation(() => {
        throw storageError
      })
    canvas.copyToClipboard([node])
    expect(setItem).toHaveBeenCalled()
    setItem.mockRestore()
    expect(storageError).not.toBeInstanceOf(DOMException)
    expect(telemetryMocks.reportError).toHaveBeenCalledWith(storageError, {
      errorType: 'error_writing_clipboard_storage',
      surface: 'graph',
    })
  })
})

describe('copyToClipboard when storage is full', () => {
  it('leaves no stale entry behind when the write fails', () => {
    const rootGraph = createTestRootGraph()
    const previous = createTestNode(rootGraph)
    const current = createTestNode(rootGraph)
    const canvas = createCanvas(rootGraph)

    canvas.copyToClipboard([previous])
    const setItem = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      })

    try {
      const copied = canvas.copyToClipboard([current])

      expect(JSON.parse(copied)).toMatchObject({
        nodes: [{ id: Number(current.id), type: current.type }],
      })
      expect(readClipboardStorage()).toBeNull()
      expect(canvas._pasteFromClipboard()).toBeUndefined()
      expect(rootGraph.nodes).toHaveLength(2)
      expect(telemetryMocks.reportError).not.toHaveBeenCalled()
    } finally {
      setItem.mockRestore()
    }
  })

  it('does not throw when storage rejects both the write and the discard', () => {
    const rootGraph = createTestRootGraph()
    const node = createTestNode(rootGraph)
    const canvas = createCanvas(rootGraph)
    const blocked = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
    const setItem = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation(blocked)
    const removeItem = vi
      .spyOn(window.localStorage, 'removeItem')
      .mockImplementation(blocked)

    let copied = ''
    try {
      copied = canvas.copyToClipboard([node])
    } finally {
      setItem.mockRestore()
      removeItem.mockRestore()
    }
    expect(copied).toContain('"nodes"')
    expect(telemetryMocks.reportError).not.toHaveBeenCalled()
  })
})

describe('clipboard reroute id integrity', () => {
  const carrierType = 'test/reroute-carrier'

  function createRerouteSubgraph(subgraphId: string): ExportedSubgraph {
    return {
      id: subgraphId,
      version: 1,
      revision: 0,
      state: {
        lastNodeId: 11,
        lastLinkId: 1,
        lastGroupId: 0,
        lastRerouteId: 2,
      },
      config: {},
      name: 'Reroute Subgraph',
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 10, 10] },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 10, 10] },
      inputs: [],
      outputs: [],
      widgets: [],
      nodes: [
        createSerializedNode(10, carrierType),
        createSerializedNode(11, carrierType),
      ],
      links: [
        {
          id: 1,
          type: '*',
          origin_id: 10,
          origin_slot: 0,
          target_id: 11,
          target_slot: 0,
          parentId: 2,
        },
      ],
      reroutes: [
        { id: 1, pos: [10, 10], linkIds: [1] },
        { id: 2, parentId: 1, pos: [20, 20], linkIds: [1] },
      ],
      groups: [],
    }
  }

  function createLiveRerouteSubgraph(rootGraph: LGraph) {
    const subgraphId = createUuidv4()
    const exported = createRerouteSubgraph(subgraphId)
    const subgraph = rootGraph.createSubgraph(exported)
    const host = LiteGraph.createNode(subgraphId)
    if (!host) throw new Error('Expected subgraph node type to be registered')
    rootGraph.add(host)
    return { subgraph, host }
  }

  it('copying a subgraph node leaves the live subgraph in control of its reroute registrations', () => {
    registerClipboardNodeType(carrierType)
    const rootGraph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(rootGraph))
    const canvas = createCanvas(rootGraph)
    const { subgraph, host } = createLiveRerouteSubgraph(rootGraph)

    canvas._serializeItems([host])

    const store = useRerouteStore()
    const terminal = subgraph.reroutes.get(toRerouteId(2))!
    terminal.parentId = undefined
    expect(
      store.getReroute(graphScopeOf(subgraph), toRerouteId(2))?.parentId,
    ).toBeUndefined()

    subgraph.removeReroute(toRerouteId(1))
    expect(
      store.getReroute(graphScopeOf(subgraph), toRerouteId(1)),
    ).toBeUndefined()
  })

  it('pasting a subgraph node remaps colliding reroute ids instead of hijacking live registrations', () => {
    registerClipboardNodeType(carrierType)
    const rootGraph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(rootGraph))
    const canvas = createCanvas(rootGraph)
    const { subgraph: liveSubgraph } = createLiveRerouteSubgraph(rootGraph)

    const clipboardSubgraphId = createUuidv4()
    const parsed: ClipboardItems = {
      nodes: [createSerializedNode(99, clipboardSubgraphId)],
      groups: [],
      reroutes: [],
      links: [],
      subgraphs: [createRerouteSubgraph(clipboardSubgraphId)],
    }

    const result = canvas._deserializeItems(parsed, { position: [300, 300] })
    const pasted = [...(result?.subgraphs.values() ?? [])][0]
    expect(pasted).toBeDefined()

    const liveIds = [...liveSubgraph.reroutes.keys()]
    const pastedIds = [...pasted.reroutes.keys()]
    expect(pastedIds).toHaveLength(2)
    expect(new Set([...liveIds, ...pastedIds]).size).toBe(4)

    const [pastedLink] = [...pasted.links.values()]
    expect(pastedIds).toContain(pastedLink.parentId)

    const store = useRerouteStore()
    const terminal = liveSubgraph.reroutes.get(toRerouteId(2))!
    terminal.parentId = undefined
    expect(
      store.getReroute(graphScopeOf(liveSubgraph), toRerouteId(2))?.parentId,
    ).toBeUndefined()

    liveSubgraph.removeReroute(toRerouteId(1))
    expect(
      store.getReroute(graphScopeOf(liveSubgraph), toRerouteId(1)),
    ).toBeUndefined()
  })
})

// A bulk-add path (paste, insert-workflow) calls `graph.add(node)`
// before `node.configure(info)` sets the real position. `graph.add()`
// synchronously fires `attachNodeLayout`, which snapshots `node._pos` into a
// `createNode` layout operation right then — while it still holds
// `LGraphNode`'s constructor default of `[10, 10]`, not the position the
// paste is about to configure. Anything that mints wire ops off that layout
// change feed (the agent CRDT layout-mint port) permanently records the
// wrong position, even though the node visibly lands in the right place on
// canvas once `configure()` runs.
describe('paste-time createNode layout snapshot ordering', () => {
  it('the createNode layout snapshot carries the pasted position, not the pre-configure default', () => {
    const nodeType = 'test/pm1295-position-fingerprint'
    registerClipboardNodeType(nodeType)

    const rootGraph = new LGraph()
    const canvas = createCanvas(rootGraph)
    const source = LiteGraph.createNode(nodeType)!
    source.pos = [500, 500]
    rootGraph.add(source)

    const applyOperation = vi.spyOn(layoutStore, 'applyOperation')

    const result = canvas._deserializeItems(canvas._serializeItems([source]), {
      position: [900, 900],
    })
    const pastedNode = [...(result?.nodes.values() ?? [])][0]
    expect(pastedNode).toBeDefined()

    const createNodeOp = applyOperation.mock.calls
      .map(([op]) => op)
      .find((op) => op.type === 'createNode' && op.nodeId === pastedNode.id)
    assert(
      createNodeOp?.type === 'createNode',
      'expected a createNode layout operation',
    )

    expect(createNodeOp.layout.position).toEqual({
      x: pastedNode.pos[0],
      y: pastedNode.pos[1],
    })
  })
})
