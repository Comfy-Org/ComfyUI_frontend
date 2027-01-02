import { cloneDeep } from 'es-toolkit'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('@/scripts/app'))

import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { zComfyWorkflow1 } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'

import { CANVAS_IMAGE_PREVIEW_WIDGET } from '@/core/graph/subgraph/preview/mediaPreviewName'
import { i18n, mergeCustomNodesI18n } from '@/i18n'
import type {
  ExportedSubgraph,
  ExportedSubgraphInstance,
  IContextMenuValue,
  ISerialisedGraph,
  ISerialisedNode,
  LGraphCanvas,
} from '@/lib/litegraph/src/litegraph'
import {
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import { prepareNodeConstruction } from '@/lib/litegraph/src/nodeConstruction'
import {
  createTestRootGraph,
  createTestSubgraphData,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { setProjectSwitching } from '@/platform/workspace/projects/projectSwitchState'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useLitegraphService } from '@/services/litegraphService'
import { useSubgraphService } from '@/services/subgraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWidgetStore } from '@/stores/widgetStore'
import {
  createMockCanvasRenderingContext2D,
  stubCanvasGetContext,
} from '@/utils/__tests__/canvasTestUtils'

const enMessages = cloneDeep(i18n.global.getLocaleMessage('en'))
const zhMessages = cloneDeep(i18n.global.getLocaleMessage('zh'))

function createNodeDefV1(
  overrides: Partial<ComfyNodeDefV1> = {},
): ComfyNodeDefV1 {
  return {
    name: 'TestNode',
    display_name: 'Test Node',
    category: 'test',
    python_module: 'test',
    description: 'Test node',
    output: ['IMAGE'],
    output_is_list: [false],
    output_name: ['IMAGE'],
    output_node: false,
    input: { required: {} },
    ...overrides,
  }
}

function savedWorkflow(subgraphs: ExportedSubgraph[]): ComfyWorkflowJSON {
  return zComfyWorkflow1.parse({
    version: 1,
    state: { lastNodeId: 0, lastLinkId: 0, lastGroupId: 0, lastRerouteId: 0 },
    nodes: [],
    links: [],
    definitions: { subgraphs },
  })
}

function inputName(input: { name: string }) {
  return input.name
}

function subgraphInstanceData(type: string): ExportedSubgraphInstance {
  return {
    id: -1,
    type,
    pos: [0, 0],
    size: [100, 100],
    inputs: [],
    outputs: [],
    flags: {},
    order: 0,
    mode: 0,
  }
}

describe('useLitegraphService().registerNodeDef preview ownership', () => {
  it('opts generated nodes and their subclasses into default output previews', async () => {
    const nodeName = 'TestDefaultPreviewOwnership'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({ name: nodeName }),
    )
    const NodeType = LiteGraph.registered_node_types[nodeName]
    assert.exists(NodeType)
    class DerivedNode extends NodeType {}

    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    const derived = new DerivedNode(nodeName)

    expect([node.hideOutputImages, derived.hideOutputImages]).toEqual([
      false,
      false,
    ])
  })
})

describe('registered node named restoration', () => {
  beforeEach(() => {
    const original = LiteGraph.namedValuesRestore
    LiteGraph.namedValuesRestore = false
    return () => {
      LiteGraph.namedValuesRestore = original
    }
  })

  it('restores backend widget values by name on opt-in', async () => {
    const nodeName = 'NamedRestoreBackend'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({
        name: nodeName,
        input: { required: { steps: ['INT', { default: 0 }] } },
      }),
    )
    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)

    node.configure(
      {
        ...node.serialize(),
        widgets_values: [11],
        widgets_values_named: { steps: 22 },
      },
      { restoreNamed: true },
    )

    expect(node.widgets?.map(({ value }) => value)).toEqual([22])
    expect(LiteGraph.namedValuesRestore).toBe(false)
  })

  it('restores registered subgraph widget values by name on opt-in', () => {
    const root = createTestRootGraph()
    const subgraph = root.createSubgraph(
      createTestSubgraphData({
        inputs: [{ id: 'seed-slot', name: 'seed', type: 'INT' }],
      }),
    )
    const interior = new LGraphNode('Interior')
    const input = interior.addInput('value', 'INT')
    input.widget = { name: 'value' }
    interior.addWidget('number', 'value', 0, () => {})
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(input, interior)
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({ name: subgraph.id }),
      subgraph,
      subgraphInstanceData(subgraph.id),
    )
    const node = LiteGraph.createNode(subgraph.id, undefined, {
      targetGraph: root,
    })
    assert.instanceOf(node, SubgraphNode)
    root.add(node)

    node.configure(
      {
        ...node.serialize(),
        widgets_values: [17],
        widgets_values_named: { seed: 83 },
      },
      { restoreNamed: true },
    )

    expect(node.widgets.map(({ value }) => value)).toEqual([83])
    expect(LiteGraph.namedValuesRestore).toBe(false)
  })
})

describe('useLitegraphService().registerNodeDef overlapping registrations', () => {
  it('keeps the class from the registration that started last', async () => {
    const nodeName = 'TestOverlappingRegistration'
    const stale = createNodeDefV1({ name: nodeName, display_name: 'Stale' })
    const fresh = createNodeDefV1({ name: nodeName, display_name: 'Fresh' })
    let releaseStale = () => {}
    const staleHeld = new Promise<void>((resolve) => {
      releaseStale = resolve
    })
    useExtensionStore().registerExtension({
      name: 'Test.OverlappingRegistration',
      async beforeRegisterNodeDef(_nodeType, nodeData) {
        if (nodeData === stale) await staleHeld
      },
    })

    const staleRegistration = useLitegraphService().registerNodeDef(
      nodeName,
      stale,
    )
    await useLitegraphService().registerNodeDef(nodeName, fresh)
    releaseStale()
    await staleRegistration

    expect(LiteGraph.registered_node_types[nodeName]?.title).toBe('Fresh')
  })
})

describe('useLitegraphService().registerSubgraphNodeDef ownership', () => {
  it('binds a colliding subgraph type to the graph receiving the node', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000123'
    const visibleGraph = createTestRootGraph()
    const backgroundGraph = createTestRootGraph()
    const visibleSubgraph = visibleGraph.createSubgraph(
      createTestSubgraphData({
        id: subgraphId,
        name: 'Visible definition',
        inputs: [{ id: 'visible-slot', name: 'visibleSlot', type: 'STRING' }],
      }),
    )
    const backgroundSubgraph = backgroundGraph.createSubgraph(
      createTestSubgraphData({
        id: subgraphId,
        name: 'Background definition',
        inputs: [
          { id: 'background-slot', name: 'backgroundSlot', type: 'INT' },
        ],
      }),
    )
    const visibleNodeDef = createNodeDefV1({
      name: subgraphId,
      display_name: 'Visible subgraph',
      input: { required: { visibleOnly: ['STRING', {}] } },
    })
    const backgroundNodeDef = createNodeDefV1({
      name: subgraphId,
      display_name: 'Background subgraph',
      input: { required: { backgroundOnly: ['INT', {}] } },
    })
    const visibleInstanceData = {
      ...subgraphInstanceData(subgraphId),
      properties: { definitionOwner: 'visible' },
    }
    const backgroundInstanceData = {
      ...subgraphInstanceData(subgraphId),
      properties: { definitionOwner: 'background' },
    }
    Reflect.set(app, 'rootGraph', visibleGraph)
    useLitegraphService().registerSubgraphNodeDef(
      visibleNodeDef,
      visibleSubgraph,
      visibleInstanceData,
    )
    useLitegraphService().registerSubgraphNodeDef(
      backgroundNodeDef,
      backgroundSubgraph,
      backgroundInstanceData,
    )

    const node = LiteGraph.createNode(subgraphId)
    assert.instanceOf(node, SubgraphNode)
    visibleGraph.add(node)

    expect(node.subgraph).toBe(visibleSubgraph)
    expect(node.inputs.map(inputName)).toEqual(['visibleSlot', 'visibleOnly'])
    expect(node.constructor.nodeData?.display_name).toBe('Visible subgraph')
    expect(node.properties.definitionOwner).toBe('visible')

    const backgroundNode = LiteGraph.createNode(subgraphId, undefined, {
      targetGraph: backgroundGraph,
    })
    assert.instanceOf(backgroundNode, SubgraphNode)
    backgroundGraph.add(backgroundNode)

    expect(backgroundNode.subgraph).toBe(backgroundSubgraph)
    expect(backgroundNode.inputs.map(({ name }) => name)).toEqual([
      'backgroundSlot',
      'backgroundOnly',
    ])
    expect(backgroundNode.constructor.nodeData?.display_name).toBe(
      'Background subgraph',
    )
    expect(backgroundNode.properties.definitionOwner).toBe('background')
    expect(Object.hasOwn(backgroundNode, 'targetGraph')).toBe(false)

    Reflect.set(app, 'rootGraph', backgroundGraph)
    const explicitVisibleNode = LiteGraph.createNode(subgraphId, undefined, {
      targetGraph: visibleGraph,
    })
    assert.instanceOf(explicitVisibleNode, SubgraphNode)
    expect(explicitVisibleNode.subgraph).toBe(visibleSubgraph)
    expect(explicitVisibleNode.inputs.map(({ name }) => name)).toEqual([
      'visibleSlot',
      'visibleOnly',
    ])
    expect(explicitVisibleNode.constructor.nodeData?.display_name).toBe(
      'Visible subgraph',
    )
    expect(
      useNodeDefStore().fromLGraphNode(explicitVisibleNode)?.display_name,
    ).toBe('Visible subgraph')

    Reflect.set(app, 'rootGraph', visibleGraph)
    const backgroundClone = backgroundNode.clone()
    assert.instanceOf(backgroundClone, SubgraphNode)
    expect(backgroundClone.subgraph).toBe(backgroundSubgraph)

    const restoredGraph = createTestRootGraph()
    restoredGraph.configure(backgroundGraph.serialize())
    const restoredNode = restoredGraph.nodes[0]
    assert.instanceOf(restoredNode, SubgraphNode)

    expect(restoredNode.subgraph.rootGraph).toBe(restoredGraph)
    expect(restoredNode.subgraph.name).toBe('Background definition')
  })

  it('executes a title-only extension constructor and override for explicit A while B is active', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000125'
    const visibleGraph = createTestRootGraph()
    const backgroundGraph = createTestRootGraph()
    const visibleSubgraph = visibleGraph.createSubgraph(
      createTestSubgraphData({ id: subgraphId, name: 'Visible definition' }),
    )
    const backgroundSubgraph = backgroundGraph.createSubgraph(
      createTestSubgraphData({ id: subgraphId, name: 'Background definition' }),
    )
    Reflect.set(app, 'rootGraph', visibleGraph)
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({
        name: subgraphId,
        display_name: 'Owner A',
        output: [],
        output_name: [],
        output_is_list: [],
      }),
      visibleSubgraph,
      subgraphInstanceData(subgraphId),
    )
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({
        name: subgraphId,
        display_name: 'Owner B',
        output: [],
        output_name: [],
        output_is_list: [],
      }),
      backgroundSubgraph,
      subgraphInstanceData(subgraphId),
    )
    const Registered = LiteGraph.registered_node_types[subgraphId]
    assert.exists(Registered)
    const constructorTitles: string[] = []
    const constructorOutputs: string[][] = []
    class DerivedSubgraphNode extends Registered {
      constructor(title: string) {
        super(title)
        constructorTitles.push(title)
        this.properties.extensionOwner = this.graph?.id
        visibleSubgraph.addOutput('extensionResult', 'MASK')
        constructorOutputs.push(this.outputs.map(({ name }) => name))
      }

      override getTitle() {
        return `Extension: ${super.getTitle()}`
      }
    }
    LiteGraph.registerNodeType(subgraphId, DerivedSubgraphNode)
    Reflect.set(app, 'rootGraph', backgroundGraph)

    const node = LiteGraph.createNode(subgraphId, 'Explicit A', {
      targetGraph: visibleGraph,
    })

    assert.instanceOf(node, SubgraphNode)
    expect(node).toBeInstanceOf(DerivedSubgraphNode)
    expect(constructorTitles).toEqual(['Explicit A'])
    expect(constructorOutputs).toEqual([['extensionResult']])
    expect(visibleGraph.nodes).not.toContain(node)
    expect(node.getTitle()).toBe('Extension: Owner B')
    expect(node.properties.extensionOwner).toBe(visibleGraph.id)
    expect(node.graph).toBe(visibleGraph)
    expect(node.subgraph).toBe(visibleSubgraph)
    expect(useNodeDefStore().fromLGraphNode(node)?.display_name).toBe('Owner A')
  })

  it('preserves outer ownership across nested factory construction and an inner constructor failure', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000126'
    const innerType = 'TestNestedOwnedSubgraph'
    const throwingType = 'TestThrowingNestedOwnedSubgraph'
    const graphA = createTestRootGraph()
    const graphB = createTestRootGraph()
    const subgraphA = graphA.createSubgraph(
      createTestSubgraphData({ id: subgraphId, name: 'A definition' }),
    )
    const subgraphB = graphB.createSubgraph(
      createTestSubgraphData({ id: subgraphId, name: 'B definition' }),
    )
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({ name: subgraphId }),
      subgraphA,
      subgraphInstanceData(subgraphId),
    )
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({ name: subgraphId }),
      subgraphB,
      subgraphInstanceData(subgraphId),
    )
    const Registered = LiteGraph.registered_node_types[subgraphId]
    assert.exists(Registered)
    const nestedNodes: ReturnType<typeof LiteGraph.createNode>[] = []
    const failedInnerDefinitions: SubgraphNode['subgraph'][] = []
    class InnerSubgraphNode extends Registered {}
    class ThrowingSubgraphNode extends Registered {
      constructor(title: string) {
        super(title)
        assert.instanceOf(this, SubgraphNode)
        failedInnerDefinitions.push(this.subgraph)
        throw new Error('Nested constructor failed')
      }
    }
    class OuterSubgraphNode extends Registered {
      constructor(title: string) {
        nestedNodes.push(
          LiteGraph.createNode(innerType, 'Inner B', { targetGraph: graphB }),
        )
        nestedNodes.push(
          LiteGraph.createNode(throwingType, 'Throwing B', {
            targetGraph: graphB,
          }),
        )
        super(title)
      }
    }
    LiteGraph.registerNodeType(innerType, InnerSubgraphNode)
    LiteGraph.registerNodeType(throwingType, ThrowingSubgraphNode)
    LiteGraph.registerNodeType(subgraphId, OuterSubgraphNode)
    Reflect.set(app, 'rootGraph', graphB)

    const outer = LiteGraph.createNode(subgraphId, 'Outer A', {
      targetGraph: graphA,
    })
    const subsequent = LiteGraph.createNode(innerType, 'Subsequent A', {
      targetGraph: graphA,
    })
    const direct = new InnerSubgraphNode('Active B')

    assert.instanceOf(outer, SubgraphNode)
    expect(outer).toBeInstanceOf(OuterSubgraphNode)
    expect(outer.subgraph).toBe(subgraphA)
    expect(outer.graph).toBe(graphA)
    const [inner, failed] = nestedNodes
    assert.instanceOf(inner, SubgraphNode)
    expect(inner.subgraph).toBe(subgraphB)
    expect(inner.graph).toBe(graphB)
    expect(failed).toBeNull()
    expect(failedInnerDefinitions).toEqual([subgraphB])
    expect(console.error).toHaveBeenCalledWith(
      new Error('Nested constructor failed'),
    )
    assert.instanceOf(subsequent, SubgraphNode)
    expect(subsequent.subgraph).toBe(subgraphA)
    expect(subsequent.graph).toBe(graphA)
    assert.instanceOf(direct, SubgraphNode)
    expect(direct.subgraph).toBe(subgraphB)
    expect(direct.graph).toBe(graphB)
  })

  it.for(['constructor', 'onNodeCreated'] as const)(
    'stops updating a host abandoned during %s without cancelling its sibling',
    (failurePhase) => {
      const subgraphId = '00000000-0000-4000-8000-000000000127'
      const graph = createTestRootGraph()
      const definition = graph.createSubgraph(
        createTestSubgraphData({
          id: subgraphId,
          inputs: [{ id: 'value', name: 'value', type: 'INT' }],
        }),
      )
      useLitegraphService().registerSubgraphNodeDef(
        createNodeDefV1({ name: subgraphId, output: [] }),
        definition,
        subgraphInstanceData(subgraphId),
      )
      const Registered = LiteGraph.registered_node_types[subgraphId]
      assert.exists(Registered)
      const abandonedNodes: SubgraphNode[] = []
      const cause = new Error('Extension constructor failed after super')
      class ThrowingExtension extends Registered {
        constructor(title: string) {
          super(title)
          assert.instanceOf(this, SubgraphNode)
          abandonedNodes.push(this)
          if (failurePhase === 'constructor') throw cause
        }

        override onNodeCreated() {
          if (failurePhase === 'onNodeCreated') throw cause
        }
      }
      LiteGraph.registerNodeType(subgraphId, ThrowingExtension)
      const prepared = prepareNodeConstruction(LiteGraph, {
        type: subgraphId,
        graph,
      })
      assert(prepared.kind === 'ready')

      expect(prepared.construct()).toEqual({
        kind: 'failed',
        phase: failurePhase,
        cause,
      })
      const [abandoned] = abandonedNodes
      assert.exists(abandoned)
      LiteGraph.registerNodeType(subgraphId, Registered)
      const sibling = LiteGraph.createNode(subgraphId, undefined, {
        targetGraph: graph,
      })
      assert.instanceOf(sibling, SubgraphNode)
      graph.add(sibling)

      const abandonedInput = abandoned.inputs[0]
      const replacedInput = sibling.inputs[0]
      assert.exists(abandonedInput)
      assert.exists(replacedInput)
      sibling.configure(subgraphInstanceData(subgraphId))
      const currentInput = sibling.inputs[0]
      assert.exists(currentInput)
      const definitionInput = definition.inputNode.slots[0]
      assert.exists(definitionInput)
      const interiorInput = new LGraphNode('Interior').addInput(
        'value',
        'INT',
        {
          shape: RenderShape.GRID,
        },
      )
      definitionInput.events.dispatch('input-connected', {
        input: interiorInput,
      })
      definition.addOutput('liveResult', 'MASK')

      expect(currentInput.shape).toBe(RenderShape.GRID)
      expect(replacedInput.shape).toBeUndefined()
      expect(abandonedInput.shape).toBeUndefined()
      expect(abandoned.outputs).toEqual([])
      expect(sibling.outputs.map(({ name, type }) => ({ name, type }))).toEqual(
        [{ name: 'liveResult', type: 'MASK' }],
      )
    },
  )

  it('refuses a prepared generated node when its owner schema is replaced under the same registered constructor', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000128'
    const nodeCreated = vi.fn()
    useExtensionStore().registerExtension({
      name: 'TestStalePreparedSubgraph',
      nodeCreated,
    })
    const graph = createTestRootGraph()
    const definition = graph.createSubgraph(
      createTestSubgraphData({ id: subgraphId }),
    )
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({ name: subgraphId }),
      definition,
      subgraphInstanceData(subgraphId),
    )
    const Registered = LiteGraph.registered_node_types[subgraphId]
    assert.exists(Registered)
    const prepared = prepareNodeConstruction(LiteGraph, {
      type: subgraphId,
      graph,
    })
    assert(prepared.kind === 'ready')
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({
        name: subgraphId,
        output: ['MASK'],
        output_name: ['replacementResult'],
      }),
      definition,
      subgraphInstanceData(subgraphId),
    )
    LiteGraph.registerNodeType(subgraphId, Registered)

    expect(prepared.construct()).toEqual({
      kind: 'refused',
      reason: 'stale-preparation',
      type: subgraphId,
    })
    expect(nodeCreated).not.toHaveBeenCalled()
    const replacement = LiteGraph.createNode(subgraphId, undefined, {
      targetGraph: graph,
    })
    assert.instanceOf(replacement, SubgraphNode)
    expect(nodeCreated).toHaveBeenCalledOnce()
    expect(nodeCreated).toHaveBeenCalledWith(replacement, app)
    expect(
      replacement.outputs.map(({ name, type }) => ({ name, type })),
    ).toEqual([{ name: 'replacementResult', type: 'MASK' }])
  })

  it('reports and refuses a subgraph type missing from the target graph', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000124'
    const ownerGraph = createTestRootGraph()
    const targetGraph = createTestRootGraph()
    const subgraph = ownerGraph.createSubgraph(
      createTestSubgraphData({ id: subgraphId }),
    )
    useLitegraphService().registerSubgraphNodeDef(
      createNodeDefV1({ name: subgraphId }),
      subgraph,
      subgraphInstanceData(subgraphId),
    )

    const node = LiteGraph.createNode(subgraphId, undefined, {
      targetGraph,
    })
    const repeated = LiteGraph.createNode(subgraphId, undefined, {
      targetGraph,
    })

    expect(node).toBeNull()
    expect(repeated).toBeNull()
    expect(reportError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      errorType: 'failure_creating_subgraph_node_target_missing',
      surface: 'graph',
      context: { subgraphId, rootGraphId: targetGraph.id },
      sentryMode: 'once_per_page',
    })

    const Registered = LiteGraph.registered_node_types[subgraphId]
    assert.exists(Registered)
    Reflect.set(app, 'rootGraph', targetGraph)
    expect(() => new Registered(subgraphId)).toThrow(
      'Subgraph node type is missing from the target graph',
    )
  })

  it('caps missing-target reports per root graph at 25 distinct definitions', () => {
    const targetGraph = createTestRootGraph()
    const subgraphIds = Array.from(
      { length: 26 },
      (_, i) => `00000000-0000-4000-9000-${i.toString().padStart(12, '0')}`,
    )
    for (const subgraphId of subgraphIds) {
      const ownerGraph = createTestRootGraph()
      const subgraph = ownerGraph.createSubgraph(
        createTestSubgraphData({ id: subgraphId }),
      )
      useLitegraphService().registerSubgraphNodeDef(
        createNodeDefV1({ name: subgraphId }),
        subgraph,
        subgraphInstanceData(subgraphId),
      )
      expect(
        LiteGraph.createNode(subgraphId, undefined, { targetGraph }),
      ).toBeNull()
    }

    expect(reportError).toHaveBeenCalledTimes(25)
  })
})

describe('useLitegraphService() subgraph construction before app startup', () => {
  it.for([
    {
      path: 'title-only constructor',
      subgraphId: '00000000-0000-4000-8000-000000000140',
      construct: (type: string) => {
        const NodeType = LiteGraph.registered_node_types[type]
        assert.exists(NodeType)
        return new NodeType('Startup')
      },
    },
    {
      path: 'createNode',
      subgraphId: '00000000-0000-4000-8000-000000000141',
      construct: (type: string) => LiteGraph.createNode(type),
    },
  ])(
    'binds to the registration owner via $path',
    ({ subgraphId, construct }) => {
      const subgraph = createTestRootGraph().createSubgraph(
        createTestSubgraphData({ id: subgraphId }),
      )
      useLitegraphService().registerSubgraphNodeDef(
        createNodeDefV1({ name: subgraphId }),
        subgraph,
        subgraphInstanceData(subgraphId),
      )
      Reflect.set(app, 'rootGraph', undefined)
      Reflect.set(app, 'rootGraphOrUndefined', undefined)

      const node = construct(subgraphId)

      assert.instanceOf(node, SubgraphNode)
      expect(node.subgraph).toBe(subgraph)
    },
  )
})

describe('useLitegraphService().getCanvasCenter', () => {
  it('returns origin when canvas is not yet initialised', () => {
    app.canvas.ds.visible_area.set([10, 20, 200, 100])
    Reflect.set(app, 'rootGraphOrUndefined', undefined)

    const center = useLitegraphService().getCanvasCenter()

    expect(center).toEqual([0, 0])
  })

  it.for<{
    dpr: number
    visibleArea: [number, number, number, number]
    center: [number, number]
  }>([
    { dpr: 1, visibleArea: [10, 20, 200, 100], center: [110, 70] },
    { dpr: 2, visibleArea: [0, 0, 800, 600], center: [400, 300] },
  ])(
    'returns the CSS-pixel visible-area centre at DPR $dpr',
    ({ dpr, visibleArea, center }) => {
      app.canvas.dpr = dpr
      app.canvas.ds.visible_area.set(visibleArea)

      expect(useLitegraphService().getCanvasCenter()).toEqual(center)
    },
  )
})

describe('useLitegraphService().addNodeOnGraph', () => {
  const nodeName = 'TestAddNodeOnGraph'
  const nodeDef = createNodeDefV1({
    name: nodeName,
    display_name: 'Test Add Node On Graph',
  })

  let announced: string[]

  beforeEach(async () => {
    await useLitegraphService().registerNodeDef(nodeName, nodeDef)
    announced = []
    useExtensionStore().registerExtension({
      name: 'Test.AddNodeOnGraph',
      nodeCreated: (node) => void announced.push(node.title),
    })
  })

  it('adds the node to the root graph and announces it', () => {
    const rootGraph = app.rootGraph

    const node = useLitegraphService().addNodeOnGraph(nodeDef)

    expect(rootGraph.nodes).toContain(node)
    expect(announced).toEqual([nodeDef.display_name])
  })

  it('does not construct or announce a node when there is no destination graph', () => {
    Reflect.set(app, 'rootGraphOrUndefined', undefined)
    const createNode = vi.spyOn(LiteGraph, 'createNode')

    expect(useLitegraphService().addNodeOnGraph(nodeDef)).toBeNull()
    expect(createNode).not.toHaveBeenCalled()
    expect(announced).toEqual([])
  })

  it('refuses to add a registered node while a project switch is in progress and allows it afterwards', () => {
    const rootGraph = app.rootGraph
    setProjectSwitching(true)
    try {
      expect(useLitegraphService().addNodeOnGraph(nodeDef)).toBeNull()
      expect(rootGraph.nodes).toEqual([])
      expect(announced).toEqual([])
    } finally {
      setProjectSwitching(false)
    }

    const node = useLitegraphService().addNodeOnGraph(nodeDef)
    expect(node).not.toBeNull()
    expect(rootGraph.nodes).toContain(node)
    expect(announced).toEqual([nodeDef.display_name])
  })
})

describe("useLitegraphService().addNodeOnGraph with another workflow's subgraph", () => {
  it.for([false, true])(
    'adds an owned copy with derived registration = %s',
    (derived) => {
      const subgraphId = '00000000-0000-4000-8000-000000000160'
      const definition = createTestSubgraphData({
        id: subgraphId,
        name: 'Background definition',
        inputs: [
          {
            id: '00000000-0000-4000-8000-0000000001a0',
            name: 'backgroundSlot',
            type: 'INT',
          },
        ],
      })
      const background = createTestRootGraph()
      const backgroundSubgraph = background.createSubgraph({
        ...definition,
        name: 'Live version',
        inputs: [],
      })
      const nodeDef = createNodeDefV1({
        name: subgraphId,
        display_name: 'Background subgraph',
        category: 'subgraph',
      })
      useLitegraphService().registerSubgraphNodeDef(
        nodeDef,
        backgroundSubgraph,
        subgraphInstanceData(subgraphId),
      )

      if (derived) {
        const Registered = LiteGraph.registered_node_types[subgraphId]
        assert.exists(Registered)
        class DerivedSubgraphNode extends Registered {}
        LiteGraph.registerNodeType(subgraphId, DerivedSubgraphNode)
      }

      const activeGraph = createTestRootGraph()
      Reflect.set(app, 'rootGraph', activeGraph)
      app.canvas.graph = activeGraph
      useCanvasStore().canvas = fromPartial<LGraphCanvas>(app.canvas)
      activeGraph.events.addEventListener('subgraph-created', (e) =>
        useSubgraphService().registerNewSubgraph(
          e.detail.subgraph,
          e.detail.data,
        ),
      )
      const workflowStore = useWorkflowStore()
      const other = createTestRootGraph()
      const duplicate = { ...definition, name: 'Other version' }
      other.createSubgraph(duplicate)
      Reflect.set(workflowStore, 'openWorkflows', [
        fromPartial<LoadedComfyWorkflow>({
          graph: other,
          activeState: savedWorkflow([duplicate]),
        }),
        fromPartial<LoadedComfyWorkflow>({
          graph: background,
          activeState: savedWorkflow([definition]),
        }),
      ])

      const node = useLitegraphService().addNodeOnGraph(nodeDef, {
        pos: [10, 20],
      })

      assert.instanceOf(node, SubgraphNode)
      expect(activeGraph.nodes).toContain(node)
      expect(node.subgraph).not.toBe(backgroundSubgraph)
      expect(node.subgraph.id).not.toBe(subgraphId)
      expect(activeGraph.subgraphs.get(node.subgraph.id)).toBe(node.subgraph)
      expect(node.subgraph.name).toBe('Background definition')
      expect(node.inputs.map(inputName)).toEqual(['backgroundSlot'])
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it('reports and returns null and rolls back nested copies when final sizing throws', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000162'
    const child = createTestSubgraphData({ name: 'Nested' })
    const definition = createTestSubgraphData({
      id: subgraphId,
      nodes: [{ ...subgraphInstanceData(child.id), id: 1, properties: {} }],
    })
    const nodeDef = createNodeDefV1({ name: subgraphId, category: 'subgraph' })
    const background = createTestRootGraph()
    useLitegraphService().registerSubgraphNodeDef(
      nodeDef,
      background.createSubgraph(definition),
      subgraphInstanceData(subgraphId),
    )
    const activeGraph = createTestRootGraph()
    Reflect.set(app, 'rootGraph', activeGraph)
    app.canvas.graph = activeGraph
    useCanvasStore().canvas = fromPartial<LGraphCanvas>(app.canvas)
    Reflect.set(useWorkflowStore(), 'openWorkflows', [
      fromPartial<LoadedComfyWorkflow>({
        graph: background,
        activeState: savedWorkflow([definition, child]),
      }),
    ])
    activeGraph.events.addEventListener('subgraph-created', (e) =>
      useSubgraphService().registerNewSubgraph(
        e.detail.subgraph,
        e.detail.data,
      ),
    )
    const original = useLitegraphService().addNodeOnGraph(nodeDef)
    assert.instanceOf(original, SubgraphNode)
    const before = [...activeGraph.subgraphs]
    expect(before).toHaveLength(2)
    const failure = new Error('resize failed')
    activeGraph.events.addEventListener(
      'node:added',
      ({ detail: { node } }) => {
        node.onAfterGraphConfigured = () => {
          node.onResize = () => {
            throw failure
          }
        }
      },
      { once: true },
    )
    expect(useLitegraphService().addNodeOnGraph(nodeDef)).toBeNull()
    expect(activeGraph.nodes).toEqual([original])
    expect([...activeGraph.subgraphs]).toEqual(before)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ cause: failure }),
      expect.objectContaining({
        errorType: 'failure_copying_foreign_subgraph',
      }),
    )
  })

  it('reports and returns null when inserting the copy throws', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000162'
    const definition = createTestSubgraphData({ id: subgraphId })
    const nodeDef = createNodeDefV1({ name: subgraphId, category: 'subgraph' })
    const background = createTestRootGraph()
    useLitegraphService().registerSubgraphNodeDef(
      nodeDef,
      background.createSubgraph(definition),
      subgraphInstanceData(subgraphId),
    )
    const activeGraph = createTestRootGraph()
    Reflect.set(app, 'rootGraph', activeGraph)
    app.canvas.graph = activeGraph
    useCanvasStore().canvas = fromPartial<LGraphCanvas>(app.canvas)
    Reflect.set(useWorkflowStore(), 'openWorkflows', [
      fromPartial<LoadedComfyWorkflow>({
        graph: background,
        activeState: savedWorkflow([definition]),
      }),
    ])
    const failure = new Error('insert failed')
    vi.mocked(app.canvas.emitBeforeChange).mockImplementationOnce(() => {
      throw failure
    })

    expect(useLitegraphService().addNodeOnGraph(nodeDef)).toBeNull()
    expect(activeGraph.nodes).toEqual([])
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ cause: failure }),
      expect.objectContaining({
        errorType: 'failure_copying_foreign_subgraph',
      }),
    )
  })

  it('still refuses when no open workflow defines the subgraph', () => {
    const subgraphId = '00000000-0000-4000-8000-000000000161'
    const backgroundSubgraph = createTestRootGraph().createSubgraph(
      createTestSubgraphData({ id: subgraphId }),
    )
    const nodeDef = createNodeDefV1({ name: subgraphId, category: 'subgraph' })
    useLitegraphService().registerSubgraphNodeDef(
      nodeDef,
      backgroundSubgraph,
      subgraphInstanceData(subgraphId),
    )
    const activeGraph = createTestRootGraph()
    Reflect.set(app, 'rootGraph', activeGraph)
    Reflect.set(useWorkflowStore(), 'openWorkflows', [])

    expect(useLitegraphService().addNodeOnGraph(nodeDef)).toBeNull()
    expect(activeGraph.nodes).toEqual([])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_creating_subgraph_node_target_missing',
      }),
    )
  })
})

describe('useLitegraphService().registerNodeDef slot text', () => {
  const nodeName = 'TestBackendSlotText'

  const nodeDef: ComfyNodeDefV1 = {
    name: nodeName,
    display_name: 'Test Backend Slot Text',
    category: 'testing',
    python_module: 'nodes',
    description: '',
    input: {
      required: {
        seed: ['INT', { display_name: 'Live Seed Label', default: 0 }],
        mask: ['MASK', { display_name: 'Live Mask Label' }],
      },
    },
    output: ['LATENT', 'FLOAT'],
    output_name: ['Live Latent Name', 'FLOAT'],
    output_node: false,
  }

  function mergeBundledSlotText(text: string | null) {
    i18n.global.mergeLocaleMessage('en', {
      nodeDefs: {
        [nodeName]: {
          inputs: { seed: { name: text }, mask: { name: text } },
          outputs: { 0: { name: text } },
        },
      },
    })
  }

  beforeEach(async () => {
    mergeBundledSlotText('stale bundled label')
    mergeCustomNodesI18n({
      en: {
        nodeDefs: {
          [nodeName]: {
            inputs: { mask: { name: 'Translated Mask Label' } },
            outputs: { 1: { name: 'Confidence' } },
          },
        },
      },
    })
    await useLitegraphService().registerNodeDef(nodeName, nodeDef)
  })

  afterEach(() => {
    mergeCustomNodesI18n({})
    i18n.global.setLocaleMessage('en', cloneDeep(enMessages))
  })

  it('labels widgets, sockets and outputs from the live backend', () => {
    const node = LiteGraph.createNode(nodeName)
    const localizedName = (name: string) =>
      node?.inputs.find((input) => input.name === name)?.localized_name
    const mask = node?.inputs.find((input) => input.name === 'mask')

    expect(node?.widgets?.[0]?.label).toBe('Live Seed Label')
    expect(localizedName('seed')).toBe('Live Seed Label')
    expect(mask?.label || mask?.localized_name || mask?.name).toBe(
      'Translated Mask Label',
    )
    expect(node?.outputs[0]?.localized_name).toBe('Live Latent Name')
  })

  it('uses a custom translation when the output name matches its type', () => {
    const node = LiteGraph.createNode(nodeName)

    expect(node?.outputs[1]?.localized_name).toBe('Confidence')
  })
})

describe('useLitegraphService().registerNodeDef slot text (non-en)', () => {
  const nodeName = 'TestNonEnSlotText'

  const nodeDef: ComfyNodeDefV1 = {
    name: nodeName,
    display_name: 'Test Non En Slot Text',
    category: 'testing',
    python_module: 'nodes',
    description: '',
    input: {
      required: {
        seed: ['INT', { display_name: 'Live Seed Label', default: 0 }],
        mask: ['MASK', { display_name: 'Live Mask Label' }],
      },
    },
    output: ['LATENT', 'FLOAT', 'FLOAT'],
    output_name: ['Live Latent Name', 'FLOAT', 'FLOAT'],
    output_node: false,
  }

  beforeEach(async () => {
    i18n.global.mergeLocaleMessage('en', {
      nodeDefs: {
        [nodeName]: {
          inputs: { seed: { name: 'stale en snapshot' } },
          outputs: { 0: { name: 'stale en snapshot' } },
        },
      },
    })
    i18n.global.mergeLocaleMessage('zh', {
      dataTypes: { FLOAT: '浮点' },
      nodeDefs: {
        [nodeName]: {
          inputs: { mask: { name: '翻译遮罩' } },
          outputs: { 1: { name: '置信度' } },
        },
      },
    })
    i18n.global.locale.value = 'zh'
    await useLitegraphService().registerNodeDef(nodeName, nodeDef)
  })

  afterEach(() => {
    i18n.global.locale.value = 'en'
    i18n.global.setLocaleMessage('zh', cloneDeep(zhMessages))
    i18n.global.setLocaleMessage('en', cloneDeep(enMessages))
  })

  it('prefers the translation over the live backend value', () => {
    const node = LiteGraph.createNode(nodeName)
    const mask = node?.inputs.find((input) => input.name === 'mask')

    expect(mask?.localized_name).toBe('翻译遮罩')
  })

  it('uses the translated type only for the output without a translation', () => {
    const node = LiteGraph.createNode(nodeName)

    expect(node?.outputs[1]?.localized_name).toBe('置信度')
    expect(node?.outputs[2]?.localized_name).toBe('浮点')
  })

  it('falls back to the live backend value, not the en snapshot', () => {
    const node = LiteGraph.createNode(nodeName)
    const seed = node?.inputs.find((input) => input.name === 'seed')

    expect(node?.widgets?.[0]?.label).toBe('Live Seed Label')
    expect(seed?.localized_name).toBe('Live Seed Label')
    expect(node?.outputs[0]?.localized_name).toBe('Live Latent Name')
  })
})

describe('useLitegraphService().registerNodeDef custom widget metadata', () => {
  const nodeName = 'TestFrozenCustomWidget'
  const widgetType = 'FROZEN_CUSTOM_WIDGET'
  let retainedWidget: IBaseWidget

  beforeEach(async () => {
    useWidgetStore().registerCustomWidgets({
      [widgetType]: (node, inputName) => {
        retainedWidget = Object.preventExtensions({
          name: inputName,
          type: 'legacy_test',
          value: 0,
          options: {},
          y: 0,
        })
        node.widgets ??= []
        node.widgets.push(retainedWidget)
        return retainedWidget
      },
    })
    await useLitegraphService().registerNodeDef(nodeName, {
      name: nodeName,
      display_name: 'Test Frozen Custom Widget',
      category: 'testing',
      python_module: 'nodes',
      description: '',
      input: {
        required: {
          custom: [
            widgetType,
            {
              display_name: 'Live Custom Label',
              default: 0,
              advanced: true,
              hidden: true,
            },
          ],
        },
      },
      output: [],
      output_name: [],
      output_node: false,
    })
  })

  it('applies metadata to the concrete widget stored on the node', () => {
    const node = LiteGraph.createNode(nodeName)
    const widget = node?.widgets?.[0]

    expect(widget).not.toBe(retainedWidget)
    expect(widget?.label).toBe('Live Custom Label')
    expect(widget?.options.advanced).toBe(true)
    expect(widget?.options.hidden).toBe(true)
    expect(widget?.hidden).toBe(true)
  })
})

describe('canvas image context menu', () => {
  it.for([
    { state: 'selected', imageIndex: 0, overIndex: null },
    { state: 'hovered', imageIndex: null, overIndex: 0 },
  ])(
    'offers image actions for the $state image at index zero',
    async (state) => {
      const nodeName = 'TestFirstImageMenu'
      await useLitegraphService().registerNodeDef(
        nodeName,
        createNodeDefV1({ name: nodeName }),
      )
      const node = LiteGraph.createNode(nodeName)
      assert.exists(node)
      const image = document.createElement('img')
      image.src = 'http://localhost/view?filename=first.png'
      node.imgs = [image]
      node.imageIndex = state.imageIndex
      node.overIndex = state.overIndex
      const options: (IContextMenuValue | null)[] = []

      node.getExtraMenuOptions?.(app.canvas, options)

      expect(options).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ content: 'Open Image' }),
          expect.objectContaining({ content: 'Copy Image' }),
          expect.objectContaining({ content: 'Save Image' }),
        ]),
      )
    },
  )
  it('offers the preview display choices in the canvas menu', async () => {
    const nodeName = 'TestPreviewDisplayMenu'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({ name: nodeName }),
    )
    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    node.widgets ??= []
    node.widgets.push({
      name: CANVAS_IMAGE_PREVIEW_WIDGET,
      type: 'custom',
      value: undefined,
      options: {},
      y: 0,
    })
    const options: (IContextMenuValue | null)[] = []

    node.getExtraMenuOptions?.(app.canvas, options)

    expect(
      options
        .map((option) => option?.content)
        .filter((content) => content?.includes('Preview')),
    ).toEqual(['Show Preview Zone', 'Hide Preview'])
  })
})

describe('canvas Copy Image action', () => {
  it('preserves original bounds when clipboard requires PNG conversion', async () => {
    const nodeName = 'TestOriginalImageCopy'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({ name: nodeName }),
    )
    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    const display = document.createElement('img')
    display.src = 'blob:display-copy'
    display.dataset.fullSrc = 'http://localhost/view?filename=original.webp'
    display.width = 1024
    display.height = 512
    node.imgs = [display]
    node.imageIndex = 0
    const original = document.createElement('img')
    original.width = 4096
    original.height = 2048
    vi.spyOn(original, 'decode').mockResolvedValue(undefined)
    vi.stubGlobal('createImageBitmap', undefined)
    vi.spyOn(globalThis, 'Image').mockImplementation(function () {
      return original
    })
    const context = createMockCanvasRenderingContext2D()
    stubCanvasGetContext(context)
    let bounds: number[] = []
    const png = new Blob(['original pixels'], { type: 'image/png' })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      function (this: HTMLCanvasElement, callback) {
        bounds = [this.width, this.height]
        callback(png)
      },
    )
    vi.mocked(fetch).mockResolvedValue(
      new Response(new Blob(['original'], { type: 'image/webp' })),
    )
    const write = vi
      .spyOn(navigator.clipboard, 'write')
      .mockResolvedValue(undefined)
    const options: (IContextMenuValue | null)[] = []
    node.getExtraMenuOptions?.(app.canvas, options)
    const copy = options.find((option) => option?.content === 'Copy Image')
    assert.exists(copy?.callback)

    await copy.callback.call(document.createElement('div'))

    expect(fetch).toHaveBeenCalledWith(
      new URL('http://localhost/view?filename=original.webp'),
    )
    expect(bounds).toEqual([4096, 2048])
    expect(write).toHaveBeenCalledOnce()
    const copied = await write.mock.calls[0][0][0].getType('image/png')
    expect(await copied.text()).toBe('original pixels')
  })
})

describe('automatic value control opt-out for custom nodes', () => {
  it('keeps the seed and other widget values when a workflow reloads', async () => {
    const nodeName = 'TestCustomNodeWithoutValueControl'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({
        name: nodeName,
        python_module: 'custom_nodes.test',
        input: {
          required: {
            seed: ['INT', { default: 0, control_after_generate: false }],
            steps: ['INT', { default: 20 }],
          },
        },
      }),
    )
    const node = LiteGraph.createNode(nodeName)!
    expect(node.widgets?.map(({ name }) => name)).toEqual(['seed', 'steps'])
    node.widgets![0].value = 12345
    node.widgets![1].value = 30

    const saved = node.serialize()
    expect(saved.widgets_values).toEqual([12345, 30])

    const reloaded = LiteGraph.createNode(nodeName)!
    reloaded.configure(saved)
    expect(reloaded.widgets?.map(({ name, value }) => [name, value])).toEqual([
      ['seed', 12345],
      ['steps', 30],
    ])
  })
})

describe('configuring a generated node from a saved payload', () => {
  const nodeName = 'TestConfigurePayloadOwnership'

  beforeEach(async () => {
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({
        name: nodeName,
        input: {
          required: {
            image: ['IMAGE', {}],
            steps: ['INT', { default: 20 }],
          },
        },
      }),
    )
  })

  function savedNode(): ISerialisedNode {
    return {
      id: 7,
      type: nodeName,
      pos: [40, 60],
      size: [300, 120],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: [33],
    }
  }

  function savedGraph(id: string): ISerialisedGraph {
    return {
      id,
      revision: 0,
      last_node_id: 7,
      last_link_id: 0,
      nodes: [savedNode()],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
    }
  }

  it('leaves the caller payload untouched when a graph loads it', () => {
    const saved = savedGraph('00000000-0000-4000-8000-0000000000c7')
    const before = structuredClone(saved)

    const graph = createTestRootGraph()
    graph.configure(saved)

    expect({
      steps: graph.nodes[0].widgets?.find((w) => w.name === 'steps')?.value,
      saved,
    }).toEqual({ steps: 33, saved: before })
  })

  it('leaves a caller graph payload untouched when it loads during another graph load', () => {
    const held = savedGraph('00000000-0000-4000-8000-0000000000c8')
    const before = structuredClone(held)
    const outer = createTestRootGraph()
    const inner = createTestRootGraph()
    outer.onConfigure = () => inner.configure(held)

    outer.configure(savedGraph('00000000-0000-4000-8000-0000000000c9'))
    inner.nodes[0].widgets_values?.splice(0, 1, 99)

    expect({
      steps: inner.nodes[0].widgets?.find((w) => w.name === 'steps')?.value,
      held,
    }).toEqual({ steps: 33, held: before })
  })

  it('keeps the position of a widget input the saved node leaves out', () => {
    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    const steps = node.inputs.find((input) => input.name === 'steps')
    assert.exists(steps)
    steps.pos = [20, 60]

    node.configure(savedNode())

    expect(node.inputs.find((input) => input.name === 'steps')?.pos).toEqual([
      20, 60,
    ])
  })

  it('leaves the caller payload untouched when a node configures from it', () => {
    const saved = savedNode()
    const before = structuredClone(saved)

    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    node.configure(saved)

    expect({
      steps: node.widgets?.find((w) => w.name === 'steps')?.value,
      saved,
    }).toEqual({ steps: 33, saved: before })
  })
})

describe('addInputs ordering with forceInput', () => {
  it('preserves declaration order when forceInput is in the middle', async () => {
    const nodeDef = createNodeDefV1({
      name: 'ForceInputMiddle',
      input: {
        required: {
          seed: ['INT', { default: 0 }],
          image: ['IMAGE', {}],
          steps: ['INT', { default: 20 }],
        },
      },
      input_order: { required: ['seed', 'image', 'steps'] },
    })

    await useLitegraphService().registerNodeDef('ForceInputMiddle', nodeDef)
    const node = LiteGraph.createNode('ForceInputMiddle')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'seed',
      'image',
      'steps',
    ])
  })

  it('preserves order with forceInput INT between widget inputs', async () => {
    const nodeDef = createNodeDefV1({
      name: 'ForceInputBetween',
      input: {
        required: {
          cfg: ['FLOAT', { default: 7 }],
          forced_seed: ['INT', { default: 0, forceInput: true }],
          steps: ['INT', { default: 20 }],
        },
      },
      input_order: { required: ['cfg', 'forced_seed', 'steps'] },
    })

    await useLitegraphService().registerNodeDef('ForceInputBetween', nodeDef)
    const node = LiteGraph.createNode('ForceInputBetween')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'cfg',
      'forced_seed',
      'steps',
    ])
  })

  it('preserves order with multiple interspersed forceInput inputs', async () => {
    const nodeDef = createNodeDefV1({
      name: 'MultiForceInput',
      input: {
        required: {
          width: ['INT', { default: 512 }],
          model: ['MODEL', {}],
          height: ['INT', { default: 512 }],
          clip: ['CLIP', {}],
          steps: ['INT', { default: 20 }],
        },
      },
      input_order: {
        required: ['width', 'model', 'height', 'clip', 'steps'],
      },
    })

    await useLitegraphService().registerNodeDef('MultiForceInput', nodeDef)
    const node = LiteGraph.createNode('MultiForceInput')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'width',
      'model',
      'height',
      'clip',
      'steps',
    ])
  })

  it('keeps all-widget input order unchanged', async () => {
    const nodeDef = createNodeDefV1({
      name: 'AllWidgets',
      input: {
        required: {
          seed: ['INT', { default: 0 }],
          cfg: ['FLOAT', { default: 7 }],
          steps: ['INT', { default: 20 }],
        },
      },
      input_order: { required: ['seed', 'cfg', 'steps'] },
    })

    await useLitegraphService().registerNodeDef('AllWidgets', nodeDef)
    const node = LiteGraph.createNode('AllWidgets')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'seed',
      'cfg',
      'steps',
    ])
  })

  it('keeps all-socket input order unchanged', async () => {
    const nodeDef = createNodeDefV1({
      name: 'AllSockets',
      input: {
        required: {
          model: ['MODEL', {}],
          clip: ['CLIP', {}],
          vae: ['VAE', {}],
        },
      },
      input_order: { required: ['model', 'clip', 'vae'] },
    })

    await useLitegraphService().registerNodeDef('AllSockets', nodeDef)
    const node = LiteGraph.createNode('AllSockets')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'model',
      'clip',
      'vae',
    ])
  })
})
