import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  indexWires,
  mipLevel,
  nodesOf,
  TILE_PIXELS,
  tilesCovering,
  tileWorldSize,
  wireBox,
  wireIndex,
  wireScene,
  wireTargetsIn
} from '@/lib/litegraph/src/canvas/wireIndex'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

describe('tile geometry', () => {
  it.for([
    { scale: 1, level: 1 },
    { scale: 1.2, level: 1.414 },
    { scale: 1.5, level: 2 },
    { scale: 0.6, level: 0.7071 },
    { scale: 0.5, level: 0.5 },
    { scale: 0.3, level: 0.3536 }
  ])(
    'a view at $scale zoom uses the tiles drawn at $level',
    ({ scale, level }) => {
      expect(mipLevel(scale)).toBe(level)
    }
  )

  it('a tile at 100% on a 1x screen covers its own pixel size of the world', () => {
    expect(tileWorldSize(1, 1)).toBe(TILE_PIXELS)
  })

  it('a tile covers more of the world when zoomed out', () => {
    expect(tileWorldSize(0.5, 2)).toBe(1024)
    expect(tileWorldSize(0.125, 2)).toBe(4096)
  })

  it('the tiles covering an area include partly covered ones at every edge', () => {
    const tiles = tilesCovering([-10, 5, 220, 100], 100)
    expect(tiles.map((tile) => tile.key)).toEqual([
      '-1,0',
      '0,0',
      '1,0',
      '2,0',
      '-1,1',
      '0,1',
      '1,1',
      '2,1'
    ])
    expect(tiles[0]).toEqual({ key: '-1,0', x: -100, y: 0 })
  })

  it("a wire's box spans its ends and reroutes, padded for the curve's reach", () => {
    const [x, y, width, height] = wireBox([
      [10, 50],
      [200, 20],
      [120, 90]
    ])
    expect(x).toBeLessThan(10)
    expect(y).toBeLessThan(20)
    expect(x + width).toBeGreaterThan(200)
    expect(y + height).toBeGreaterThan(90)
  })

  it('each cell lists only the nodes whose incoming wires may pass through it', () => {
    const index = indexWires(
      [
        { target: 'a', box: [10, 10, 30, 30] },
        { target: 'b', box: [50, 10, 120, 20] }
      ],
      100
    )
    const both = [...(index.get('0,0') ?? [])]
    expect(both).toEqual(expect.arrayContaining(['a', 'b']))
    expect(both).toHaveLength(2)
    expect([...(index.get('1,0') ?? [])]).toEqual(['b'])
    expect(index.has('0,1')).toBe(false)
  })
})

function linkedPair(graph: LGraph, x: number): LGraphNode {
  const source = new LGraphNode('Source')
  source.pos = [x, 0]
  source.size = [100, 60]
  source.addOutput('out', 'STRING')
  graph.add(source)
  const target = new LGraphNode('Target')
  target.pos = [x + 300, 0]
  target.size = [100, 60]
  target.addInput('in', 'STRING')
  graph.add(target)
  source.connect(0, target, 0)
  return target
}

describe('wireIndex', () => {
  it('finds the nodes whose incoming wires cross an area, and only those', () => {
    const graph = new LGraph()
    const near = linkedPair(graph, 0)
    const far = linkedPair(graph, 50_000)
    const index = wireIndex(graph)

    const targets = wireTargetsIn(index, [0, 0, 500, 100])
    expect(targets.has(near)).toBe(true)
    expect(targets.has(far)).toBe(false)
  })
})

describe('wireScene', () => {
  it('changes when a node moves, and not otherwise', () => {
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    const target = linkedPair(graph, 0)
    const before = wireScene(canvas, graph)

    expect(wireScene(canvas, graph)).toBe(before)
    target.pos = [320, 10]
    expect(wireScene(canvas, graph)).not.toBe(before)
    expect(nodesOf(graph)).toHaveLength(2)
  })
})

describe('wire index bounds', () => {
  it('lists a wire too long to index cell by cell everywhere instead', () => {
    const graph = new LGraph()
    const target = linkedPair(graph, 0)
    target.pos = [1_000_000, 1_000_000]
    const index = wireIndex(graph)

    expect(index.size).toBeLessThan(10)
    expect(wireTargetsIn(index, [500_000, 500_000, 100, 100]).has(target)).toBe(
      true
    )
  })
})

describe('wireScene and reroutes', () => {
  it('changes when a reroute moves to another parent', () => {
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    linkedPair(graph, 0)
    const link = graph.links.values().next().value!
    const first = graph.createReroute([100, 0], link)!
    const second = graph.createReroute([150, 0], link)!
    const third = graph.createReroute([200, 0], link)!
    const before = wireScene(canvas, graph)

    third.parentId = first.id === third.parentId ? second.id : first.id

    expect(wireScene(canvas, graph)).not.toBe(before)
  })
})

describe('wireScene and link ends', () => {
  it.for([
    { change: 'the input slot a link ends at', key: 'target_slot' },
    { change: 'the output slot a link starts at', key: 'origin_slot' }
  ] as const)('changes with $change', ({ key }) => {
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    linkedPair(graph, 0)
    const link = graph.links.values().next().value!
    const before = wireScene(canvas, graph)

    link[key] = 3

    expect(wireScene(canvas, graph)).not.toBe(before)
  })
})
