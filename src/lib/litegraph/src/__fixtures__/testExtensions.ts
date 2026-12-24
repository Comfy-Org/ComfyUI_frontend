import type {
  ISerialisedGraph,
  SerialisableGraph,
} from '@comfyorg/graph-model/serialisation'
// oxlint-disable no-empty-pattern
import { fromAny } from '@total-typescript/shoehorn'
import { test as baseTest } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/LGraph'

import floatingBranch from './assets/floatingBranch.json' with { type: 'json' }
import floatingLink from './assets/floatingLink.json' with { type: 'json' }
import linkedNodes from './assets/linkedNodes.json' with { type: 'json' }
import reroutesComplex from './assets/reroutesComplex.json' with { type: 'json' }
import { minimalSerializableGraph, oldSchemaGraph } from './assets/testGraphs'

interface LitegraphFixtures {
  minimalGraph: LGraph
  minimalSerializableGraph: SerialisableGraph
  oldSchemaGraph: ISerialisedGraph
  floatingLinkGraph: ISerialisedGraph
  linkedNodesGraph: ISerialisedGraph
  floatingBranchGraph: LGraph
  reroutesComplexGraph: LGraph
}

/** LiteGraph test fixtures. Each creates an LGraph from cloned data; LGraph singletons may still share some global state. */
export const test = baseTest.extend<LitegraphFixtures>({
  minimalGraph: async ({}, use) => {
    // Before each test function
    const serializable = structuredClone(minimalSerializableGraph)
    const lGraph = new LGraph(serializable)

    // use the fixture value
    await use(lGraph)
  },
  minimalSerializableGraph: structuredClone(minimalSerializableGraph),
  oldSchemaGraph: structuredClone(oldSchemaGraph),
  floatingLinkGraph: structuredClone(
    fromAny<ISerialisedGraph, unknown>(floatingLink),
  ),
  linkedNodesGraph: structuredClone(
    fromAny<ISerialisedGraph, unknown>(linkedNodes),
  ),

  floatingBranchGraph: async ({}, use) => {
    const cloned = structuredClone(
      fromAny<ISerialisedGraph, unknown>(floatingBranch),
    )
    const graph = new LGraph(cloned)
    await use(graph)
  },

  reroutesComplexGraph: async ({}, use) => {
    const cloned = structuredClone(
      fromAny<ISerialisedGraph, unknown>(reroutesComplex),
    )
    const graph = new LGraph(cloned)
    await use(graph)
  },
})
