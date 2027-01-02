import type {
  ISerializedGraph,
  SerializableGraph,
} from '@comfyorg/graph-model/serialisation'
// oxlint-disable no-empty-pattern
import { test as baseTest } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/LGraph'

import floatingBranch from './assets/floatingBranch.json' with { type: 'json' }
import floatingLink from './assets/floatingLink.json' with { type: 'json' }
import linkedNodes from './assets/linkedNodes.json' with { type: 'json' }
import reroutesComplex from './assets/reroutesComplex.json' with { type: 'json' }
import { minimalSerializableGraph, oldSchemaGraph } from './assets/testGraphs'

interface LitegraphFixtures {
  minimalGraph: LGraph
  minimalSerializableGraph: SerializableGraph
  oldSchemaGraph: ISerializedGraph
  floatingLinkGraph: ISerializedGraph
  linkedNodesGraph: ISerializedGraph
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
    floatingLink as unknown as ISerializedGraph,
  ),
  linkedNodesGraph: structuredClone(linkedNodes as unknown as ISerializedGraph),

  floatingBranchGraph: async ({}, use) => {
    const cloned = structuredClone(
      floatingBranch as unknown as ISerializedGraph,
    )
    const graph = new LGraph(cloned)
    await use(graph)
  },

  reroutesComplexGraph: async ({}, use) => {
    const cloned = structuredClone(
      reroutesComplex as unknown as ISerializedGraph,
    )
    const graph = new LGraph(cloned)
    await use(graph)
  },
})
