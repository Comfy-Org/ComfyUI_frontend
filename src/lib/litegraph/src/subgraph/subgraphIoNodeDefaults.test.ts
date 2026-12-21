import type { ExportedSubgraphIONode } from '@comfyorg/graph-model/serialisation'
import { describe, expect, it } from 'vitest'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'

import { subgraphIoNodes } from './subgraphIoNodeDefaults'

const inputNode: ExportedSubgraphIONode = {
  id: SUBGRAPH_INPUT_ID,
  bounding: [1, 2, 3, 4],
}
const outputNode: ExportedSubgraphIONode = {
  id: SUBGRAPH_OUTPUT_ID,
  bounding: [5, 6, 7, 8],
}
const nodes = [
  { pos: [100, 50], size: [200, 80] },
  { pos: [400, 20], size: [100, 80] },
]

describe('subgraphIoNodes', () => {
  it('keeps the input and output nodes a definition provides', () => {
    expect(subgraphIoNodes({ inputNode, outputNode, nodes })).toEqual({
      inputNode,
      outputNode,
    })
  })

  it('places a missing input node left and a missing output node right of the interior', () => {
    const { inputNode, outputNode } = subgraphIoNodes({ nodes })

    expect(inputNode).toEqual({
      id: SUBGRAPH_INPUT_ID,
      bounding: [-75, 20, 75, 100],
    })
    expect(outputNode).toEqual({
      id: SUBGRAPH_OUTPUT_ID,
      bounding: [600, 20, 75, 100],
    })
  })

  it('places missing nodes at the origin for a definition without placed interiors', () => {
    expect(subgraphIoNodes({ nodes: [{}] })).toEqual({
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [-175, 0, 75, 100] },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [100, 0, 75, 100] },
    })
  })

  it('keeps a record that has no usable bounds and places it beside the interior', () => {
    const { inputNode, outputNode } = subgraphIoNodes({
      inputNode: { id: SUBGRAPH_INPUT_ID, pinned: true },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [1, Number.NaN, 2, 3] },
      nodes,
    })

    expect(inputNode).toEqual({
      id: SUBGRAPH_INPUT_ID,
      bounding: [-75, 20, 75, 100],
      pinned: true,
    })
    expect(outputNode).toEqual({
      id: SUBGRAPH_OUTPUT_ID,
      bounding: [600, 20, 75, 100],
    })
  })

  it('ignores interior geometry that is not a finite number', () => {
    const { outputNode } = subgraphIoNodes({
      nodes: [
        { pos: [100, 20], size: ['bad', 80] },
        { pos: ['x', 0], size: [100, 80] },
        { pos: [Number.MAX_VALUE, 0], size: [Number.MAX_VALUE, 80] },
      ],
    })

    expect(outputNode.bounding).toEqual([200, 20, 75, 100])
  })

  it('places a node whose bounding record is not four numbers long', () => {
    const { inputNode } = subgraphIoNodes({
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: { length: 1_000_000 } },
      nodes,
    })

    expect(inputNode.bounding).toEqual([-75, 20, 75, 100])
  })
})
