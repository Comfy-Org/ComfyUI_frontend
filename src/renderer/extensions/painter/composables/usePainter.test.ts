import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { parseWidgetId, widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { render } from '@testing-library/vue'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { useElementSize } from '@vueuse/core'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref, toRaw } from 'vue'
import { createI18n } from 'vue-i18n'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { usePainterDraftStore } from '@/renderer/extensions/painter/painterDraftStore'
import { registerTestWidget } from '@/renderer/extensions/vueNodes/widgets/components/widgetTestUtils'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetHistoryStore } from '@/stores/widgetHistoryStore'
import type { WidgetHistoryScope } from '@/stores/widgetHistoryStore'
import { useWidgetPreviewStore } from '@/stores/widgetPreviewStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import { usePainter } from './usePainter'

vi.mock(import('@vueuse/core'), { spy: true })

vi.mock<unknown>(import('@comfyorg/mask-editor/StrokeProcessor'), () => ({
  StrokeProcessor: vi.fn(
    class {
      addPoint = vi.fn(() => [])
      endStroke = vi.fn(() => [])
    },
  ),
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

vi.mock(import('@/scripts/api'))

vi.mock(import('@/scripts/app'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
})

interface PaintWidgetSpec {
  name: string
  type: 'number' | 'string' | 'color'
  value: string | number
}

function makePaintNode(widgets: PaintWidgetSpec[] = []) {
  const graph = new LGraph()
  const node = new LGraphNode('PainterTestNode')
  graph.add(node)
  const callbacks: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const { name, type, value } of widgets) {
    const callback = vi.fn()
    callbacks[name] = callback
    node.addWidget(type, name, value, callback)
  }
  const rootGraph = app.canvas.graph
  if (!(rootGraph instanceof LGraph)) throw new Error('Expected a root graph')
  vi.spyOn(rootGraph, 'getNodeById').mockReturnValue(node)
  return { node, callbacks }
}

function paintNode(): LGraphNode {
  const rootGraph = app.canvas.graph
  if (!(rootGraph instanceof LGraph)) throw new Error('Expected a root graph')
  const node = rootGraph.getNodeById(toNodeId('test-node'))
  if (!(node instanceof LGraphNode)) throw new Error('Expected a paint node')
  return node
}

function drawingIdOf(node: LGraphNode): WidgetId {
  const graph = node.graph
  assert.exists(graph)
  return widgetId(graph.rootGraph.id, node.id, 'mask')
}

function widgetOf(name: string): IBaseWidget {
  const widget = paintNode().widgets?.find((w) => w.name === name)
  if (!widget) throw new Error(`Expected a '${name}' widget on the paint node`)
  return widget
}

function storedValue(name: string): unknown {
  const id = widgetOf(name).widgetId
  return id ? useWidgetValueStore().getWidget(id)?.value : undefined
}

function stub2dContext(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
): void {
  Object.defineProperty(canvas, 'getContext', {
    configurable: true,
    value: vi.fn(() => context),
  })
}

function hostedPainterWithImageSource() {
  const rootGraph = app.rootGraph
  vi.mocked(rootGraph.getNodeById).mockRestore()
  const subgraph = createTestSubgraph({
    rootGraph,
    inputs: [{ name: 'image', type: 'IMAGE' }],
  })
  rootGraph.subgraphs.set(subgraph.id, subgraph)
  const host = createTestSubgraphNode(subgraph)
  rootGraph.add(host)
  const source = new LGraphNode('LoadImage')
  source.addOutput('IMAGE', 'IMAGE')
  rootGraph.add(source)
  source.connect(0, host, 0)
  const interior = new LGraphNode('Painter')
  const imageInput = interior.addInput('image', 'IMAGE')
  subgraph.add(interior)
  subgraph.inputNode.slots[0].connect(imageInput, interior)
  useNodeOutputStore().setNodeOutputs(source, 'photo.png')
  return { host, maskWidgetId: promotedMaskWidget(interior, host) }
}

function promotedMaskWidget(
  interior: LGraphNode,
  host: SubgraphNode,
): WidgetId {
  const maskInput = interior.addInput('mask', 'STRING')
  const mask = interior.addWidget('text', 'mask', '', () => {})
  maskInput.widget = { name: mask.name }
  expect(promoteValueWidgetViaSubgraphInput(host, interior, mask).ok).toBe(true)
  const id = host.inputs.find((input) => input.name === 'mask')?.widgetId
  assert.exists(id)
  return id
}

type PainterResult = ReturnType<typeof usePainter>

/**
 * Mounts a thin wrapper component so Vue lifecycle hooks fire.
 */
function mountPainter(
  nodeId: NodeId = toNodeId('test-node'),
  initialModelValue = '',
  maskWidgetId: WidgetId = registerTestWidget({
    name: 'mask',
    nodeId,
    value: '',
  }),
  historyScope?: () => WidgetHistoryScope | null,
) {
  let painter!: PainterResult
  const canvasEl = ref<HTMLCanvasElement | null>(null)
  const cursorEl = ref<HTMLElement | null>(null)
  const modelValue = ref(initialModelValue)

  const Wrapper = defineComponent({
    setup() {
      painter = usePainter(nodeId, {
        widgetId: maskWidgetId,
        canvasEl,
        cursorEl,
        modelValue,
        historyScope,
      })
      return {}
    },
    render() {
      return null
    },
  })

  const { unmount } = render(Wrapper, { global: { plugins: [i18n] } })
  return { painter, canvasEl, cursorEl, modelValue, unmount }
}

describe('usePainter', () => {
  beforeEach(() => {
    vi.mocked(api.apiURL).mockImplementation(
      (path) => `http://localhost:8188${path}`,
    )
    vi.mocked(useElementSize).mockImplementation(() => ({
      width: ref(512),
      height: ref(512),
      stop: vi.fn(),
    }))
    makePaintNode()
  })

  describe('canvas size projections', () => {
    it('reads width/height from widget values on initialization', () => {
      makePaintNode([
        { name: 'width', type: 'number', value: 1024 },
        { name: 'height', type: 'number', value: 768 },
      ])

      const { painter } = mountPainter()

      expect(painter.canvasWidth.value).toBe(1024)
      expect(painter.canvasHeight.value).toBe(768)
    })

    it('reads the interior node when the widget is promoted out of a subgraph', () => {
      vi.mocked(app.rootGraph.getNodeById).mockRestore()
      const subgraph = createTestSubgraph({ rootGraph: app.rootGraph })
      app.rootGraph.subgraphs.set(subgraph.id, subgraph)
      const host = createTestSubgraphNode(subgraph)
      app.rootGraph.add(host)
      const interior = new LGraphNode('Painter')
      subgraph.add(interior)
      interior.addWidget('number', 'width', 300, () => {})

      const { painter } = mountPainter(
        host.id,
        '',
        promotedMaskWidget(interior, host),
      )

      expect(painter.canvasWidth.value).toBe(300)
    })

    it('defaults to 512 when widgets are missing', () => {
      const { painter } = mountPainter()

      expect(painter.canvasWidth.value).toBe(512)
      expect(painter.canvasHeight.value).toBe(512)
    })

    it('resizes the canvas and preserves its content on external store writes', async () => {
      makePaintNode([{ name: 'width', type: 'number', value: 512 }])
      const mainCtx = createMockCanvasRenderingContext2D({
        drawImage: vi.fn(),
      })
      const fakeCanvas = document.createElement('canvas')
      fakeCanvas.width = 4
      fakeCanvas.height = 4
      stub2dContext(fakeCanvas, mainCtx)
      const { painter, canvasEl } = mountPainter()
      canvasEl.value = fakeCanvas

      const tmpCtx = createMockCanvasRenderingContext2D({
        drawImage: vi.fn(),
      })
      const tmpCanvas = document.createElement('canvas')
      stub2dContext(tmpCanvas, tmpCtx)
      const createElement = vi
        .spyOn(document, 'createElement')
        .mockReturnValue(tmpCanvas)

      useWidgetValueStore().setValue(widgetOf('width').widgetId!, 2048)
      await nextTick()
      createElement.mockRestore()

      expect(painter.canvasWidth.value).toBe(2048)
      expect(fakeCanvas.width).toBe(2048)
      expect(fakeCanvas.height).toBe(512)
      expect(tmpCtx.drawImage).toHaveBeenCalledWith(fakeCanvas, 0, 0)
      expect(mainCtx.drawImage).toHaveBeenCalledWith(tmpCanvas, 0, 0)
    })

    it('writes size edits through the widget notification lifecycle', async () => {
      const { node, callbacks } = makePaintNode([
        { name: 'width', type: 'number', value: 512 },
        { name: 'height', type: 'number', value: 512 },
      ])
      node.onWidgetChanged = vi.fn()

      const { painter } = mountPainter()

      painter.canvasWidth.value = 800
      painter.canvasHeight.value = 600
      await nextTick()

      expect(storedValue('width')).toBe(800)
      expect(storedValue('height')).toBe(600)
      expect(callbacks['width']).toHaveBeenCalledWith(800)
      expect(callbacks['height']).toHaveBeenCalledWith(600)
      expect(node.onWidgetChanged).toHaveBeenCalledWith(
        'width',
        800,
        512,
        widgetOf('width'),
      )
    })

    it('skips the widget callback when the value is unchanged', () => {
      const { callbacks } = makePaintNode([
        { name: 'width', type: 'number', value: 512 },
      ])

      const { painter } = mountPainter()

      painter.canvasWidth.value = 512

      expect(callbacks['width']).not.toHaveBeenCalled()
    })
  })

  describe('restoreSettingsFromProperties', () => {
    it('restores tool and brush settings from node properties on init', async () => {
      const { node } = makePaintNode()
      node.properties.painterTool = 'eraser'
      node.properties.painterBrushSize = 42
      node.properties.painterBrushColor = '#ff0000'
      node.properties.painterBrushOpacity = 0.5
      node.properties.painterBrushHardness = 0.8

      const { painter } = mountPainter()

      expect(painter.tool.value).toBe('eraser')
      expect(painter.brushSize.value).toBe(42)
      expect(painter.brushColor.value).toBe('#ff0000')
      expect(painter.brushOpacity.value).toBe(0.5)
      expect(painter.brushHardness.value).toBe(0.8)
    })

    it('restores backgroundColor from the bg_color widget', async () => {
      makePaintNode([{ name: 'bg_color', type: 'color', value: '#123456' }])

      const { painter } = mountPainter()

      expect(painter.backgroundColor.value).toBe('#123456')
    })

    it('keeps defaults when no properties are stored', () => {
      const { painter } = mountPainter()

      expect(painter.tool.value).toBe('brush')
      expect(painter.brushSize.value).toBe(20)
      expect(painter.brushColor.value).toBe('#ffffff')
      expect(painter.brushOpacity.value).toBe(1)
      expect(painter.brushHardness.value).toBe(1)
    })
  })

  describe('saveSettingsToProperties', () => {
    it('persists tool settings to node properties when they change', async () => {
      const { node } = makePaintNode()
      const { painter } = mountPainter()

      painter.tool.value = 'eraser'
      painter.brushSize.value = 50
      painter.brushColor.value = '#00ff00'
      painter.brushOpacity.value = 0.7
      painter.brushHardness.value = 0.3

      await nextTick()

      expect(node.properties.painterTool).toBe('eraser')
      expect(node.properties.painterBrushSize).toBe(50)
      expect(node.properties.painterBrushColor).toBe('#00ff00')
      expect(node.properties.painterBrushOpacity).toBe(0.7)
      expect(node.properties.painterBrushHardness).toBe(0.3)
    })
  })

  describe('background color projection', () => {
    it('writes color edits through the widget and notifies its callback', async () => {
      const { callbacks } = makePaintNode([
        { name: 'bg_color', type: 'color', value: '#000000' },
      ])

      const { painter } = mountPainter()

      painter.backgroundColor.value = '#ff00ff'
      await nextTick()

      expect(storedValue('bg_color')).toBe('#ff00ff')
      expect(callbacks['bg_color']).toHaveBeenCalledWith('#ff00ff')
    })

    it('projects external background color store writes', async () => {
      makePaintNode([{ name: 'bg_color', type: 'color', value: '#000000' }])
      const { painter } = mountPainter()

      useWidgetValueStore().setValue(widgetOf('bg_color').widgetId!, '#123456')
      await nextTick()

      expect(painter.backgroundColor.value).toBe('#123456')
    })
  })

  describe('updateInputImageUrl', () => {
    it('sets isImageInputConnected to false when input is not connected', () => {
      const { painter } = mountPainter()

      expect(painter.isImageInputConnected.value).toBe(false)
      expect(painter.inputImageUrl.value).toBeNull()
    })

    it('sets isImageInputConnected to true when input is connected', () => {
      const { node } = makePaintNode()
      node.addInput('image', 'IMAGE')
      const source = new LGraphNode('LoadImage')
      source.addOutput('IMAGE', 'IMAGE')
      node.graph?.add(source)
      source.connect(0, node, 0)

      const { painter } = mountPainter()

      expect(painter.isImageInputConnected.value).toBe(true)
    })

    it('finds the image input by name when it is not the first slot', () => {
      const { node } = makePaintNode()
      node.addInput('mask', 'MASK')
      node.addInput('image', 'IMAGE')
      const source = new LGraphNode('LoadImage')
      source.addOutput('IMAGE', 'IMAGE')
      node.graph?.add(source)
      source.connect(0, node, 1)
      useNodeOutputStore().setNodeOutputs(source, 'photo.png')

      const { painter } = mountPainter()

      expect(painter.isImageInputConnected.value).toBe(true)
      expect(painter.inputImageUrl.value).toContain('filename=photo.png')
    })

    it('shows the image fed into the subgraph input of a promoted painter', () => {
      const { host, maskWidgetId } = hostedPainterWithImageSource()

      const { painter } = mountPainter(host.id, '', maskWidgetId)

      expect(painter.inputImageUrl.value).toContain('filename=photo.png')
    })

    it('reports a promoted painter disconnected once the subgraph node input is unlinked', () => {
      const { host, maskWidgetId } = hostedPainterWithImageSource()
      const { painter } = mountPainter(host.id, '', maskWidgetId)
      expect(painter.isImageInputConnected.value).toBe(true)

      host.disconnectInput(0)

      expect(painter.isImageInputConnected.value).toBe(false)
      expect(painter.inputImageUrl.value).toBeNull()
    })
  })

  describe('handleInputImageLoad', () => {
    it('updates canvas size widgets from loaded image dimensions', () => {
      const { callbacks } = makePaintNode([
        { name: 'width', type: 'number', value: 512 },
        { name: 'height', type: 'number', value: 512 },
      ])

      const { painter } = mountPainter()

      const image = document.createElement('img')
      Object.defineProperties(image, {
        naturalWidth: { value: 1920 },
        naturalHeight: { value: 1080 },
      })
      image.addEventListener('load', painter.handleInputImageLoad)
      image.dispatchEvent(new Event('load'))

      expect(painter.canvasWidth.value).toBe(1920)
      expect(painter.canvasHeight.value).toBe(1080)
      expect(storedValue('width')).toBe(1920)
      expect(storedValue('height')).toBe(1080)
      expect(callbacks['width']).toHaveBeenCalledWith(1920)
      expect(callbacks['height']).toHaveBeenCalledWith(1080)
    })
  })

  describe('cursor visibility', () => {
    it('sets cursorVisible to true on pointer enter', () => {
      const { painter } = mountPainter()

      painter.handlePointerEnter()
      expect(painter.cursorVisible.value).toBe(true)
    })

    it('sets cursorVisible to false on pointer leave', () => {
      const { painter } = mountPainter()

      painter.handlePointerEnter()
      painter.handlePointerLeave()
      expect(painter.cursorVisible.value).toBe(false)
    })
  })

  describe('displayBrushSize', () => {
    it('scales brush size by canvas display ratio', () => {
      const { painter } = mountPainter()

      // canvasDisplayWidth=512, canvasWidth=512 → ratio=1
      // hardness=1 → effectiveRadius = radius * 1.0
      // displayBrushSize = (20/2) * 1.0 * 2 * 1 = 20
      expect(painter.displayBrushSize.value).toBe(20)
    })

    it('increases for soft brush hardness', () => {
      const { painter } = mountPainter()

      painter.brushHardness.value = 0
      // hardness=0 → effectiveRadius = 10 * 1.5 = 15
      // displayBrushSize = 15 * 2 * 1 = 30
      expect(painter.displayBrushSize.value).toBe(30)
    })
  })

  describe('activeHardness (via displayBrushSize)', () => {
    it('returns 1 for eraser regardless of brushHardness', () => {
      const { painter } = mountPainter()

      painter.brushHardness.value = 0.3
      painter.tool.value = 'eraser'

      // eraser hardness=1 → displayBrushSize = 10 * 1.0 * 2 = 20
      expect(painter.displayBrushSize.value).toBe(20)
    })

    it('uses brushHardness for brush tool', () => {
      const { painter } = mountPainter()

      painter.tool.value = 'brush'
      painter.brushHardness.value = 0.5
      // hardness=0.5 → scale=1.25 → 10*1.25*2 = 25
      expect(painter.displayBrushSize.value).toBe(25)
    })
  })

  describe('after the graph is reloaded', () => {
    function reloadPaintNode(widgets: PaintWidgetSpec[]) {
      makePaintNode(widgets)
      app.rootGraph.events.dispatch('configured')
    }

    it('reads the canvas size from the reloaded node', async () => {
      makePaintNode([{ name: 'width', type: 'number', value: 1024 }])
      const { painter } = mountPainter()

      reloadPaintNode([{ name: 'width', type: 'number', value: 256 }])
      await nextTick()

      expect(painter.canvasWidth.value).toBe(256)
    })

    it('takes the brush settings stored on the reloaded node', async () => {
      makePaintNode()
      const { painter } = mountPainter()
      painter.brushSize.value = 40
      await nextTick()

      const { node } = makePaintNode()
      node.properties.painterBrushSize = 12
      app.rootGraph.events.dispatch('configured')
      await nextTick()

      expect(painter.brushSize.value).toBe(12)
    })
  })

  describe('clearing the canvas', () => {
    it('clears the cached upload reference when the user clears the canvas', () => {
      makePaintNode([{ name: 'mask', type: 'string', value: '' }])

      const fakeCanvas = document.createElement('canvas')
      fakeCanvas.width = 4
      fakeCanvas.height = 4
      stub2dContext(
        fakeCanvas,
        createMockCanvasRenderingContext2D({ clearRect: vi.fn() }),
      )

      const { painter, canvasEl, modelValue } = mountPainter(
        toNodeId('test-node'),
        'painter/old-upload.png [temp]',
      )
      canvasEl.value = fakeCanvas

      painter.handleClear()

      expect(modelValue.value).toBe('')
    })
  })

  describe('node history', () => {
    const historyScope: WidgetHistoryScope = {
      rootGraphId: 'root',
      widgetId: widgetId('root', toNodeId('test-node'), 'mask'),
    }

    function mountPaintNode(mask: string) {
      const { node } = makePaintNode([
        { name: 'mask', type: 'string', value: '' },
        { name: 'width', type: 'number', value: 2 },
        { name: 'height', type: 'number', value: 2 },
      ])
      const mounted = mountPainter(
        toNodeId('test-node'),
        mask,
        registerTestWidget({
          name: 'mask',
          nodeId: toNodeId('test-node'),
          value: '',
        }),
        () => historyScope,
      )
      return { mounted, node }
    }

    function mountWithHistory(
      mount: () => {
        mounted: ReturnType<typeof mountPainter>
        node: LGraphNode
      } = () => mountPaintNode(''),
    ) {
      const painted: { width: number; height: number; x: number; y: number }[] =
        []
      const ctx = fromPartial<CanvasRenderingContext2D>({
        save: vi.fn(),
        restore: vi.fn(),
        clearRect: vi.fn(),
        drawImage: fromAny<CanvasRenderingContext2D['drawImage'], unknown>(
          (image: HTMLCanvasElement, x: number, y: number) => {
            painted.push({ width: image.width, height: image.height, x, y })
          },
        ),
      })
      const { mounted, node } = mount()
      const canvas = fromPartial<HTMLCanvasElement>({
        width: 2,
        height: 2,
        getContext: fromAny<HTMLCanvasElement['getContext'], unknown>(
          () => ctx,
        ),
        toBlob: vi.fn(),
      })
      Object.assign(ctx, { canvas })
      mounted.canvasEl.value = canvas
      const createElement = document.createElement.bind(document)
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
        tag === 'canvas'
          ? fromPartial<HTMLCanvasElement>({
              width: 0,
              height: 0,
              getContext: fromAny<HTMLCanvasElement['getContext'], unknown>(
                () =>
                  fromPartial<CanvasRenderingContext2D>({ drawImage: vi.fn() }),
              ),
            })
          : createElement(tag),
      )
      return { ...mounted, painted, node }
    }

    async function encodeAfterUndo(
      mounted: ReturnType<typeof mountWithHistory>,
    ) {
      mounted.painter.handleClear()
      await mounted.painter.undo()
      const [encoded] = vi.mocked(mounted.canvasEl.value!.toBlob).mock.calls[0]
      return encoded
    }

    it('undoes a clear by repainting the whole canvas', async () => {
      const { painter, painted } = mountWithHistory()

      painter.handleClear()
      expect(painter.canUndo.value).toBe(true)

      await painter.undo()
      expect(painted).toContainEqual({ width: 2, height: 2, x: 0, y: 0 })
      expect(painter.canRedo.value).toBe(true)
    })

    it('keeps the canvas an undo brings back as the drawing to send', async () => {
      const mounted = mountWithHistory()
      const encoded = await encodeAfterUndo(mounted)
      const restored = new Blob(['restored'])

      encoded(restored)

      const draft = usePainterDraftStore().getDraft(drawingIdOf(mounted.node))
      assert.exists(draft)
      expect(draft.mask).toBe('')
      await expect(draft.image).resolves.toBe(restored)
    })

    it('undoes a stroke by repainting only the area it covered', async () => {
      const { painter, canvasEl, painted } = mountWithHistory()
      const drawingCtx = fromPartial<CanvasRenderingContext2D>({
        save: vi.fn(),
        restore: vi.fn(),
        clearRect: vi.fn(),
        drawImage: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
      })
      vi.spyOn(document, 'createElement').mockImplementation(() =>
        fromPartial<HTMLCanvasElement>({
          width: 0,
          height: 0,
          getContext: fromAny<HTMLCanvasElement['getContext'], unknown>(
            () => drawingCtx,
          ),
        }),
      )
      const canvas = canvasEl.value!
      canvas.width = 100
      canvas.height = 100
      canvas.getBoundingClientRect = () =>
        fromPartial<DOMRect>({ left: 0, top: 0, width: 100, height: 100 })
      painter.brushSize.value = 10
      const target = {
        setPointerCapture: vi.fn(),
        releasePointerCapture: vi.fn(),
      }
      const pointer = (type: string, at: number) => {
        const event = new PointerEvent(type, {
          button: 0,
          clientX: at,
          clientY: at,
        })
        Object.defineProperty(event, 'target', { value: target })
        return event
      }

      painter.handlePointerDown(pointer('pointerdown', 50))
      painter.handlePointerMove(pointer('pointermove', 60))
      painter.handlePointerUp(pointer('pointerup', 60))
      await painter.undo()

      expect(painted).toContainEqual({ width: 20, height: 20, x: 45, y: 45 })
    })

    describe('published drawing', () => {
      beforeEach(() => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:drawing')
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
      })

      it('publishes a promoted painter’s drawing under its own mask widget', async () => {
        const mounted = mountWithHistory(() => {
          vi.mocked(app.rootGraph.getNodeById).mockRestore()
          const subgraph = createTestSubgraph({ rootGraph: app.rootGraph })
          app.rootGraph.subgraphs.set(subgraph.id, subgraph)
          const host = createTestSubgraphNode(subgraph)
          app.rootGraph.add(host)
          const interior = new LGraphNode('Painter')
          subgraph.add(interior)
          const maskId = promotedMaskWidget(interior, host)
          return {
            mounted: mountPainter(host.id, '', maskId, () => historyScope),
            node: interior,
          }
        })

        const encoded = await encodeAfterUndo(mounted)
        encoded(new Blob(['stroke']))

        expect(
          useWidgetPreviewStore().getImageUrl(drawingIdOf(mounted.node)),
        ).toBe('blob:drawing')
      })

      it('keeps a cleared drawing unpublished when an earlier encode finishes late', async () => {
        const mounted = mountWithHistory()
        const encoded = await encodeAfterUndo(mounted)

        mounted.painter.handleClear()
        encoded(new Blob(['stroke']))

        expect(
          useWidgetPreviewStore().getImageUrl(drawingIdOf(mounted.node)),
        ).toBeUndefined()
      })

      it('publishes nothing for a node removed while its drawing encodes', async () => {
        const mounted = mountWithHistory()
        const encoded = await encodeAfterUndo(mounted)

        const id = drawingIdOf(mounted.node)
        useWidgetValueStore().clearNode(
          parseWidgetId(id).graphId,
          mounted.node.id,
        )
        encoded(new Blob(['stroke']))

        expect(useWidgetPreviewStore().getImageUrl(id)).toBeUndefined()
      })
    })

    it('ignores a stroke started while an undo is still running', async () => {
      const { painter, canvasEl } = mountWithHistory()
      canvasEl.value!.getBoundingClientRect = () =>
        fromPartial<DOMRect>({ left: 0, top: 0, width: 2, height: 2 })
      painter.handleClear()
      const event = new PointerEvent('pointerdown', { button: 0 })
      Object.defineProperty(event, 'target', {
        value: { setPointerCapture: vi.fn() },
      })

      const undoing = painter.undo()
      painter.handlePointerDown(event)
      await undoing

      expect(painter.canUndo.value).toBe(false)
      expect(painter.canRedo.value).toBe(true)
    })

    it('drops the history when the mask is replaced from outside', async () => {
      const { painter, modelValue } = mountWithHistory()
      painter.handleClear()

      modelValue.value = 'painter/other.png [input]'
      await nextTick()

      expect(painter.canUndo.value).toBe(false)
    })

    it.for([
      { case: 'the same mask', mask: 'painter/a.png [input]' },
      { case: 'a replacement mask', mask: 'painter/b.png [input]' },
    ])('has nothing to undo after remounting with $case', async ({ mask }) => {
      const first = mountWithHistory(() =>
        mountPaintNode('painter/a.png [input]'),
      )
      first.painter.handleClear()
      first.unmount()

      const second = mountWithHistory(() => mountPaintNode(mask))
      await second.painter.undo()

      expect(second.painter.canUndo.value).toBe(false)
      expect(second.painted).toEqual([])
    })

    it('frees the history of an unmounted painter', () => {
      const { painter, unmount } = mountWithHistory()
      painter.handleClear()

      unmount()

      expect(useWidgetHistoryStore().canUndo(historyScope)).toBe(false)
    })

    it('leaves the history of a painter mounted alongside it', async () => {
      const first = mountWithHistory()
      first.painter.handleClear()

      const second = mountWithHistory()
      await second.painter.undo()

      expect(second.painted).toEqual([])
      expect(first.painter.canUndo.value).toBe(true)
    })

    it('drops the history when the canvas size changes', async () => {
      const { painter } = mountWithHistory()
      painter.handleClear()
      vi.spyOn(document, 'createElement').mockReturnValue(
        fromPartial<HTMLCanvasElement>({
          getContext: fromAny<HTMLCanvasElement['getContext'], unknown>(() =>
            fromPartial<CanvasRenderingContext2D>({ drawImage: vi.fn() }),
          ),
        }),
      )

      painter.canvasWidth.value = 4
      await nextTick()

      expect(painter.canUndo.value).toBe(false)
    })
  })

  describe('restoreCanvas', () => {
    it('calls api.apiURL with parsed filename params when modelValue is set', () => {
      vi.mocked(api.apiURL).mockClear()

      mountPainter(toNodeId('test-node'), 'painter/my-image.png [temp]')

      expect(api.apiURL).toHaveBeenCalledWith(
        expect.stringContaining('filename=my-image.png'),
      )
      expect(api.apiURL).toHaveBeenCalledWith(
        expect.stringContaining('subfolder=painter'),
      )
      expect(api.apiURL).toHaveBeenCalledWith(
        expect.stringContaining('type=temp'),
      )
    })
  })

  describe('mask replaced from outside', () => {
    interface DrawnImage {
      image: unknown
      width: number
      height: number
    }

    function fakeCanvas(width: number, height: number) {
      let drawn: DrawnImage[] = []
      const size = { width, height }
      const canvas = fromPartial<HTMLCanvasElement>({
        get width() {
          return size.width
        },
        set width(next: number) {
          size.width = next
          drawn = []
        },
        get height() {
          return size.height
        },
        set height(next: number) {
          size.height = next
          drawn = []
        },
        getBoundingClientRect: () =>
          fromPartial<DOMRect>({
            left: 0,
            top: 0,
            width: size.width,
            height: size.height,
          }),
        toBlob: vi.fn(),
        getContext: fromAny<HTMLCanvasElement['getContext'], unknown>(() =>
          paintingContext({
            clear: () => {
              drawn = []
            },
            draw: (image) => {
              drawn.push(
                ...(canvases.get(toRaw(image))?.() ?? [
                  { image, width: size.width, height: size.height },
                ]),
              )
            },
          }),
        ),
      })
      canvases.set(canvas, () => drawn)
      return { canvas, contents: () => drawn }
    }

    const canvases = new Map<unknown, () => DrawnImage[]>()

    function paintingContext(surface: {
      clear: () => void
      draw: (image: unknown) => void
    }) {
      const gradient = { addColorStop: () => {} }
      const ignored = () => gradient
      const drawing: Record<string, unknown> = {
        clearRect: surface.clear,
        drawImage: surface.draw,
        fill: () => surface.draw('brush stroke'),
      }
      return new Proxy(drawing, {
        get: (target, key) =>
          typeof key === 'string' && key in target ? target[key] : ignored,
      })
    }

    function stubImages(naturalSize = 512) {
      const images: { onload: () => void }[] = []
      vi.stubGlobal(
        'Image',
        class {
          crossOrigin = ''
          src = ''
          naturalWidth = naturalSize
          naturalHeight = naturalSize
          onload = () => {}
          onerror = () => {}
          constructor() {
            images.push(this)
          }
        },
      )
      return images
    }

    const canvasHistory: WidgetHistoryScope = {
      rootGraphId: 'canvas-root',
      widgetId: widgetId('canvas-root', toNodeId('test-node'), 'mask'),
    }

    function sizedPaintNode() {
      return makePaintNode([
        { name: 'width', type: 'number', value: 512 },
        { name: 'height', type: 'number', value: 512 },
      ]).node
    }

    function mountWithCanvas(initialMask = '', node = sizedPaintNode()) {
      const mounted = mountPainter(
        toNodeId('test-node'),
        initialMask,
        undefined,
        () => canvasHistory,
      )
      const createElement = document.createElement.bind(document)
      vi.spyOn(document, 'createElement').mockImplementation(
        (tagName: string, options?: ElementCreationOptions) =>
          tagName === 'canvas'
            ? fakeCanvas(0, 0).canvas
            : createElement(tagName, options),
      )
      const main = fakeCanvas(512, 512)
      mounted.canvasEl.value = main.canvas
      return { ...mounted, node, contents: main.contents }
    }

    async function restoreMask(
      modelValue: { value: string },
      mask: string,
      images: { onload: () => void }[],
    ) {
      modelValue.value = mask
      await nextTick()
      images.at(-1)?.onload()
      await nextTick()
    }

    it('shows only the mask a reload puts on the widget', async () => {
      const images = stubImages()
      const { modelValue, contents } = mountWithCanvas()
      await restoreMask(modelValue, 'painter/first.png [temp]', images)

      await restoreMask(modelValue, 'painter/second.png [temp]', images)

      expect(contents()).toEqual([
        { image: images[1], width: 512, height: 512 },
      ])
    })

    it('draws a restored mask larger than the canvas at its full size', async () => {
      const images = stubImages(1024)
      const { painter, modelValue, contents } = mountWithCanvas()

      await restoreMask(modelValue, 'painter/large.png [temp]', images)

      expect(painter.canvasWidth.value).toBe(1024)
      expect(contents()).toEqual([
        { image: images[0], width: 1024, height: 1024 },
      ])
    })

    it('clears the canvas when a reload empties the mask', async () => {
      const images = stubImages()
      const { modelValue, contents } = mountWithCanvas()
      await restoreMask(modelValue, 'painter/restored.png [temp]', images)

      modelValue.value = ''
      await nextTick()

      expect(contents()).toEqual([])
    })

    it('keeps a stroke drawn while a restored mask is still loading', async () => {
      const images = stubImages()
      const { painter, modelValue, contents } = mountWithCanvas()
      modelValue.value = 'painter/restored.png [temp]'
      await nextTick()

      painter.handlePointerDown(
        new PointerEvent('pointerdown', {
          button: 0,
          clientX: 10,
          clientY: 10,
        }),
      )
      images[0].onload()

      expect(contents().map(({ image }) => image)).not.toContain(images[0])
      expect(contents().map(({ image }) => image)).toContain('brush stroke')
    })

    it('ignores a mask load that a newer mask overtook', async () => {
      const images = stubImages()
      const { modelValue, contents } = mountWithCanvas()

      modelValue.value = 'painter/older.png [temp]'
      await nextTick()
      modelValue.value = 'painter/newer.png [temp]'
      await nextTick()
      images[1].onload()
      images[0].onload()

      expect(contents()).toEqual([
        { image: images[1], width: 512, height: 512 },
      ])
    })

    describe('drawing not yet sent', () => {
      function drawStroke(painter: PainterResult) {
        painter.handlePointerDown(
          new PointerEvent('pointerdown', {
            button: 0,
            clientX: 10,
            clientY: 10,
          }),
        )
        painter.handlePointerUp(
          new PointerEvent('pointerup', {
            button: 0,
            clientX: 10,
            clientY: 10,
          }),
        )
      }

      function encodeCanvasAs(
        canvasEl: { value: HTMLCanvasElement | null },
        blob: Blob,
      ) {
        const canvas = canvasEl.value
        assert.exists(canvas)
        vi.mocked(canvas.toBlob).mockImplementation((done) => done(blob))
      }

      function decodeDrawingsAs(width: number, height: number) {
        const bitmap = fromPartial<ImageBitmap>({
          width,
          height,
          close: vi.fn(),
        })
        vi.stubGlobal(
          'createImageBitmap',
          vi.fn(() => Promise.resolve(bitmap)),
        )
        return bitmap
      }

      it('saves a finished stroke as the drawing to send on top of the current mask', async () => {
        stubImages()
        const { painter, node, canvasEl } = mountWithCanvas(
          'painter/base.png [input]',
        )
        const stroke = new Blob(['stroke'])
        encodeCanvasAs(canvasEl, stroke)

        drawStroke(painter)

        const draft = usePainterDraftStore().getDraft(drawingIdOf(node))
        assert.exists(draft)
        expect(draft.mask).toBe('painter/base.png [input]')
        await expect(draft.image).resolves.toBe(stroke)
      })

      it('shows the unsent drawing on a new mount instead of loading the saved mask', async () => {
        const images = stubImages()
        const bitmap = decodeDrawingsAs(300, 200)
        const node = sizedPaintNode()
        usePainterDraftStore().saveDraft(
          drawingIdOf(node),
          'painter/base.png [input]',
          Promise.resolve(new Blob(['stroke'])),
        )

        const { painter, contents } = mountWithCanvas(
          'painter/base.png [input]',
          node,
        )

        await vi.waitFor(() =>
          expect(contents()).toEqual([
            { image: bitmap, width: 300, height: 200 },
          ]),
        )
        expect(painter.canvasWidth.value).toBe(300)
        expect(painter.canvasHeight.value).toBe(200)
        expect(images).toEqual([])
      })

      it('keeps the unsent drawing when restoring it resizes the canvas', async () => {
        stubImages()
        const bitmap = decodeDrawingsAs(300, 200)
        const node = sizedPaintNode()
        const saved = Promise.resolve(new Blob(['stroke']))
        usePainterDraftStore().saveDraft(
          drawingIdOf(node),
          'painter/base.png [input]',
          saved,
        )

        const { contents } = mountWithCanvas('painter/base.png [input]', node)
        await vi.waitFor(() =>
          expect(contents()).toEqual([
            { image: bitmap, width: 300, height: 200 },
          ]),
        )
        await nextTick()

        expect(usePainterDraftStore().getDraft(drawingIdOf(node))?.image).toBe(
          saved,
        )
      })

      it('ignores a stroke started while the unsent drawing is still being restored', async () => {
        stubImages()
        const bitmap = fromPartial<ImageBitmap>({
          width: 512,
          height: 512,
          close: vi.fn(),
        })
        let finishDecode!: (decoded: ImageBitmap) => void
        const decode = vi.fn(
          () =>
            new Promise<ImageBitmap>((resolve) => {
              finishDecode = resolve
            }),
        )
        vi.stubGlobal('createImageBitmap', decode)
        const node = sizedPaintNode()
        const saved = Promise.resolve(new Blob(['stroke']))
        usePainterDraftStore().saveDraft(
          drawingIdOf(node),
          'painter/base.png [input]',
          saved,
        )
        const { painter, canvasEl, contents } = mountWithCanvas(
          'painter/base.png [input]',
          node,
        )
        encodeCanvasAs(canvasEl, new Blob(['stroke on a blank canvas']))
        await vi.waitFor(() => expect(decode).toHaveBeenCalled())

        drawStroke(painter)
        finishDecode(bitmap)

        await vi.waitFor(() =>
          expect(contents()).toEqual([
            { image: bitmap, width: 512, height: 512 },
          ]),
        )
        expect(usePainterDraftStore().getDraft(drawingIdOf(node))?.image).toBe(
          saved,
        )
      })

      it('sends the resized canvas instead of the drawing saved before the resize', async () => {
        const { painter, node, canvasEl } = mountWithCanvas()
        encodeCanvasAs(canvasEl, new Blob(['512 wide stroke']))
        drawStroke(painter)
        const cropped = new Blob(['256 wide stroke'])
        encodeCanvasAs(canvasEl, cropped)

        painter.canvasWidth.value = 256
        await nextTick()

        expect(canvasEl.value?.width).toBe(256)
        const draft = usePainterDraftStore().getDraft(drawingIdOf(node))
        assert.exists(draft)
        await expect(draft.image).resolves.toBe(cropped)
      })

      it('saves no drawing to send when a painter without one is resized', async () => {
        const { painter, node } = mountWithCanvas()

        painter.canvasWidth.value = 256
        await nextTick()

        expect(
          usePainterDraftStore().getDraft(drawingIdOf(node)),
        ).toBeUndefined()
      })

      it('loads the saved mask and drops a drawing made on top of another mask', () => {
        const images = stubImages()
        const node = sizedPaintNode()
        const drafts = usePainterDraftStore()
        drafts.saveDraft(
          drawingIdOf(node),
          'painter/old.png [input]',
          Promise.resolve(new Blob(['stroke'])),
        )

        const { contents } = mountWithCanvas('painter/new.png [input]', node)
        images[0].onload()

        expect(drafts.getDraft(drawingIdOf(node))).toBeUndefined()
        expect(contents()).toEqual([
          { image: images[0], width: 512, height: 512 },
        ])
      })

      it('loads the saved mask when the unsent drawing cannot be decoded', async () => {
        const images = stubImages()
        vi.stubGlobal(
          'createImageBitmap',
          vi.fn(() => Promise.reject(new Error('corrupt drawing'))),
        )
        const node = sizedPaintNode()
        usePainterDraftStore().saveDraft(
          drawingIdOf(node),
          'painter/base.png [input]',
          Promise.resolve(new Blob(['stroke'])),
        )

        const { contents } = mountWithCanvas('painter/base.png [input]', node)
        await vi.waitFor(() => expect(images).toHaveLength(1))
        images[0].onload()

        expect(contents()).toEqual([
          { image: images[0], width: 512, height: 512 },
        ])
      })

      it('forgets the unsent drawing when the canvas is cleared', () => {
        const { painter, node, canvasEl } = mountWithCanvas()
        encodeCanvasAs(canvasEl, new Blob(['stroke']))
        drawStroke(painter)

        painter.handleClear()

        expect(
          usePainterDraftStore().getDraft(drawingIdOf(node)),
        ).toBeUndefined()
      })

      function startStroke(painter: PainterResult) {
        painter.handlePointerDown(
          new PointerEvent('pointerdown', {
            button: 0,
            clientX: 10,
            clientY: 10,
          }),
        )
      }

      it('saves the stroke in progress as the drawing to send when a run captures it', async () => {
        const { painter, node, canvasEl } = mountWithCanvas()
        const drafts = usePainterDraftStore()
        const inProgress = new Blob(['stroke in progress'])
        encodeCanvasAs(canvasEl, inProgress)
        startStroke(painter)

        drafts.captureLiveDrawing(drawingIdOf(node))

        const captured = drafts.getDraft(drawingIdOf(node))
        assert.exists(captured)
        await expect(captured.image).resolves.toBe(inProgress)

        const finished = new Blob(['finished stroke'])
        encodeCanvasAs(canvasEl, finished)
        painter.handlePointerUp(
          new PointerEvent('pointerup', {
            button: 0,
            clientX: 10,
            clientY: 10,
          }),
        )

        await expect(drafts.getDraft(drawingIdOf(node))?.image).resolves.toBe(
          finished,
        )
        expect(painter.canUndo.value).toBe(true)
      })

      it('saves nothing when a run captures a painter with no stroke in progress', () => {
        const { node, canvasEl } = mountWithCanvas()
        encodeCanvasAs(canvasEl, new Blob(['blank canvas']))
        const drafts = usePainterDraftStore()

        drafts.captureLiveDrawing(drawingIdOf(node))

        expect(drafts.getDraft(drawingIdOf(node))).toBeUndefined()
      })

      it('saves nothing when a run captures a painter unmounted mid-stroke', () => {
        const { painter, node, canvasEl, unmount } = mountWithCanvas()
        encodeCanvasAs(canvasEl, new Blob(['stroke in progress']))
        startStroke(painter)
        unmount()
        const drafts = usePainterDraftStore()

        drafts.captureLiveDrawing(drawingIdOf(node))

        expect(drafts.getDraft(drawingIdOf(node))).toBeUndefined()
      })

      it('keeps the canvas and its undo history when a run stores the drawing', async () => {
        const images = stubImages()
        const { painter, node, canvasEl, modelValue, contents } =
          mountWithCanvas()
        encodeCanvasAs(canvasEl, new Blob(['stroke']))
        drawStroke(painter)
        const drafts = usePainterDraftStore()
        const draft = drafts.getDraft(drawingIdOf(node))
        assert.exists(draft)

        drafts.markUploaded(drawingIdOf(node), draft, 'painter/uploaded.png')
        modelValue.value = 'painter/uploaded.png'
        await nextTick()

        expect(images).toEqual([])
        expect(contents().map(({ image }) => image)).toContain('brush stroke')
        expect(painter.canUndo.value).toBe(true)
      })
    })
  })

  describe('handleClear', () => {
    it('does not throw when canvas element is null', () => {
      const { painter } = mountPainter()

      expect(() => painter.handleClear()).not.toThrow()
    })
  })

  describe('handlePointerDown', () => {
    it('ignores non-primary button clicks', () => {
      const { painter } = mountPainter()

      const mockSetPointerCapture = vi.fn()
      const event = new PointerEvent('pointerdown', {
        button: 2,
      })
      Object.defineProperty(event, 'target', {
        value: {
          setPointerCapture: mockSetPointerCapture,
        },
      })

      painter.handlePointerDown(event)

      expect(mockSetPointerCapture).not.toHaveBeenCalled()
    })

    it('tolerates setPointerCapture throwing for synthetic events', () => {
      const { painter } = mountPainter()

      const event = new PointerEvent('pointerdown', { button: 0, pointerId: 1 })
      Object.defineProperty(event, 'target', {
        value: {
          setPointerCapture: vi.fn(() => {
            throw new DOMException('NotFoundError')
          }),
          getBoundingClientRect: vi.fn(() => ({
            left: 0,
            top: 0,
            width: 100,
            height: 100,
          })),
        },
      })

      expect(() => painter.handlePointerDown(event)).not.toThrow()
    })
  })

  describe('handlePointerUp', () => {
    it('ignores non-primary button releases', () => {
      const { painter } = mountPainter()

      const mockReleasePointerCapture = vi.fn()
      const target = document.createElement('canvas')
      target.releasePointerCapture = mockReleasePointerCapture
      target.addEventListener('pointerup', painter.handlePointerUp)
      target.dispatchEvent(new PointerEvent('pointerup', { button: 2 }))

      expect(mockReleasePointerCapture).not.toHaveBeenCalled()
    })

    it('tolerates releasePointerCapture throwing for synthetic events', () => {
      const { painter } = mountPainter()

      const target = document.createElement('canvas')
      target.releasePointerCapture = vi.fn(() => {
        throw new DOMException('NotFoundError')
      })
      target.addEventListener('pointerup', painter.handlePointerUp)

      expect(() =>
        target.dispatchEvent(
          new PointerEvent('pointerup', { button: 0, pointerId: 1 }),
        ),
      ).not.toThrow()
    })
  })
})
