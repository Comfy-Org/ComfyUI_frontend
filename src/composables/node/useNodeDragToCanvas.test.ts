import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useLitegraphService } from '@/services/litegraphService'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import { startModelLoaderDrag } from './startModelLoaderDrag'
import { useNodeDragToCanvas } from './useNodeDragToCanvas'

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

const { mockConvertEventToCanvasOffset, mockSelectItems, mockCanvas } =
  vi.hoisted(() => {
    const mockConvertEventToCanvasOffset = vi.fn()
    const mockSelectItems = vi.fn()
    return {
      mockConvertEventToCanvasOffset,
      mockSelectItems,
      mockCanvas: {
        canvas: {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          getBoundingClientRect: vi.fn(),
        },
        convertEventToCanvasOffset: mockConvertEventToCanvasOffset,
        selectItems: mockSelectItems,
      },
    }
  })

vi.mock(import('@/services/litegraphService'))

vi.mock(import('@/i18n'))

describe('useNodeDragToCanvas', () => {
  const mockNodeDef = {
    name: 'TestNode',
    display_name: 'Test Node',
  } as ComfyNodeDefImpl

  beforeEach(() => {
    useCanvasStore().canvas = fromPartial<LGraphCanvas>(mockCanvas)
  })

  afterEach(() => {
    const { cancelDrag } = useNodeDragToCanvas()
    cancelDrag()
  })

  describe('startDrag', () => {
    it('should set isDragging to true and store the node definition', () => {
      const { isDragging, draggedNode, startDrag } = useNodeDragToCanvas()

      expect(isDragging.value).toBe(false)
      expect(draggedNode.value).toBeNull()

      startDrag(mockNodeDef)

      expect(isDragging.value).toBe(true)
      expect(draggedNode.value).toBe(mockNodeDef)
    })
  })

  describe('cancelDrag', () => {
    it('should reset isDragging and draggedNode', () => {
      const { isDragging, draggedNode, startDrag, cancelDrag } =
        useNodeDragToCanvas()

      startDrag(mockNodeDef)
      expect(isDragging.value).toBe(true)

      cancelDrag()

      expect(isDragging.value).toBe(false)
      expect(draggedNode.value).toBeNull()
    })
  })

  describe('drag listener lifecycle', () => {
    it('should attach document listeners on startDrag', () => {
      const addEventListenerSpy = vi.spyOn(document, 'addEventListener')
      const { startDrag } = useNodeDragToCanvas()

      startDrag(mockNodeDef)

      expect(addEventListenerSpy).toHaveBeenCalledWith(
        'pointerdown',
        expect.any(Function),
        true,
      )
      expect(addEventListenerSpy).toHaveBeenCalledWith(
        'pointerup',
        expect.any(Function),
        true,
      )
      expect(addEventListenerSpy).toHaveBeenCalledWith(
        'keydown',
        expect.any(Function),
      )
    })

    it('should not attach drag listeners until a drag starts', () => {
      const addEventListenerSpy = vi.spyOn(document, 'addEventListener')
      useNodeDragToCanvas()

      expect(addEventListenerSpy).not.toHaveBeenCalledWith(
        'pointerup',
        expect.any(Function),
        true,
      )
      expect(addEventListenerSpy).not.toHaveBeenCalledWith(
        'keydown',
        expect.any(Function),
      )
    })

    it('should detach document listeners on cancelDrag', () => {
      const removeEventListenerSpy = vi.spyOn(document, 'removeEventListener')
      const { startDrag, cancelDrag } = useNodeDragToCanvas()

      startDrag(mockNodeDef)
      cancelDrag()

      expect(removeEventListenerSpy).toHaveBeenCalledWith(
        'pointerdown',
        expect.any(Function),
        true,
      )
      expect(removeEventListenerSpy).toHaveBeenCalledWith(
        'pointerup',
        expect.any(Function),
        true,
      )
    })

    it('should only attach listeners once across re-arms', () => {
      const addEventListenerSpy = vi.spyOn(document, 'addEventListener')
      const { startDrag } = useNodeDragToCanvas()

      startDrag(mockNodeDef)
      const callCount = addEventListenerSpy.mock.calls.length

      startDrag(mockNodeDef)

      expect(addEventListenerSpy.mock.calls.length).toBe(callCount)
    })
  })

  describe('endDrag behavior', () => {
    it('should add node when pointer is over canvas', () => {
      vi.mocked(useLitegraphService().addNodeOnGraph).mockReturnValue(
        new LGraphNode('Placed node'),
      )
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([150, 150])

      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      const pointerEvent = new PointerEvent('pointerup', {
        clientX: 250,
        clientY: 250,
        bubbles: true,
      })
      document.dispatchEvent(pointerEvent)

      expect(useLitegraphService().addNodeOnGraph).toHaveBeenCalledWith(
        mockNodeDef,
        {
          pos: [150, 150],
        },
      )
      expect(mockReportError).not.toHaveBeenCalled()
    })

    it('should not add node when pointer is outside canvas', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })

      const { startDrag, isDragging } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      const pointerEvent = new PointerEvent('pointerup', {
        clientX: 600,
        clientY: 250,
        bubbles: true,
      })
      document.dispatchEvent(pointerEvent)

      expect(useLitegraphService().addNodeOnGraph).not.toHaveBeenCalled()
      expect(isDragging.value).toBe(false)
    })

    it('should cancel drag on Escape key', () => {
      const { startDrag, isDragging } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      expect(isDragging.value).toBe(true)

      const keyEvent = new KeyboardEvent('keydown', { key: 'Escape' })
      document.dispatchEvent(keyEvent)

      expect(isDragging.value).toBe(false)
    })

    it('should not cancel drag on other keys', () => {
      const { startDrag, isDragging } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      const keyEvent = new KeyboardEvent('keydown', { key: 'Enter' })
      document.dispatchEvent(keyEvent)

      expect(isDragging.value).toBe(true)
    })

    it('should select the placed node when one is returned from the graph', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([150, 150])
      const placedNode = new LGraphNode('Placed node')
      vi.mocked(useLitegraphService().addNodeOnGraph).mockReturnValue(
        placedNode,
      )

      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      document.dispatchEvent(
        new PointerEvent('pointerup', {
          clientX: 250,
          clientY: 250,
          bubbles: true,
        }),
      )

      expect(mockSelectItems).toHaveBeenCalledWith([placedNode])
    })

    it('should apply the requested widget values to the placed node', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([150, 150])
      const placedNode = new LGraphNode('Placed node')
      const widget = placedNode.addWidget('text', 'ckpt_name', '', () => {})
      vi.mocked(useLitegraphService().addNodeOnGraph).mockReturnValue(
        placedNode,
      )

      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef, {
        widgetValues: [{ selector: 'ckpt_name', value: 'model.safetensors' }],
      })

      document.dispatchEvent(
        new PointerEvent('pointerup', {
          clientX: 250,
          clientY: 250,
          bubbles: true,
        }),
      )

      expect(widget.value).toBe('model.safetensors')
    })

    it.for(['LoadLoraModel', 'LoadLoraTextEncoder'])(
      'places a model browser selection in the first matching widget of %s',
      (nodeType) => {
        mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
          left: 0,
          right: 500,
          top: 0,
          bottom: 500,
        })
        mockConvertEventToCanvasOffset.mockReturnValue([150, 150])
        useNodeDefStore().nodeDefsByName = {
          [nodeType]: fromPartial<ComfyNodeDefImpl>({ name: nodeType }),
        }
        const provider = useModelToNodeStore()
          .getAllNodeProviders('loras')
          .find(({ nodeDef }) => nodeDef.name === nodeType)
        assert.exists(provider)
        const node = new LGraphNode('LoRA stack')
        const strength = node.addWidget(
          'number',
          'loras.3.strength',
          0.5,
          () => {},
        )
        const first = node.addWidget(
          'text',
          'loras.3.lora_name',
          'A.safetensors',
          () => {},
        )
        const second = node.addWidget(
          'text',
          'loras.7.lora_name',
          'B.safetensors',
          () => {},
        )
        vi.mocked(useLitegraphService().addNodeOnGraph).mockReturnValue(node)

        startModelLoaderDrag(provider, 'C.safetensors')
        document.dispatchEvent(
          new PointerEvent('pointerup', {
            clientX: 250,
            clientY: 250,
            bubbles: true,
          }),
        )

        expect([strength.value, first.value, second.value]).toEqual([
          0.5,
          'C.safetensors',
          'B.safetensors',
        ])
      },
    )

    it.for(['ckpt_name', /^ckpt_/])(
      'warns but still places the node when %s matches no widget',
      (selector) => {
        mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
          left: 0,
          right: 500,
          top: 0,
          bottom: 500,
        })
        mockConvertEventToCanvasOffset.mockReturnValue([150, 150])
        const placedNode = new LGraphNode('Placed node')
        vi.mocked(useLitegraphService().addNodeOnGraph).mockReturnValue(
          placedNode,
        )

        const { startDrag } = useNodeDragToCanvas()
        startDrag(mockNodeDef, {
          widgetValues: [{ selector, value: 'model.safetensors' }],
        })

        document.dispatchEvent(
          new PointerEvent('pointerup', {
            clientX: 250,
            clientY: 250,
            bubbles: true,
          }),
        )

        expect(mockSelectItems).toHaveBeenCalledWith([placedNode])
        expect(useToast().warning).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            description: 'assetBrowser.failedToSetModelValue',
          }),
        )
        expect(mockReportError).toHaveBeenCalledWith(
          expect.objectContaining({
            message: `Widget "${selector}" is missing from added node ${placedNode.type}`,
          }),
          {
            surface: 'graph',
            errorType: 'failure_setting_dragged_node_widget',
            tags: {
              failure_kind: 'bad_state',
              feature_area: 'nodes',
              operation: 'configure',
              outcome: 'failed',
            },
            context: {
              drag_mode: 'click',
              node_type: placedNode.type,
              widget_name: String(selector),
            },
            level: 'error',
          },
        )
        expect(mockReportError).toHaveBeenCalledTimes(1)
      },
    )

    it('bounds node and widget identifiers independently', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      const nodeType = 'n'.repeat(200)
      const widgetName = 'w'.repeat(220)
      vi.mocked(useLitegraphService().addNodeOnGraph).mockReturnValue(
        new LGraphNode('Placed node', nodeType),
      )

      useNodeDragToCanvas().startDrag(mockNodeDef, {
        widgetValues: [{ selector: widgetName, value: 'value' }],
      })
      document.dispatchEvent(
        new PointerEvent('pointerup', { clientX: 250, clientY: 250 }),
      )

      expect(mockReportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Widget "${'w'.repeat(128)}" is missing from added node ${'n'.repeat(128)}`,
        }),
        expect.objectContaining({
          context: expect.objectContaining({
            node_type: 'n'.repeat(128),
            widget_name: 'w'.repeat(128),
          }),
        }),
      )
      expect(mockReportError).toHaveBeenCalledTimes(1)
    })

    it('should show an error toast when the graph fails to add the node', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([150, 150])

      const { startDrag } = useNodeDragToCanvas()
      const longNodeName = 'n'.repeat(200)
      const longNodeDef = fromPartial<ComfyNodeDefImpl>({
        name: longNodeName,
        display_name: 'Long node',
      })
      startDrag(longNodeDef)

      document.dispatchEvent(
        new PointerEvent('pointerup', {
          clientX: 250,
          clientY: 250,
          bubbles: true,
        }),
      )

      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          description: 'assetBrowser.failedToCreateNode',
        }),
      )
      expect(mockReportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Failed to add dragged node ${'n'.repeat(128)} to the graph`,
        }),
        {
          surface: 'graph',
          errorType: 'failure_adding_dragged_node',
          tags: {
            failure_kind: 'bad_state',
            feature_area: 'nodes',
            operation: 'add',
            outcome: 'failed',
          },
          context: {
            drag_mode: 'click',
            node_type: 'n'.repeat(128),
            has_widget_values: false,
          },
          level: 'error',
        },
      )
      expect(mockReportError).toHaveBeenCalledTimes(1)
    })

    it('reports one add failure when the drag includes widget values', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([150, 150])

      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef, {
        widgetValues: [{ selector: 'ckpt_name', value: 'model' }],
      })
      document.dispatchEvent(
        new PointerEvent('pointerup', { clientX: 250, clientY: 250 }),
      )
      expect(mockReportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          context: expect.objectContaining({ has_widget_values: true }),
        }),
      )
      expect(mockReportError).toHaveBeenCalledTimes(1)
    })

    it('should not call selectItems when graph returns no node', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([150, 150])

      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      document.dispatchEvent(
        new PointerEvent('pointerup', {
          clientX: 250,
          clientY: 250,
          bubbles: true,
        }),
      )

      expect(mockSelectItems).not.toHaveBeenCalled()
    })

    it('should not add node on pointerup when in native drag mode', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([150, 150])

      const { startDrag, isDragging } = useNodeDragToCanvas()
      startDrag(mockNodeDef, { mode: 'native' })

      const pointerEvent = new PointerEvent('pointerup', {
        clientX: 250,
        clientY: 250,
        bubbles: true,
      })
      document.dispatchEvent(pointerEvent)

      expect(useLitegraphService().addNodeOnGraph).not.toHaveBeenCalled()
      expect(isDragging.value).toBe(true)
    })
  })

  describe('handleNativeDrop', () => {
    it('should add node when drop position is over canvas', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([200, 200])

      const { startDrag, handleNativeDrop } = useNodeDragToCanvas()

      startDrag(mockNodeDef, { mode: 'native' })
      handleNativeDrop(250, 250)

      expect(useLitegraphService().addNodeOnGraph).toHaveBeenCalledWith(
        mockNodeDef,
        {
          pos: [200, 200],
        },
      )
    })

    it('should not add node when drop position is outside canvas', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })

      const { startDrag, handleNativeDrop, isDragging } = useNodeDragToCanvas()

      startDrag(mockNodeDef, { mode: 'native' })
      handleNativeDrop(600, 250)

      expect(useLitegraphService().addNodeOnGraph).not.toHaveBeenCalled()
      expect(isDragging.value).toBe(false)
    })

    it('should not add node when dragMode is click', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([200, 200])

      const { startDrag, handleNativeDrop } = useNodeDragToCanvas()

      startDrag(mockNodeDef)
      handleNativeDrop(250, 250)

      expect(useLitegraphService().addNodeOnGraph).not.toHaveBeenCalled()
    })

    it('should reset drag state after drop', () => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([200, 200])

      const { startDrag, handleNativeDrop, isDragging } = useNodeDragToCanvas()

      startDrag(mockNodeDef, { mode: 'native' })
      handleNativeDrop(250, 250)

      expect(isDragging.value).toBe(false)
    })
  })

  describe('blockCommitPointerDown', () => {
    function dispatchPointerDown(x: number, y: number) {
      const event = new PointerEvent('pointerdown', {
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      })
      const stopSpy = vi.spyOn(event, 'stopImmediatePropagation')
      document.dispatchEvent(event)
      return stopSpy
    }

    beforeEach(() => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
    })

    it('should stop propagation when in click-drag mode over canvas', () => {
      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      expect(dispatchPointerDown(250, 250)).toHaveBeenCalled()
    })

    it('should not stop propagation once the drag is cancelled', () => {
      const { startDrag, cancelDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef)
      cancelDrag()

      expect(dispatchPointerDown(250, 250)).not.toHaveBeenCalled()
    })

    it('should not stop propagation in native drag mode', () => {
      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef, { mode: 'native' })

      expect(dispatchPointerDown(250, 250)).not.toHaveBeenCalled()
    })

    it('should not stop propagation when pointer is outside canvas', () => {
      const { startDrag } = useNodeDragToCanvas()
      startDrag(mockNodeDef)

      expect(dispatchPointerDown(600, 250)).not.toHaveBeenCalled()
    })
  })

  describe('native drag position tracking', () => {
    beforeEach(() => {
      mockCanvas.canvas.getBoundingClientRect.mockReturnValue({
        left: 0,
        right: 500,
        top: 0,
        bottom: 500,
      })
      mockConvertEventToCanvasOffset.mockReturnValue([300, 300])
    })

    // happy-dom has no DragEvent constructor; MouseEvent works since the
    // handler only reads clientX/clientY.
    function fireDrag(x: number, y: number) {
      document.dispatchEvent(
        new MouseEvent('dragover', { clientX: x, clientY: y, bubbles: true }),
      )
    }

    it('should prefer tracked drag position over dragend coordinates', () => {
      const { startDrag, handleNativeDrop } = useNodeDragToCanvas()
      startDrag(mockNodeDef, { mode: 'native' })

      fireDrag(250, 250)
      expect(mockReportError).not.toHaveBeenCalled()
      // dragend supplies a bad position (the Firefox bug); the tracked one
      // from the last drag event should win.
      handleNativeDrop(1505, 102)

      expect(mockConvertEventToCanvasOffset).toHaveBeenCalledWith({
        clientX: 250,
        clientY: 250,
      })
    })

    it('should ignore drag events with (0, 0)', () => {
      const { startDrag, handleNativeDrop } = useNodeDragToCanvas()
      startDrag(mockNodeDef, { mode: 'native' })

      fireDrag(250, 250)
      fireDrag(0, 0)
      handleNativeDrop(1505, 102)

      expect(mockConvertEventToCanvasOffset).toHaveBeenCalledWith({
        clientX: 250,
        clientY: 250,
      })
    })

    it('should fall back to dragend coordinates when no drag fired', () => {
      const { startDrag, handleNativeDrop } = useNodeDragToCanvas()
      startDrag(mockNodeDef, { mode: 'native' })

      handleNativeDrop(250, 250)

      expect(mockConvertEventToCanvasOffset).toHaveBeenCalledWith({
        clientX: 250,
        clientY: 250,
      })
    })

    it('should clear tracked position between drags', () => {
      const { startDrag, handleNativeDrop } = useNodeDragToCanvas()
      startDrag(mockNodeDef, { mode: 'native' })
      fireDrag(250, 250)
      handleNativeDrop(1505, 102)

      // Second drag - no drag events, so we should fall back to args.
      startDrag(mockNodeDef, { mode: 'native' })
      handleNativeDrop(300, 300)

      expect(mockConvertEventToCanvasOffset).toHaveBeenLastCalledWith({
        clientX: 300,
        clientY: 300,
      })
    })
  })
})
