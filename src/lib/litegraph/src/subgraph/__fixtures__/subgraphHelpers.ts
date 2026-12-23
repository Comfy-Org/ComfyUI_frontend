import type { LGraphEventMap } from '@comfyorg/graph-model/LGraphEventMap'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { expect } from 'vitest'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import type {
  ExportedSubgraph,
  ExportedSubgraphInstance,
  ISlotType,
  UUID,
} from '@/lib/litegraph/src/litegraph'
import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
  Subgraph,
} from '@/lib/litegraph/src/litegraph'

import { subgraphComplexPromotion1 } from './subgraphComplexPromotion1'

const FIXTURE_STRING_CONCAT_TYPE = 'Fixture/StringConcatenate'
const FIXTURE_TEST_NODE_TYPE = 'Fixture/TestNode'
const FIXTURE_UUID_PREFIX = '00000000-0000-4000-8000-'

let fixtureUuidSequence = 1

class FixtureStringConcatenateNode extends LGraphNode {
  constructor() {
    super('StringConcatenate')
    const input = this.addInput('string_a', 'STRING')
    input.widget = { name: 'string_a' }
    this.addOutput('STRING', 'STRING')
    this.addWidget('text', 'string_a', '', () => {})
    this.addWidget('text', 'string_b', '', () => {})
    this.addWidget('text', 'delimiter', '', () => {})
  }
}

class FixtureTestNode extends LGraphNode {
  constructor(title = 'Test Node') {
    super(title, FIXTURE_TEST_NODE_TYPE)
    this.addInput('in', '*')
    this.addOutput('out', '*')
  }
}

export function cleanupComplexPromotionFixtureNodeType(): void {
  if (!(FIXTURE_STRING_CONCAT_TYPE in LiteGraph.registered_node_types)) return
  LiteGraph.unregisterNodeType(FIXTURE_STRING_CONCAT_TYPE)
}

function nextFixtureUuid(): UUID {
  const suffix = fixtureUuidSequence.toString(16).padStart(12, '0')
  fixtureUuidSequence += 1
  return `${FIXTURE_UUID_PREFIX}${suffix}`
}

export function resetSubgraphFixtureState(): void {
  fixtureUuidSequence = 1
  cleanupComplexPromotionFixtureNodeType()
  if (FIXTURE_TEST_NODE_TYPE in LiteGraph.registered_node_types) {
    LiteGraph.unregisterNodeType(FIXTURE_TEST_NODE_TYPE)
  }
}

export function enableSubgraphNodeCreation(rootGraph: LGraph): () => void {
  const registrations = new Map<string, typeof LGraphNode>()
  const listener = (
    e: CustomEvent<LGraphEventMap['subgraph-created']>,
  ): void => {
    const { subgraph } = e.detail
    class TestSubgraphNode extends SubgraphNode {
      constructor() {
        super(rootGraph, subgraph, {
          id: -1,
          type: subgraph.id,
          pos: [0, 0],
          size: [100, 100],
          inputs: [],
          outputs: [],
          flags: {},
          mode: 0,
          order: 0,
        })
      }
    }
    LiteGraph.registered_node_types[subgraph.id] = TestSubgraphNode
    registrations.set(subgraph.id, TestSubgraphNode)
  }
  rootGraph.events.addEventListener('subgraph-created', listener)

  return () => {
    rootGraph.events.removeEventListener('subgraph-created', listener)
    for (const [type, constructor] of registrations) {
      if (LiteGraph.registered_node_types[type] === constructor) {
        delete LiteGraph.registered_node_types[type]
      }
    }
  }
}

export function createTestRootGraph(id: UUID = nextFixtureUuid()): LGraph {
  const graph = new LGraph()
  graph.id = id
  return graph
}

interface TestSubgraphOptions {
  rootGraph?: LGraph
  rootGraphId?: UUID
  id?: UUID
  name?: string
  nodeCount?: number
  inputCount?: number
  outputCount?: number
  inputs?: Array<{ name: string; type: ISlotType }>
  outputs?: Array<{ name: string; type: ISlotType }>
}

interface TestSubgraphNodeOptions {
  parentGraph?: LGraph | Subgraph
  id?: SerializedNodeId
  pos?: [number, number]
  size?: [number, number]
}

interface BoundaryLinkedSubgraphOptions {
  rootGraph?: LGraph
  hostId?: SerializedNodeId
  interiorId?: SerializedNodeId
  boundaryName?: string
  inputName?: string
  hostTitle?: string
  interiorType?: string
}

export interface BoundaryLinkedSubgraphFixture {
  rootGraph: LGraph
  subgraph: Subgraph
  host: SubgraphNode
  interior: LGraphNode
}

interface NestedSubgraphOptions {
  depth?: number
  nodesPerLevel?: number
  inputsPerSubgraph?: number
  outputsPerSubgraph?: number
}

interface SubgraphStructureExpectation {
  inputCount?: number
  outputCount?: number
  nodeCount?: number
  name?: string
  hasInputNode?: boolean
  hasOutputNode?: boolean
}

interface CapturedEvent<T = unknown> {
  type: string
  detail: T
  timestamp: number
}

export interface EventCapture<TEventMap extends object> {
  events: CapturedEvent<TEventMap[keyof TEventMap]>[]
  clear: () => void
  cleanup: () => void
  getEventsByType: <K extends keyof TEventMap & string>(
    type: K,
  ) => CapturedEvent<TEventMap[K]>[]
}

export function createTestSubgraph(
  options: TestSubgraphOptions = {},
): Subgraph {
  if (options.rootGraph && options.rootGraphId) {
    throw new Error(
      "Cannot specify both 'rootGraph' and 'rootGraphId'. Choose one.",
    )
  }

  if (options.inputs && options.inputCount) {
    throw new Error(
      `Cannot specify both 'inputs' array and 'inputCount'. Choose one approach.`,
    )
  }

  if (options.outputs && options.outputCount) {
    throw new Error(
      `Cannot specify both 'outputs' array and 'outputCount'. Choose one approach.`,
    )
  }
  const rootGraph =
    options.rootGraph ?? createTestRootGraph(options.rootGraphId)

  const subgraphData: ExportedSubgraph = {
    version: 1,
    revision: 0,
    state: {
      lastNodeId: 0,
      lastLinkId: 0,
      lastGroupId: 0,
      lastRerouteId: 0,
    },
    nodes: [],
    links: [],
    groups: [],
    config: {},
    definitions: { subgraphs: [] },

    id: options.id ?? nextFixtureUuid(),
    name: options.name || 'Test Subgraph',

    inputNode: {
      id: SUBGRAPH_INPUT_ID,
      bounding: [10, 100, 150, 126],
      pinned: false,
    },
    outputNode: {
      id: SUBGRAPH_OUTPUT_ID,
      bounding: [400, 100, 140, 126],
      pinned: false,
    },

    inputs: [],
    outputs: [],
    widgets: [],
  }

  const subgraph = new Subgraph(rootGraph, subgraphData)

  if (options.inputs) {
    for (const input of options.inputs) {
      subgraph.addInput(input.name, String(input.type))
    }
  } else if (options.inputCount) {
    for (let i = 0; i < options.inputCount; i++) {
      subgraph.addInput(`input_${i}`, '*')
    }
  }

  if (options.outputs) {
    for (const output of options.outputs) {
      subgraph.addOutput(output.name, String(output.type))
    }
  } else if (options.outputCount) {
    for (let i = 0; i < options.outputCount; i++) {
      subgraph.addOutput(`output_${i}`, '*')
    }
  }

  if (options.nodeCount) {
    LiteGraph.registered_node_types[FIXTURE_TEST_NODE_TYPE] ??= FixtureTestNode
    for (let i = 0; i < options.nodeCount; i++) {
      subgraph.add(new FixtureTestNode(`Test Node ${i}`))
    }
  }

  return subgraph
}

export function createTestSubgraphNode(
  subgraph: Subgraph,
  options: TestSubgraphNodeOptions = {},
): SubgraphNode {
  const parentGraph = options.parentGraph ?? subgraph.rootGraph

  const instanceData: ExportedSubgraphInstance = {
    id: options.id ?? parentGraph.state.lastNodeId + 1,
    type: subgraph.id,
    pos: options.pos || [100, 100],
    size: options.size || [200, 100],
    inputs: [],
    outputs: [],
    properties: {},
    flags: {},
    mode: 0,
    order: 0,
  }

  const subgraphNode = new SubgraphNode(parentGraph, subgraph, instanceData)
  reserveIdOfNodeNotAddedToGraph(parentGraph, subgraphNode)
  return subgraphNode
}

function reserveIdOfNodeNotAddedToGraph(
  parentGraph: LGraph,
  node: SubgraphNode,
): void {
  const numericId = Number(node.id)
  if (Number.isInteger(numericId) && numericId > parentGraph.state.lastNodeId) {
    parentGraph.state.lastNodeId = numericId
  }
}

export function registerTestSubgraphNodeTypes(rootGraph: LGraph): void {
  rootGraph.events.addEventListener('subgraph-created', (event) => {
    const subgraph = event.detail.subgraph
    class TestSubgraphNode extends SubgraphNode {
      constructor() {
        super(rootGraph, subgraph, {
          id: -1,
          type: subgraph.id,
          pos: [0, 0],
          size: [100, 100],
          inputs: [],
          outputs: [],
          flags: {},
          order: 0,
          mode: 0,
        })
      }
    }
    LiteGraph.registerNodeType(subgraph.id, TestSubgraphNode)
  })
}

export function createBoundaryLinkedSubgraph({
  rootGraph = createTestRootGraph(),
  hostId = 12,
  interiorId = 5,
  boundaryName = 'seed',
  inputName = 'seed_input',
  hostTitle = 'Host Subgraph',
  interiorType = 'InteriorNode',
}: BoundaryLinkedSubgraphOptions = {}): BoundaryLinkedSubgraphFixture {
  const subgraph = createTestSubgraph({
    rootGraph,
    inputs: [{ name: boundaryName, type: '*' }],
  })
  const host = createTestSubgraphNode(subgraph, { id: hostId })
  host.title = hostTitle
  rootGraph.add(host)

  const interior = new LGraphNode(interiorType)
  interior.id = toNodeId(interiorId)
  const input = interior.addInput(inputName, '*')
  subgraph.add(interior)
  subgraph.inputNode.slots[0].connect(input, interior)

  return { rootGraph, subgraph, host, interior }
}

export function setupComplexPromotionFixture(): {
  graph: LGraph
  subgraph: Subgraph
  hostNode: SubgraphNode
} {
  const fixture = structuredClone(subgraphComplexPromotion1)
  const subgraphData = fixture.definitions?.subgraphs?.[0]
  if (!subgraphData)
    throw new Error('Expected fixture to contain one subgraph definition')

  cleanupComplexPromotionFixtureNodeType()
  LiteGraph.registerNodeType(
    FIXTURE_STRING_CONCAT_TYPE,
    FixtureStringConcatenateNode,
  )

  for (const node of subgraphData.nodes as Array<{ type: string }>) {
    if (node.type === 'StringConcatenate')
      node.type = FIXTURE_STRING_CONCAT_TYPE
  }

  const hostNodeData = fixture.nodes.find((node) => node.id === 21)
  if (!hostNodeData)
    throw new Error('Expected fixture to contain subgraph instance node id 21')

  const graph = createTestRootGraph()
  const subgraph = graph.createSubgraph(subgraphData)
  const hostNode = new SubgraphNode(graph, subgraph, hostNodeData)
  graph.add(hostNode)

  return {
    graph,
    subgraph,
    hostNode,
  }
}

export function createNestedSubgraphs(options: NestedSubgraphOptions = {}) {
  const {
    depth = 2,
    nodesPerLevel = 2,
    inputsPerSubgraph = 1,
    outputsPerSubgraph = 1,
  } = options

  const rootGraph = createTestRootGraph()
  const subgraphs: Subgraph[] = []
  const subgraphNodes: SubgraphNode[] = []

  let currentParent = rootGraph

  for (let level = 0; level < depth; level++) {
    const subgraph = createTestSubgraph({
      rootGraph,
      name: `Level ${level} Subgraph`,
      nodeCount: nodesPerLevel,
      inputCount: inputsPerSubgraph,
      outputCount: outputsPerSubgraph,
    })

    subgraphs.push(subgraph)

    const subgraphNode = createTestSubgraphNode(subgraph, {
      parentGraph: currentParent,
      pos: [100 + level * 200, 100],
    })

    currentParent.add(subgraphNode)
    subgraphNodes.push(subgraphNode)

    currentParent = subgraph
  }

  return {
    rootGraph,
    subgraphs,
    subgraphNodes,
    depth,
    leafSubgraph: subgraphs.at(-1),
  }
}

export function assertSubgraphStructure(
  subgraph: Subgraph,
  expected: SubgraphStructureExpectation,
): void {
  if (expected.inputCount !== undefined) {
    expect(subgraph.inputs.length).toBe(expected.inputCount)
  }

  if (expected.outputCount !== undefined) {
    expect(subgraph.outputs.length).toBe(expected.outputCount)
  }

  if (expected.nodeCount !== undefined) {
    expect(subgraph.nodes.length).toBe(expected.nodeCount)
  }

  if (expected.name !== undefined) {
    expect(subgraph.name).toBe(expected.name)
  }

  if (expected.hasInputNode !== false) {
    expect(subgraph.inputNode).toBeDefined()
    expect(subgraph.inputNode.id).toBe(SUBGRAPH_INPUT_ID)
  }

  if (expected.hasOutputNode !== false) {
    expect(subgraph.outputNode).toBeDefined()
    expect(subgraph.outputNode.id).toBe(SUBGRAPH_OUTPUT_ID)
  }
}

export function verifyEventSequence<T = unknown>(
  capturedEvents: CapturedEvent<T>[],
  expectedSequence: string[],
): void {
  expect(capturedEvents.length).toBe(expectedSequence.length)

  for (const [i, element] of expectedSequence.entries()) {
    expect(capturedEvents[i].type).toBe(element)
  }

  for (let i = 1; i < capturedEvents.length; i++) {
    expect(
      capturedEvents[i].timestamp,
      'captured events are in timestamp order',
    ).toBeGreaterThanOrEqual(capturedEvents[i - 1].timestamp)
  }
}

export function createTestSubgraphData(
  overrides: Partial<ExportedSubgraph> = {},
): ExportedSubgraph {
  return {
    version: 1,
    revision: 0,
    state: {
      lastNodeId: 0,
      lastLinkId: 0,
      lastGroupId: 0,
      lastRerouteId: 0,
    },
    nodes: [],
    links: [],
    groups: [],
    config: {},
    definitions: { subgraphs: [] },

    id: nextFixtureUuid(),
    name: 'Test Data Subgraph',

    inputNode: {
      id: SUBGRAPH_INPUT_ID,
      bounding: [10, 100, 150, 126],
      pinned: false,
    },
    outputNode: {
      id: SUBGRAPH_OUTPUT_ID,
      bounding: [400, 100, 140, 126],
      pinned: false,
    },

    inputs: [],
    outputs: [],
    widgets: [],

    ...overrides,
  }
}

export function createEventCapture<TEventMap extends object = object>(
  eventTarget: EventTarget,
  eventTypes: Array<keyof TEventMap & string>,
): EventCapture<TEventMap> {
  const capturedEvents: CapturedEvent<TEventMap[keyof TEventMap]>[] = []
  const listeners: Array<() => void> = []

  for (const eventType of eventTypes) {
    const listener = (event: Event) => {
      capturedEvents.push({
        type: eventType,
        detail: (event as CustomEvent<TEventMap[typeof eventType]>).detail,
        timestamp: Date.now(),
      })
    }

    eventTarget.addEventListener(eventType, listener)
    listeners.push(() => eventTarget.removeEventListener(eventType, listener))
  }

  return {
    events: capturedEvents,
    clear: () => {
      capturedEvents.length = 0
    },
    cleanup: () => {
      for (const cleanup of listeners) cleanup()
    },
    getEventsByType: <K extends keyof TEventMap & string>(type: K) =>
      capturedEvents.filter((e) => e.type === type) as CapturedEvent<
        TEventMap[K]
      >[],
  }
}
