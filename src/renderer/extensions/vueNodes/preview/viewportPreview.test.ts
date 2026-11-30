import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { expect, it } from 'vitest'

import { findViewportPreviewNode } from './viewportPreview'

const viewport = { left: 0, top: 0, right: 120, bottom: 80 }

function node(
  id: number,
  left: number,
  top: number,
  right: number,
  bottom: number
) {
  return { id: toNodeId(id), bounds: { left, top, right, bottom } }
}

it.for([
  {
    name: 'ignores a node entirely outside the viewport',
    nodes: [node(1, 120, 0, 280, 160), node(2, 8, 23, 54, 72)],
    expected: toNodeId(2)
  },
  {
    name: 'ignores a node whose in-viewport portion is hidden behind another',
    nodes: [node(1, 0, 10, 50, 50), node(2, -40, 15, 45, 45)],
    expected: toNodeId(1)
  },
  {
    name: 'counts a partially exposed node',
    nodes: [node(1, 0, 10, 50, 50), node(2, -40, 15, 52, 45)],
    expected: undefined
  },
  {
    name: 'picks a dominant node behind smaller visible nodes',
    nodes: [
      node(1, 10, 0, 25, 40),
      node(2, 111, 60, 118, 80),
      node(3, -60, 0, 98, 80)
    ],
    expected: toNodeId(3)
  },
  {
    name: 'does not count off-screen or covered area toward the majority',
    nodes: [node(1, 4, 7, 36, 49), node(2, -80, -60, 92, 80)],
    expected: undefined
  }
])('$name', ({ nodes, expected }) => {
  expect(findViewportPreviewNode(nodes, viewport)).toBe(expected)
})
