import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { RenderShape } from '@comfyorg/graph-model/globalEnums'

const GAP_BETWEEN_TITLE_BUTTONS = 2
const DEFAULT_TITLE_BUTTON_HEIGHT = 20

function buttonYCenteredInTitleBar(): number {
  const titleHeight = LiteGraph.NODE_TITLE_HEIGHT
  return -titleHeight + (titleHeight - DEFAULT_TITLE_BUTTON_HEIGHT) / 2
}

describe('LGraphCanvas Title Button Rendering', () => {
  let canvas: LGraphCanvas
  let ctx: CanvasRenderingContext2D
  let node: LGraphNode

  beforeEach(() => {
    const canvasElement = document.createElement('canvas')
    ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 50 }),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      clearRect: vi.fn(),
      setTransform: vi.fn(),
      roundRect: vi.fn(),
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      textAlign: 'left' as CanvasTextAlign,
      textBaseline: 'alphabetic' as CanvasTextBaseline,
    } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D

    canvasElement.getContext = vi.fn().mockReturnValue(ctx)

    const graph = new LGraph()
    canvas = new LGraphCanvas(canvasElement, graph, {
      skip_render: true,
      skip_events: true,
    })

    node = new LGraphNode('Test Node')
    node.pos = [100, 200]
    node.size = [200, 100]

    node.drawTitleBarBackground = vi.fn()
    node.drawBadges = vi.fn()
    node.drawSlots = vi.fn()
    node.drawWidgets = vi.fn()
    node.drawCollapsedSlots = vi.fn()
    node.drawTitleBox = vi.fn()
    node.drawTitleText = vi.fn()
    node.drawProgressBar = vi.fn()
    node._setConcreteSlots = vi.fn()
    node.arrange = vi.fn()

    const nodeWithMocks = node as LGraphNode & {
      drawTitleBarText: ReturnType<typeof vi.fn>
      drawToggles: ReturnType<typeof vi.fn>
      drawNodeShape: ReturnType<typeof vi.fn>
      drawContent: ReturnType<typeof vi.fn>
      isSelectable: ReturnType<typeof vi.fn>
    }
    nodeWithMocks.drawTitleBarText = vi.fn()
    nodeWithMocks.drawToggles = vi.fn()
    nodeWithMocks.drawNodeShape = vi.fn()
    nodeWithMocks.drawContent = vi.fn()
    nodeWithMocks.isSelectable = vi.fn().mockReturnValue(true)
  })

  describe('drawNode title button rendering', () => {
    it('clips using the node rendering shape', () => {
      node.shape = RenderShape.ROUND
      node.clip_area = true

      canvas.drawNode(node, ctx)

      expect(ctx.roundRect).toHaveBeenCalled()
      expect(ctx.rect).not.toHaveBeenCalled()
    })

    it('clips card nodes with square bottom corners', () => {
      node.shape = RenderShape.CARD
      node.clip_area = true

      canvas.drawNode(node, ctx)

      expect(ctx.roundRect).toHaveBeenCalledWith(
        0,
        0,
        node.size[0],
        node.size[1],
        [LiteGraph.ROUND_RADIUS, LiteGraph.ROUND_RADIUS, 0, 0],
      )
      expect(ctx.clip).toHaveBeenCalled()
    })

    it('should render visible title buttons', () => {
      const button1 = node.addTitleButton({
        name: 'button1',
        text: 'A',
      })

      const button2 = node.addTitleButton({
        name: 'button2',
        text: 'B',
      })

      const getWidth1 = vi.fn().mockReturnValue(20)
      const getWidth2 = vi.fn().mockReturnValue(25)
      const draw1 = vi.spyOn(button1, 'draw')
      const draw2 = vi.spyOn(button2, 'draw')

      button1.getWidth = getWidth1
      button2.getWidth = getWidth2

      canvas.drawNode(node, ctx)

      expect(getWidth1).toHaveBeenCalledWith(ctx)
      expect(getWidth2).toHaveBeenCalledWith(ctx)

      expect(draw1).toHaveBeenCalled()
      expect(draw2).toHaveBeenCalled()

      const buttonY = buttonYCenteredInTitleBar()
      const rightmostX = node.size[0] - 20
      expect(draw1).toHaveBeenCalledWith(ctx, rightmostX, buttonY)
      expect(draw2).toHaveBeenCalledWith(
        ctx,
        rightmostX - GAP_BETWEEN_TITLE_BUTTONS - 25,
        buttonY,
      )
    })

    it('should skip invisible title buttons', () => {
      const visibleButton = node.addTitleButton({
        name: 'visible',
        text: 'V',
      })

      const invisibleButton = node.addTitleButton({
        name: 'invisible',
        text: '',
      })

      const getWidthVisible = vi.fn().mockReturnValue(30)
      const getWidthInvisible = vi.fn().mockReturnValue(30)
      const drawVisible = vi.spyOn(visibleButton, 'draw')
      const drawInvisible = vi.spyOn(invisibleButton, 'draw')

      visibleButton.getWidth = getWidthVisible
      invisibleButton.getWidth = getWidthInvisible

      canvas.drawNode(node, ctx)

      expect(
        invisibleButton.visible,
        'a title button with empty text is invisible',
      ).toBe(false)
      expect(getWidthVisible).toHaveBeenCalledWith(ctx)
      expect(getWidthInvisible).not.toHaveBeenCalled()

      expect(drawVisible).toHaveBeenCalled()
      expect(drawInvisible).not.toHaveBeenCalled()
    })

    it('should handle nodes without title buttons', () => {
      expect(node.title_buttons).toHaveLength(0)

      expect(() => canvas.drawNode(node, ctx)).not.toThrow()
    })

    it('should position multiple buttons with correct spacing', () => {
      const buttons = []
      const drawSpies = []

      for (let i = 0; i < 3; i++) {
        const button = node.addTitleButton({
          name: `button${i}`,
          text: String(i),
        })
        button.getWidth = vi.fn().mockReturnValue(15)
        const spy = vi.spyOn(button, 'draw')
        buttons.push(button)
        drawSpies.push(spy)
      }

      canvas.drawNode(node, ctx)

      const buttonY = buttonYCenteredInTitleBar()
      const firstX = node.size[0] - 15
      const secondX = firstX - GAP_BETWEEN_TITLE_BUTTONS - 15
      const thirdX = secondX - GAP_BETWEEN_TITLE_BUTTONS - 15
      expect(drawSpies[0]).toHaveBeenCalledWith(ctx, firstX, buttonY)
      expect(drawSpies[1]).toHaveBeenCalledWith(ctx, secondX, buttonY)
      expect(drawSpies[2]).toHaveBeenCalledWith(ctx, thirdX, buttonY)
    })

    it('should render buttons in low quality mode', () => {
      const button = node.addTitleButton({
        name: 'test',
        text: 'T',
      })

      button.getWidth = vi.fn().mockReturnValue(20)
      const drawSpy = vi.spyOn(button, 'draw')

      canvas.drawNode(node, ctx)

      expect(drawSpy).toHaveBeenCalledWith(
        ctx,
        node.size[0] - 20,
        buttonYCenteredInTitleBar(),
      )
    })

    it('should handle buttons with different widths', () => {
      const smallButton = node.addTitleButton({
        name: 'small',
        text: 'S',
      })

      const largeButton = node.addTitleButton({
        name: 'large',
        text: 'LARGE',
      })

      smallButton.getWidth = vi.fn().mockReturnValue(15)
      largeButton.getWidth = vi.fn().mockReturnValue(50)

      const drawSmall = vi.spyOn(smallButton, 'draw')
      const drawLarge = vi.spyOn(largeButton, 'draw')

      canvas.drawNode(node, ctx)

      const buttonY = buttonYCenteredInTitleBar()
      const smallX = node.size[0] - 15
      expect(drawSmall).toHaveBeenCalledWith(ctx, smallX, buttonY)

      expect(drawLarge).toHaveBeenCalledWith(
        ctx,
        smallX - GAP_BETWEEN_TITLE_BUTTONS - 50,
        buttonY,
      )
    })
  })

  describe('Integration with node properties', () => {
    it('should respect node size for button positioning', () => {
      node.size = [300, 150]

      const button = node.addTitleButton({
        name: 'test',
        text: 'X',
      })

      button.getWidth = vi.fn().mockReturnValue(20)
      const drawSpy = vi.spyOn(button, 'draw')

      canvas.drawNode(node, ctx)

      expect(drawSpy).toHaveBeenCalledWith(
        ctx,
        300 - 20,
        buttonYCenteredInTitleBar(),
      )
    })

    it('should NOT render buttons on collapsed nodes', () => {
      node.flags.collapsed = true

      const button = node.addTitleButton({
        name: 'test',
        text: 'C',
      })

      button.getWidth = vi.fn().mockReturnValue(20)
      const drawSpy = vi.spyOn(button, 'draw')

      canvas.drawNode(node, ctx)

      expect(drawSpy).not.toHaveBeenCalled()
      expect(button.getWidth).not.toHaveBeenCalled()
    })
  })
})
