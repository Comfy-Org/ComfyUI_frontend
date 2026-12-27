import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { expect, it } from 'vitest'

import {
  findViewportPreviewNode,
  selectFullResolutionGrants,
} from './viewportPreview'

const viewport = { left: 0, top: 0, right: 120, bottom: 80 }

function node(
  id: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
) {
  return { id: toNodeId(id), bounds: { left, top, right, bottom } }
}

it.for([
  {
    name: 'ignores a node entirely outside the viewport',
    nodes: [node(1, 120, 0, 280, 160), node(2, 8, 23, 54, 72)],
    expected: toNodeId(2),
  },
  {
    name: 'ignores a node whose in-viewport portion is hidden behind another',
    nodes: [node(1, 0, 10, 50, 50), node(2, -40, 15, 45, 45)],
    expected: toNodeId(1),
  },
  {
    name: 'counts a partially exposed node',
    nodes: [node(1, 0, 10, 50, 50), node(2, -40, 15, 52, 45)],
    expected: undefined,
  },
  {
    name: 'a collapsed header hides the last exposed strip without qualifying itself',
    nodes: [
      { ...node(1, 50, 15, 55, 45), collapsed: true },
      node(2, 0, 10, 50, 50),
      node(3, -40, 15, 55, 45),
    ],
    expected: toNodeId(2),
  },
  {
    name: 'picks a node with exactly one third exposed behind a cover',
    nodes: [node(1, 10, 0, 30, 20), node(2, -60, 0, 45, 80)],
    expected: toNodeId(2),
  },
  {
    name: 'rejects a node one pixel short of one third after clipping and occlusion',
    nodes: [node(1, 4, 7, 5, 8), node(2, -80, -60, 40, 80)],
    expected: undefined,
  },
  {
    name: 'prefers the largest qualifying node over a smaller one in front',
    nodes: [node(1, 0, 0, 45, 80), node(2, -10, 0, 130, 80)],
    expected: toNodeId(2),
  },
])('$name', ({ nodes, expected }) => {
  expect(findViewportPreviewNode(nodes, viewport)).toBe(expected)
})

const MP = 1024 * 1024

function images(entries: [id: number, pixels: number][]) {
  return new Map(
    entries.map(
      ([id, pixels]) =>
        [toNodeId(id), { source: `/view?node=${id}`, pixels }] as const,
    ),
  )
}

it.for([
  {
    name: 'promotes every visible node whose images fit the budget',
    pixels: [
      [1, 4 * MP],
      [2, 4 * MP],
    ],
    expected: [1, 2],
  },
  {
    name: 'keeps an image over 8 MP downscaled',
    pixels: [
      [1, 9 * MP],
      [2, 4 * MP],
    ],
    expected: [2],
  },
  {
    name: 'fills the 32 MP total with the larger node first',
    pixels: [
      [1, 8 * MP],
      [2, 8 * MP],
      [3, 8 * MP],
      [4, 8 * MP],
      [5, 1 * MP],
    ],
    expected: [2, 3, 4, 5],
  },
  {
    name: 'leaves a node of unknown size downscaled',
    pixels: [[2, 4 * MP]],
    expected: [2],
  },
] satisfies {
  name: string
  pixels: [number, number][]
  expected: number[]
}[])('$name', ({ pixels, expected }) => {
  const nodes = [
    node(1, 0, 0, 20, 20),
    node(2, 20, 0, 60, 40),
    node(3, 60, 0, 90, 40),
    node(4, 0, 40, 60, 80),
    node(5, 60, 40, 120, 80),
  ]
  expect(selectFullResolutionGrants(nodes, viewport, images(pixels))).toEqual(
    new Map(expected.map((id) => [toNodeId(id), `/view?node=${id}`])),
  )
})

it('grants the node that fills the viewport any image and counts it against the budget', () => {
  expect(
    selectFullResolutionGrants(
      [node(1, 0, 0, 120, 70), node(2, 0, 70, 40, 80)],
      viewport,
      images([
        [1, 30 * MP],
        [2, 4 * MP],
      ]),
    ),
  ).toEqual(new Map([[toNodeId(1), true]]))
})

it.for([
  {
    name: 'keeps the previously promoted node while it still fills a third of the viewport',
    left: 50,
    expected: toNodeId(1),
  },
  {
    name: 'promotes the larger node once the previous one drops below a third',
    left: 30,
    expected: toNodeId(2),
  },
])('$name', ({ left, expected }) => {
  expect(
    findViewportPreviewNode(
      [node(1, 0, 0, left, 80), node(2, left, 0, 120, 80)],
      viewport,
      toNodeId(1),
    ),
  ).toBe(expected)
})

it.for([
  {
    name: 'keeps a previous budget grant over a slightly larger newcomer',
    heldWidth: 25,
    expected: [1, 2, 4, 5],
  },
  {
    name: 'moves a previous budget grant from an edge sliver to a clearly larger node',
    heldWidth: 5,
    expected: [2, 3, 4, 5],
  },
])('$name', ({ heldWidth, expected }) => {
  const nodes = [
    node(1, 0, 0, heldWidth, 40),
    node(2, heldWidth, 0, 60, 40),
    node(3, 60, 0, 90, 40),
    node(4, 0, 40, 60, 80),
    node(5, 60, 40, 120, 80),
  ]
  expect(
    selectFullResolutionGrants(
      nodes,
      viewport,
      images([
        [1, 8 * MP],
        [2, 8 * MP],
        [3, 8 * MP],
        [4, 8 * MP],
        [5, 8 * MP],
      ]),
      new Map([[toNodeId(1), '/view?node=1']]),
    ),
  ).toEqual(new Map(expected.map((id) => [toNodeId(id), `/view?node=${id}`])))
})
