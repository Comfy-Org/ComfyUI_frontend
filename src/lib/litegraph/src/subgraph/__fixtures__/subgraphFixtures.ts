// oxlint-disable no-empty-pattern
import type {
  LGraph,
  Subgraph,
  SubgraphEventMap,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'

import { test as baseTest } from '@/lib/litegraph/src/__fixtures__/testExtensions'

const test = baseTest.extend({
  subgraphState: [
    async ({}, use) => {
      resetSubgraphFixtureState()
      await use(undefined)
    },
    { auto: true },
  ],
})
import {
  createTestRootGraph,
  createEventCapture,
  createNestedSubgraphs,
  resetSubgraphFixtureState,
  createTestSubgraph,
  createTestSubgraphNode,
} from './subgraphHelpers'
import type { EventCapture } from './subgraphHelpers'

interface SubgraphFixtures {
  emptySubgraph: Subgraph

  simpleSubgraph: Subgraph

  complexSubgraph: Subgraph

  nestedSubgraph: ReturnType<typeof createNestedSubgraphs>

  subgraphWithNode: {
    subgraph: Subgraph
    subgraphNode: SubgraphNode
    parentGraph: LGraph
  }

  eventCapture: {
    subgraph: Subgraph
    capture: EventCapture<SubgraphEventMap>
  }
}

export const subgraphTest = test.extend<SubgraphFixtures>({
  emptySubgraph: async ({}, use) => {
    const subgraph = createTestSubgraph({
      name: 'Empty Test Subgraph',
      inputCount: 0,
      outputCount: 0,
      nodeCount: 0,
    })

    await use(subgraph)
  },

  simpleSubgraph: async ({}, use) => {
    const subgraph = createTestSubgraph({
      name: 'Simple Test Subgraph',
      inputs: [{ name: 'input', type: 'number' }],
      outputs: [{ name: 'output', type: 'number' }],
      nodeCount: 2,
    })

    await use(subgraph)
  },

  complexSubgraph: async ({}, use) => {
    const subgraph = createTestSubgraph({
      name: 'Complex Test Subgraph',
      inputs: [
        { name: 'data', type: 'number' },
        { name: 'control', type: 'boolean' },
        { name: 'text', type: 'string' },
      ],
      outputs: [
        { name: 'result', type: 'number' },
        { name: 'status', type: 'boolean' },
      ],
      nodeCount: 5,
    })

    await use(subgraph)
  },

  nestedSubgraph: async ({}, use) => {
    const nested = createNestedSubgraphs({
      depth: 3,
      nodesPerLevel: 2,
      inputsPerSubgraph: 1,
      outputsPerSubgraph: 1,
    })

    await use(nested)
  },

  subgraphWithNode: async ({}, use) => {
    const subgraph = createTestSubgraph({
      name: 'Subgraph With Node',
      inputs: [{ name: 'input', type: '*' }],
      outputs: [{ name: 'output', type: '*' }],
      nodeCount: 1,
    })

    const parentGraph = createTestRootGraph()
    const subgraphNode = createTestSubgraphNode(subgraph, {
      parentGraph,
      pos: [200, 200],
      size: [180, 80],
    })

    parentGraph.add(subgraphNode)

    await use({
      subgraph,
      subgraphNode,
      parentGraph,
    })
  },

  eventCapture: async ({}, use) => {
    const subgraph = createTestSubgraph({
      name: 'Event Test Subgraph',
    })

    const capture = createEventCapture<SubgraphEventMap>(subgraph.events, [
      'adding-input',
      'input-added',
      'removing-input',
      'renaming-input',
      'adding-output',
      'output-added',
      'removing-output',
      'renaming-output',
    ])

    await use({ subgraph, capture })

    capture.cleanup()
  },
})
