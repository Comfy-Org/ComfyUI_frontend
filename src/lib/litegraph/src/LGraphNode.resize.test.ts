import { beforeEach, describe, expect } from 'vitest'

import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'

import { test } from './__fixtures__/testExtensions'

const TITLE_HEIGHT = 20
const NODE_LEFT = 100
const NODE_Y = 100
const NODE_WIDTH = 200
const NODE_HEIGHT = 150
const NODE_RIGHT = NODE_LEFT + NODE_WIDTH
const TITLE_BAR_TOP = NODE_Y - TITLE_HEIGHT
const NODE_BOTTOM = NODE_Y + NODE_HEIGHT
const CORNER = LGraphNode.resizeHandleSize
const JUST_PAST_EDGE = LGraphNode.resizeEdgeSize + 1

describe('LGraphNode resize functionality', () => {
  let node: LGraphNode

  beforeEach(() => {
    LiteGraph.NODE_TITLE_HEIGHT = TITLE_HEIGHT

    node = new LGraphNode('Test Node')
    node.pos = [NODE_LEFT, NODE_Y]
    node.size = [NODE_WIDTH, NODE_HEIGHT]

    const mockCtx = {} as CanvasRenderingContext2D

    node.updateArea(mockCtx)
  })

  describe('findResizeDirection', () => {
    describe('corners', () => {
      test('should detect NW (top-left) corner', () => {
        expect(node.findResizeDirection(NODE_LEFT, TITLE_BAR_TOP)).toBe('NW')
        expect(
          node.findResizeDirection(NODE_LEFT + 10, TITLE_BAR_TOP + 10),
        ).toBe('NW')
        expect(
          node.findResizeDirection(
            NODE_LEFT + CORNER - 1,
            TITLE_BAR_TOP + CORNER - 1,
          ),
        ).toBe('NW')
      })

      test('should detect NE (top-right) corner', () => {
        expect(
          node.findResizeDirection(NODE_RIGHT - CORNER, TITLE_BAR_TOP),
        ).toBe('NE')
        expect(
          node.findResizeDirection(NODE_RIGHT - 10, TITLE_BAR_TOP + 10),
        ).toBe('NE')
        expect(
          node.findResizeDirection(NODE_RIGHT - 1, TITLE_BAR_TOP + CORNER - 1),
        ).toBe('NE')
      })

      test('should detect SW (bottom-left) corner', () => {
        expect(node.findResizeDirection(NODE_LEFT, NODE_BOTTOM - CORNER)).toBe(
          'SW',
        )
        expect(node.findResizeDirection(NODE_LEFT + 10, NODE_BOTTOM - 10)).toBe(
          'SW',
        )
        expect(
          node.findResizeDirection(NODE_LEFT + CORNER - 1, NODE_BOTTOM - 1),
        ).toBe('SW')
      })

      test('should detect SE (bottom-right) corner', () => {
        expect(
          node.findResizeDirection(NODE_RIGHT - CORNER, NODE_BOTTOM - CORNER),
        ).toBe('SE')
        expect(
          node.findResizeDirection(NODE_RIGHT - 10, NODE_BOTTOM - 10),
        ).toBe('SE')
        expect(node.findResizeDirection(NODE_RIGHT - 1, NODE_BOTTOM - 1)).toBe(
          'SE',
        )
      })
    })

    describe('priority', () => {
      test('corners should have priority over edges', () => {
        expect(
          node.findResizeDirection(NODE_LEFT, TITLE_BAR_TOP + 4),
          'also on the W edge',
        ).toBe('NW')
        expect(
          node.findResizeDirection(NODE_LEFT + 4, TITLE_BAR_TOP),
          'also on the N edge',
        ).toBe('NW')
      })
    })

    describe('negative cases', () => {
      test('should return undefined when outside node bounds', () => {
        expect(node.findResizeDirection(50, 50)).toBeUndefined()
        expect(node.findResizeDirection(350, 300)).toBeUndefined()
        expect(node.findResizeDirection(99, 150)).toBeUndefined()
        expect(node.findResizeDirection(301, 150)).toBeUndefined()
      })

      test('should return undefined when inside node but not on resize areas', () => {
        expect(
          node.findResizeDirection(
            (NODE_LEFT + NODE_RIGHT) / 2,
            (TITLE_BAR_TOP + NODE_BOTTOM) / 2,
          ),
          'centre of the node including its title bar',
        ).toBeUndefined()
        expect(
          node.findResizeDirection(NODE_LEFT + JUST_PAST_EDGE, 150),
        ).toBeUndefined()
        expect(
          node.findResizeDirection(NODE_RIGHT - JUST_PAST_EDGE, 150),
        ).toBeUndefined()
        expect(
          node.findResizeDirection(150, TITLE_BAR_TOP + JUST_PAST_EDGE),
        ).toBeUndefined()
        expect(
          node.findResizeDirection(150, NODE_BOTTOM - JUST_PAST_EDGE),
        ).toBeUndefined()
      })

      test('should return undefined when node is not resizable', () => {
        node.resizable = false
        expect(node.findResizeDirection(100, 100)).toBeUndefined()
        expect(node.findResizeDirection(300, 250)).toBeUndefined()
        expect(node.findResizeDirection(150, 100)).toBeUndefined()
      })
    })

    describe('edge cases', () => {
      test('should handle nodes at origin', () => {
        node.pos = [0, 0]
        node.size = [100, 100]

        const mockCtx = {} as CanvasRenderingContext2D
        node.updateArea(mockCtx)

        expect(node.findResizeDirection(0, -TITLE_HEIGHT)).toBe('NW')
        expect(node.findResizeDirection(99, 99)).toBe('SE')
      })

      test('should handle very small nodes', () => {
        node.size = [20, 20]

        const mockCtx = {} as CanvasRenderingContext2D
        node.updateArea(mockCtx)

        expect(node.findResizeDirection(100, 80)).toBe('NW')
        expect(node.findResizeDirection(119, 119)).toBe('SE')
      })
    })
  })

  describe('resizeEdgeSize static property', () => {
    test('should have default value of 5', () => {
      expect(LGraphNode.resizeEdgeSize).toBe(5)
    })
  })

  describe('resizeHandleSize static property', () => {
    test('should have default value of 15', () => {
      expect(LGraphNode.resizeHandleSize).toBe(15)
    })
  })
})
