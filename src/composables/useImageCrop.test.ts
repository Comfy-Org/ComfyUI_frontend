import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { useResizeObserver } from '@vueuse/core'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, nextTick, ref, computed } from 'vue'
import { createI18n } from 'vue-i18n'

import WidgetImageCrop from '@/components/imagecrop/WidgetImageCrop.vue'
import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { registerTestWidget } from '@/renderer/extensions/vueNodes/widgets/components/widgetTestUtils'
import { app } from '@/scripts/app'
import { emitGraphRestored } from '@/scripts/graphRestore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

import { imageCropLoadingAfterUrlChange, useImageCrop } from './useImageCrop'

const resizeObserverCallbacks: Array<() => void> = []

const CROP_NODE_ID = toNodeId(2)

vi.mock(import('@vueuse/core'), { spy: true })

const mockCanvasNode = vi.fn<() => LGraphNode | undefined>()
vi.mock(import('@/scripts/app'))

const liveGraphNodes = vi.hoisted(() => ({
  reloads: new Set<() => void>(),
}))

vi.mock(import('@/composables/useLiveGraphNode'), async () => {
  const { computed, onScopeDispose, shallowRef } = await import('vue')
  return {
    useLiveGraphNode: (resolve) => {
      const node = shallowRef(resolve() ?? undefined)
      const reload = () => (node.value = resolve() ?? undefined)
      liveGraphNodes.reloads.add(reload)
      onScopeDispose(() => liveGraphNodes.reloads.delete(reload))
      return computed(() => node.value)
    },
  }
})

function reloadGraph() {
  for (const reload of liveGraphNodes.reloads) reload()
}

const onEditEnd = vi.fn()

function addImageSource(graph: LGraph, type = 'IMAGE') {
  const source = new LGraphNode('LoadImage')
  source.addOutput('IMAGE', type)
  graph.add(source)
  return source
}

function addCropNode(
  graph: LGraph,
  inputs = [{ name: 'image', type: 'IMAGE' }],
) {
  const crop = new LGraphNode('ImageCropV2')
  for (const { name, type } of inputs) crop.addInput(name, type)
  graph.add(crop)
  return crop
}

beforeEach(() => {
  vi.mocked(useResizeObserver).mockImplementation((_target, cb) => {
    resizeObserverCallbacks.push(() => cb([], fromPartial<ResizeObserver>({})))
    return { stop: vi.fn(), isSupported: computed(() => true) }
  })
  const canvasGraph = app.canvas.graph
  if (!canvasGraph) throw new Error('Expected a canvas graph')
  vi.spyOn(canvasGraph, 'getNodeById').mockImplementation(
    () => mockCanvasNode() ?? null,
  )
  useCanvasStore().canvas = fromPartial<LGraphCanvas>({
    graph: { rootGraph: { id: 'test-graph' } },
  })
})

function imageCropHarness(widgetId: WidgetId) {
  return defineComponent({
    name: 'ImageCropHarness',
    props: {
      nodeId: { type: Number, default: 2 },
    },
    setup(props) {
      const modelValue = ref({ x: 40, y: 40, width: 160, height: 120 })
      const imageEl = ref<HTMLImageElement | null>(null)
      const containerEl = ref<HTMLDivElement | null>(null)
      return {
        modelValue,
        imageEl,
        containerEl,
        ...useImageCrop(toNodeId(props.nodeId), {
          widgetId,
          imageEl,
          containerEl,
          modelValue,
          onEditEnd,
        }),
      }
    },
    template: `
    <div
      ref="containerEl"
      style="width:400px;height:300px;position:relative;overflow:hidden"
    >
      <img v-if="imageUrl" ref="imageEl" :src="imageUrl" alt="" />
    </div>
  `,
  })
}

function flushResizeObservers() {
  for (const cb of Array.from(resizeObserverCallbacks)) {
    cb()
  }
}

function mountContainerLayout(
  el: HTMLElement,
  width: number,
  height: number,
  rectWidth = width,
) {
  Object.defineProperty(el, 'clientWidth', {
    configurable: true,
    value: width,
  })
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    value: height,
  })
  el.getBoundingClientRect = () => ({
    width: rectWidth,
    height,
    top: 0,
    left: 0,
    right: rectWidth,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
}

function makePointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  target: HTMLElement,
  clientX: number,
  clientY: number,
) {
  const ev = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    clientX,
    clientY,
  })
  Object.defineProperty(ev, 'target', {
    configurable: true,
    enumerable: true,
    value: target,
  })
  return ev
}

type CropVm = Record<string, unknown> & {
  $el: HTMLDivElement
  modelValue: { x: number; y: number; width: number; height: number }
}

function setupImageLayout(vm: CropVm, nw: number, nh: number) {
  /* Harness root + image are not RTL queries — layout is driven by composable state */
  /* oxlint-disable testing-library/no-node-access */
  const container = vm.$el
  const img = container.querySelector('img')
  /* oxlint-enable testing-library/no-node-access */
  mountContainerLayout(container, 400, 300)
  if (img) {
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: nw,
    })
    Object.defineProperty(img, 'naturalHeight', {
      configurable: true,
      value: nh,
    })
  }
  ;(vm.handleImageLoad as () => void)()
  flushResizeObservers()
}

const harnessCleanups: Array<() => void> = []

async function mountHarness(nodeId: NodeId = toNodeId(2), widgetId?: WidgetId) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const harness = createApp(
    imageCropHarness(
      widgetId ??
        registerTestWidget({
          name: 'crop_region',
          nodeId: CROP_NODE_ID,
          value: null,
        }),
    ),
    { nodeId: Number(nodeId) },
  )
  const vm = harness.mount(el) as unknown as CropVm
  await nextTick()
  await Promise.resolve()
  harnessCleanups.push(() => {
    harness.unmount()
    el.remove()
  })
  return vm
}

async function flushTicks() {
  await Promise.resolve()
  await nextTick()
}

describe('imageCropLoadingAfterUrlChange', () => {
  it('clears loading when url becomes null', () => {
    expect(imageCropLoadingAfterUrlChange(null, 'https://a/b.png')).toBe(false)
  })

  it('keeps loading off when url stays null', () => {
    expect(imageCropLoadingAfterUrlChange(null, null)).toBe(false)
  })

  it('starts loading when url changes to a new string', () => {
    expect(imageCropLoadingAfterUrlChange('https://b', 'https://a')).toBe(true)
  })

  it('starts loading when first url is set', () => {
    expect(imageCropLoadingAfterUrlChange('https://a', undefined)).toBe(true)
  })

  it('returns null when url is unchanged so caller can skip updating', () => {
    expect(imageCropLoadingAfterUrlChange('https://a', 'https://a')).toBe(null)
  })
})

describe('useImageCrop', () => {
  let sourceNode: LGraphNode
  let cropNode: LGraphNode
  let outputStore: ReturnType<typeof useNodeOutputStore>

  let graph: LGraph

  beforeEach(() => {
    resizeObserverCallbacks.length = 0
    outputStore = useNodeOutputStore()
    graph = createTestRootGraph()
    sourceNode = addImageSource(graph)
    cropNode = addCropNode(graph)
    sourceNode.connect(0, cropNode, 0)
    mockCanvasNode.mockReturnValue(cropNode)
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockImplementation((n) =>
      n === sourceNode ? ['https://example.com/a.png'] : undefined,
    )
  })

  const SOURCE_LOCATOR = createNodeLocatorId(null, 'source')

  /**
   * The real `getNodeImageUrls` reads the output store, so these stand-ins do
   * too: a preview only refreshes if the composable tracks the store entry it
   * was derived from.
   */
  function useSourcePreviews() {
    vi.mocked(outputStore.getNodeImageUrls).mockImplementation((n) =>
      n === sourceNode ? outputStore.nodePreviewImages[SOURCE_LOCATOR] : void 0,
    )
  }

  function setSourcePreview(url: string) {
    outputStore.setNodePreviewsByLocatorId(SOURCE_LOCATOR, [url])
  }

  function useSourceOutputs() {
    vi.mocked(outputStore.getNodeImageUrls).mockImplementation((n) =>
      n === sourceNode
        ? outputStore.nodeOutputs[SOURCE_LOCATOR]?.images?.flatMap((image) =>
            image.filename ? [image.filename] : [],
          )
        : undefined,
    )
  }

  function setSourceOutput(url: string) {
    outputStore.setOutputsByLocatorId(
      SOURCE_LOCATOR,
      fromPartial({
        images: [{ filename: url }],
      }),
    )
  }

  function useLinkedCropNode(inputs = [{ name: 'image', type: 'IMAGE' }]) {
    cropNode = addCropNode(graph, inputs)
    mockCanvasNode.mockReturnValue(cropNode)
  }

  function connectImageInput(targetSlot = 0) {
    sourceNode.connect(0, cropNode, targetSlot)
  }

  function disconnectImageInput() {
    cropNode.disconnectInput(0)
  }

  afterEach(() => {
    for (const c of harnessCleanups) {
      c()
    }
    harnessCleanups.length = 0
  })

  it('returns null image URL when the graph node cannot be resolved', async () => {
    mockCanvasNode.mockReturnValue(undefined)
    const vm = await mountHarness()
    expect(vm.imageUrl).toBeNull()
  })

  it('returns null image URL when there is no input node', async () => {
    useLinkedCropNode()
    const vm = await mountHarness()
    expect(vm.imageUrl).toBeNull()
  })

  function cropFedBySubgraph() {
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      outputs: [{ name: 'image', type: 'IMAGE' }],
    })
    const host = createTestSubgraphNode(subgraph)
    graph.add(host)
    useLinkedCropNode()
    host.connect(0, cropNode, 0)
    return subgraph
  }

  it('returns null when subgraph link is missing', async () => {
    cropFedBySubgraph()
    const vm = await mountHarness()
    expect(vm.imageUrl).toBeNull()
  })

  it('resolves image through a subgraph output to the node inside', async () => {
    const subgraph = cropFedBySubgraph()
    const innerSource = addImageSource(subgraph)
    subgraph.outputNode.slots[0].connect(innerSource.outputs[0], innerSource)
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockImplementation((n) =>
      n === innerSource ? ['https://subgraph.png'] : undefined,
    )

    const vm = await mountHarness()
    expect(vm.imageUrl).toBe('https://subgraph.png')
  })

  it('resolves the crop node and its image behind a widget promoted to a subgraph node', async () => {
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
    const crop = new LGraphNode('ImageCropV2')
    const imageInput = crop.addInput('image', 'IMAGE')
    const cropInput = crop.addInput('crop_region', 'BOUNDING_BOX')
    const cropWidget = crop.addWidget('text', 'crop_region', '', () => {})
    cropInput.widget = { name: cropWidget.name }
    subgraph.add(crop)
    expect(promoteValueWidgetViaSubgraphInput(host, crop, cropWidget).ok).toBe(
      true,
    )
    const promotedId = host.inputs.find(
      (input) => input.name === 'crop_region',
    )?.widgetId
    assert.exists(promotedId)
    subgraph.inputNode.slots[0].connect(imageInput, crop)
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockImplementation((n) =>
      n === source ? ['https://outer.png'] : undefined,
    )

    const vm = await mountHarness(host.id, promotedId)
    expect(vm.imageUrl).toBe('https://outer.png')
  })

  it('updates imageUrl when nodeOutputs change', async () => {
    useSourceOutputs()
    setSourceOutput('https://example.com/a.png')
    const vm = await mountHarness()
    expect(vm.imageUrl).toBe('https://example.com/a.png')

    setSourceOutput('https://example.com/b.png')

    await flushTicks()
    expect(vm.imageUrl).toBe('https://example.com/b.png')
  })

  it('updates imageUrl when nodePreviewImages change', async () => {
    useSourcePreviews()
    setSourcePreview('https://example.com/a.png')
    const vm = await mountHarness()
    expect(vm.imageUrl).toBe('https://example.com/a.png')

    setSourcePreview('https://example.com/preview.png')

    await flushTicks()
    expect(vm.imageUrl).toBe('https://example.com/preview.png')
  })

  it('shows the image upstream of the node a reloaded graph holds', async () => {
    const vm = await mountHarness()
    expect(vm.imageUrl).toBe('https://example.com/a.png')
    const reloaded = createTestRootGraph()
    const reloadedSource = addImageSource(reloaded)
    const reloadedCrop = addCropNode(reloaded)
    reloadedSource.connect(0, reloadedCrop, 0)
    mockCanvasNode.mockReturnValue(reloadedCrop)
    vi.mocked(outputStore.getNodeImageUrls).mockImplementation((n) =>
      n === reloadedSource ? ['https://example.com/b.png'] : undefined,
    )

    reloadGraph()
    await flushTicks()

    expect(vm.imageUrl).toBe('https://example.com/b.png')
  })

  it('shows the upstream image when the input is connected after mount', async () => {
    useLinkedCropNode()
    const vm = await mountHarness()
    expect(vm.imageUrl).toBeNull()

    connectImageInput()
    await flushTicks()

    expect(vm.imageUrl).toBe('https://example.com/a.png')
  })

  it('shows the image connected after mount to a first input not typed IMAGE', async () => {
    useLinkedCropNode([{ name: 'image', type: '*' }])
    const vm = await mountHarness()

    connectImageInput(0)
    await flushTicks()

    expect(vm.imageUrl).toBe('https://example.com/a.png')
  })

  it('shows the upstream image when the image input is not the first input, as after reopening a dynamic-input node', async () => {
    useLinkedCropNode([
      { name: 'model', type: 'COMFY_DYNAMICCOMBO_V3' },
      { name: 'model.images.image_1', type: 'IMAGE' },
      { name: 'model.images.image_2', type: 'IMAGE' },
      { name: 'model.region', type: 'BOUNDING_BOX' },
    ])
    connectImageInput(1)

    const vm = await mountHarness()

    expect(vm.imageUrl).toBe('https://example.com/a.png')
  })

  it('shows the image from a union input before a later IMAGE input', async () => {
    useLinkedCropNode([
      { name: 'image', type: 'IMAGE,MASK' },
      { name: 'reference', type: 'IMAGE' },
    ])
    connectImageInput(0)

    const vm = await mountHarness()

    expect(vm.imageUrl).toBe('https://example.com/a.png')
  })

  it('shows an empty preview on a subgraph host with a later image input', async () => {
    const subgraph = createTestSubgraph({
      inputs: [
        { name: 'prompt', type: 'STRING' },
        { name: 'image', type: 'IMAGE' },
      ],
      outputs: [{ name: 'out', type: 'IMAGE' }],
    })
    const host = createTestSubgraphNode(subgraph, { id: 2 })
    mockCanvasNode.mockReturnValue(host)

    const vm = await mountHarness()

    expect(vm.imageUrl).toBeNull()
  })

  it('shows the image connected to a custom input type through the slot-0 fallback', async () => {
    sourceNode = addImageSource(graph, 'CUSTOM_IMAGE')
    useLinkedCropNode([{ name: 'image', type: 'CUSTOM_IMAGE' }])
    connectImageInput(0)

    const vm = await mountHarness()

    expect(vm.imageUrl).toBe('https://example.com/a.png')
  })

  it.for([
    {
      name: 'the upstream preview over the saved input image',
      upstream: ['https://example.com/a.png'],
      expected: 'https://example.com/a.png',
    },
    {
      name: 'the saved input image when the upstream node has no preview',
      upstream: undefined,
      expected: '/api/view?filename=saved.png&type=temp',
    },
  ])('shows $name', async ({ upstream, expected }) => {
    vi.mocked(outputStore.getNodeImageUrls).mockReturnValue(upstream)
    outputStore.setOutputsByLocatorId(createNodeLocatorId(null, cropNode.id), {
      images: [{ filename: 'cropped.png', type: 'temp' }],
      input_images: [{ filename: 'saved.png', type: 'temp' }],
    })

    const vm = await mountHarness()

    expect(vm.imageUrl).toBe(expected)
  })

  describe('saved input image', () => {
    const CROPPED = [{ filename: 'cropped.png', type: 'temp' as const }]
    const savedUrl = expect.stringContaining('filename=saved.png')

    beforeEach(() => {
      vi.mocked(outputStore.getNodeImageUrls).mockReturnValue(undefined)
    })

    function runCrop() {
      outputStore.setOutputsByLocatorId(
        createNodeLocatorId(null, cropNode.id),
        {
          images: CROPPED,
          input_images: [{ filename: 'saved.png', type: 'temp' }],
        },
      )
    }

    function connectOtherSource() {
      addImageSource(graph).connect(0, cropNode, 0)
    }

    it.for([
      { name: 'another source is connected', change: connectOtherSource },
      { name: 'the input is disconnected', change: disconnectImageInput },
    ])(
      'drops only the saved input image from the outputs when $name',
      async ({ change }) => {
        const vm = await mountHarness()
        runCrop()
        await flushTicks()
        expect(vm.imageUrl).toEqual(savedUrl)

        change()
        await flushTicks()

        expect(vm.imageUrl).toBeNull()
        expect(outputStore.getNodeOutputs(cropNode)).toEqual({
          images: CROPPED,
        })
      },
    )

    it('shows the same saved file again once a run with the new source returns it', async () => {
      const vm = await mountHarness()
      runCrop()
      connectOtherSource()
      await flushTicks()
      expect(vm.imageUrl).toBeNull()

      runCrop()
      await flushTicks()

      expect(vm.imageUrl).toEqual(savedUrl)
    })

    it('hides the saved input image only while its source is muted', async () => {
      const vm = await mountHarness()
      runCrop()

      sourceNode.mode = LGraphEventMode.NEVER
      await flushTicks()
      expect(vm.imageUrl).toBeNull()

      sourceNode.mode = LGraphEventMode.ALWAYS
      await flushTicks()
      expect(vm.imageUrl).toEqual(savedUrl)
    })

    it('keeps the saved input image when a workflow switch shows a crop node with the same id', async () => {
      const vm = await mountHarness()
      const otherGraph = createTestRootGraph()
      addImageSource(otherGraph)
      const otherCrop = addCropNode(otherGraph)
      const otherSource = addImageSource(otherGraph)
      otherSource.connect(0, otherCrop, 0)
      expect(otherCrop.id).toBe(cropNode.id)
      expect(otherSource.id).not.toBe(sourceNode.id)

      mockCanvasNode.mockReturnValue(otherCrop)
      reloadGraph()
      runCrop()
      await flushTicks()

      expect(vm.imageUrl).toEqual(savedUrl)
    })

    it.for([
      {
        name: 'drops the saved input image an undo restores when the undo changes the source',
        change: connectOtherSource,
        expected: null,
      },
      {
        name: 'keeps the saved input image through an undo that leaves the source alone',
        change: () => {},
        expected: savedUrl,
      },
    ])('$name', async ({ change, expected }) => {
      const vm = await mountHarness()
      runCrop()
      const beforeUndo = outputStore.snapshotOutputs()

      beginGraphLoad(graph)
      change()
      await flushTicks()
      outputStore.restoreOutputs(beforeUndo)
      endGraphLoad(graph)
      emitGraphRestored(fromPartial({ graph }))
      await flushTicks()

      expect(vm.imageUrl).toEqual(expected)
    })
  })

  it('clears the preview when the image input is disconnected', async () => {
    useLinkedCropNode()
    connectImageInput()
    const vm = await mountHarness()
    expect(vm.imageUrl).toBe('https://example.com/a.png')

    disconnectImageInput()
    await flushTicks()

    expect(vm.imageUrl).toBeNull()
  })

  it('computes letterboxed display metrics for a wide image', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 800, 200)
    vm.modelValue = { x: 0, y: 0, width: 400, height: 200 }
    const style = vm.cropBoxStyle as Record<string, string>
    expect(parseFloat(style.top)).toBeGreaterThan(20)
    expect(parseFloat(style.left)).toBeLessThanOrEqual(2)
  })

  it('computes pillarboxed display metrics for a tall image', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 200, 800)
    vm.modelValue = { x: 0, y: 0, width: 100, height: 400 }
    const style = vm.cropBoxStyle as Record<string, string>
    expect(parseFloat(style.left)).toBeGreaterThan(20)
    expect(parseFloat(style.top)).toBeLessThanOrEqual(2)
  })

  it('uses scale factor 1 when natural dimensions are zero', async () => {
    const vm = await mountHarness()
    /* oxlint-disable testing-library/no-node-access */
    const container = vm.$el
    const img = container.querySelector('img')
    /* oxlint-enable testing-library/no-node-access */
    assert.exists(img, 'expected preview img')
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 0 })
    Object.defineProperty(img, 'naturalHeight', {
      configurable: true,
      value: 0,
    })
    ;(vm.handleImageLoad as () => void)()
    vm.modelValue = { x: 0, y: 0, width: 100, height: 80 }
    const style = vm.cropBoxStyle as Record<string, string>
    expect(parseFloat(style.width)).toBeCloseTo(100, 1)
    expect(parseFloat(style.height)).toBeCloseTo(80, 1)
  })

  it('exposes eight resize handles when unlocked and four when locked', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 400, 400)
    expect((vm.resizeHandles as { direction: string }[]).length).toBe(8)
    vm.isLockEnabled = true
    await nextTick()
    expect((vm.resizeHandles as unknown[]).length).toBe(4)
  })

  it('is loading the upstream image it mounts with until the image loads', async () => {
    const vm = await mountHarness()

    expect(vm.imageUrl).toBe('https://example.com/a.png')
    expect(vm.isLoading).toBe(true)
    ;(vm.handleImageLoad as () => void)()
    expect(vm.isLoading).toBe(false)
  })

  it('sets isLoading to true when imageUrl changes to a new URL, then clears on load', async () => {
    useSourcePreviews()
    setSourcePreview('https://example.com/a.png')
    const vm = await mountHarness()
    expect(vm.imageUrl).toBe('https://example.com/a.png')

    setSourcePreview('https://example.com/b.png')
    await flushTicks()

    expect(vm.imageUrl).toBe('https://example.com/b.png')
    expect(vm.isLoading).toBe(true)
    ;(vm.handleImageLoad as () => void)()
    expect(vm.isLoading).toBe(false)
  })

  it('clears imageUrl on image error', async () => {
    const vm = await mountHarness()
    expect(vm.imageUrl).toBeTruthy()
    ;(vm.handleImageError as () => void)()
    expect(vm.imageUrl).toBeNull()
    expect(vm.isLoading).toBe(false)
  })

  it('does not start dragging when there is no image', async () => {
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue(undefined)
    const vm = await mountHarness()
    expect(vm.imageUrl).toBeNull()
    const xBefore = vm.cropX as number
    const el = document.createElement('div')
    el.setPointerCapture = vi.fn()
    ;(vm.handleDragStart as (e: PointerEvent) => void)(
      makePointerEvent('pointerdown', el, 10, 10),
    )
    expect(vm.cropX as number).toBe(xBefore)
  })

  it('drags the crop box in image space and ends on pointerup', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 400, 300)
    mountContainerLayout(vm.$el, 400, 300)
    vm.modelValue = { x: 10, y: 10, width: 120, height: 90 }

    const captureEl = document.createElement('div')
    captureEl.setPointerCapture = vi.fn()
    captureEl.releasePointerCapture = vi.fn()

    const dragStart = vm.handleDragStart as (e: PointerEvent) => void
    const dragMove = vm.handleDragMove as (e: PointerEvent) => void
    const dragEnd = vm.handleDragEnd as (e: PointerEvent) => void

    const x0 = vm.cropX as number
    dragStart(makePointerEvent('pointerdown', captureEl, 200, 150))
    dragMove(makePointerEvent('pointermove', captureEl, 260, 180))
    dragEnd(makePointerEvent('pointerup', captureEl, 260, 180))
    expect(vm.cropX as number).toBeGreaterThan(x0)
    expect(vm.cropY as number).toBeGreaterThanOrEqual(0)
  })

  it.for([
    {
      gesture: 'a drag',
      start: 'handleDragStart',
      move: 'handleDragMove',
      end: 'handleDragEnd',
    },
    {
      gesture: 'a resize',
      start: 'handleResizeStart',
      move: 'handleResizeMove',
      end: 'handleResizeEnd',
    },
  ])(
    'reports the end of an edit once $gesture ends',
    async ({ start, move, end }) => {
      const vm = await mountHarness()
      setupImageLayout(vm, 400, 300)
      const captureEl = document.createElement('div')
      captureEl.setPointerCapture = vi.fn()
      captureEl.releasePointerCapture = vi.fn()
      const call = (name: string, e: PointerEvent) =>
        (vm[name] as (e: PointerEvent, dir: string) => void)(e, 'right')

      call(start, makePointerEvent('pointerdown', captureEl, 200, 150))
      call(move, makePointerEvent('pointermove', captureEl, 230, 160))
      expect(onEditEnd).not.toHaveBeenCalled()

      call(end, makePointerEvent('pointerup', captureEl, 230, 160))
      expect(onEditEnd).toHaveBeenCalledOnce()
    },
  )

  it.for([
    { ratio: '1:1', calls: 1 },
    { ratio: 'custom', calls: 0 },
  ])(
    'reports $calls edit(s) when choosing the $ratio ratio',
    async ({ ratio, calls }) => {
      const vm = await mountHarness()
      setupImageLayout(vm, 400, 400)

      vm.selectedRatio = ratio

      expect(onEditEnd).toHaveBeenCalledTimes(calls)
    },
  )

  it('resizes from the right edge without moving origin', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 500, 500)
    vm.modelValue = { x: 50, y: 50, width: 120, height: 100 }

    const captureEl = document.createElement('div')
    captureEl.setPointerCapture = vi.fn()
    captureEl.releasePointerCapture = vi.fn()

    const resizeStart = vm.handleResizeStart as (
      e: PointerEvent,
      dir: string,
    ) => void
    const resizeMove = vm.handleResizeMove as (e: PointerEvent) => void
    const resizeEnd = vm.handleResizeEnd as (e: PointerEvent) => void

    resizeStart(makePointerEvent('pointerdown', captureEl, 200, 120), 'right')
    resizeMove(makePointerEvent('pointermove', captureEl, 260, 120))
    resizeEnd(makePointerEvent('pointerup', captureEl, 260, 120))

    expect(vm.modelValue.width).toBeGreaterThan(120)
    expect(vm.modelValue.x).toBe(50)
  })

  it('resizes from the top edge, moving y and shrinking height', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 500, 500)
    vm.modelValue = { x: 50, y: 100, width: 120, height: 200 }

    const captureEl = document.createElement('div')
    captureEl.setPointerCapture = vi.fn()
    captureEl.releasePointerCapture = vi.fn()

    const resizeStart = vm.handleResizeStart as (
      e: PointerEvent,
      dir: string,
    ) => void
    const resizeMove = vm.handleResizeMove as (e: PointerEvent) => void
    const resizeEnd = vm.handleResizeEnd as (e: PointerEvent) => void

    resizeStart(makePointerEvent('pointerdown', captureEl, 100, 100), 'top')
    resizeMove(makePointerEvent('pointermove', captureEl, 100, 150))
    resizeEnd(makePointerEvent('pointerup', captureEl, 100, 150))

    expect(vm.modelValue.y).toBeGreaterThan(100)
    expect(vm.modelValue.height).toBeLessThan(200)
  })

  it('applies a preset aspect ratio and clamps height to the image', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 800, 500)
    vm.modelValue = { x: 0, y: 400, width: 200, height: 100 }
    vm.selectedRatio = '9:16'
    expect(vm.modelValue.height).toBeLessThanOrEqual(100)
    expect(vm.modelValue.y + vm.modelValue.height).toBeLessThanOrEqual(500)
  })

  it('selecting custom clears locked ratio', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 400, 400)
    vm.selectedRatio = '1:1'
    expect(vm.isLockEnabled).toBe(true)
    vm.selectedRatio = 'custom'
    expect(vm.isLockEnabled).toBe(false)
  })

  it('shows custom in the ratio label when lock does not match a preset', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 400, 400)
    vm.modelValue = { x: 0, y: 0, width: 300, height: 200 }
    vm.isLockEnabled = true
    await nextTick()
    expect(vm.selectedRatio).toBe('custom')
  })

  it('keeps aspect ratio when resizing a corner while locked', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 400, 400)
    vm.modelValue = { x: 40, y: 40, width: 120, height: 120 }
    vm.isLockEnabled = true
    const ratio = vm.modelValue.width / vm.modelValue.height

    const captureEl = document.createElement('div')
    captureEl.setPointerCapture = vi.fn()
    captureEl.releasePointerCapture = vi.fn()

    const resizeStart = vm.handleResizeStart as (
      e: PointerEvent,
      dir: string,
    ) => void
    const resizeMove = vm.handleResizeMove as (e: PointerEvent) => void
    const resizeEnd = vm.handleResizeEnd as (e: PointerEvent) => void

    resizeStart(makePointerEvent('pointerdown', captureEl, 300, 300), 'se')
    resizeMove(makePointerEvent('pointermove', captureEl, 360, 360))
    resizeEnd(makePointerEvent('pointerup', captureEl, 360, 360))

    const r = vm.modelValue.width / vm.modelValue.height
    expect(Math.abs(r - ratio)).toBeLessThan(0.05)
  })

  it('clamps constrained corner resize to the image bottom edge', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 400, 400)
    vm.modelValue = { x: 300, y: 300, width: 80, height: 80 }
    vm.isLockEnabled = true

    const captureEl = document.createElement('div')
    captureEl.setPointerCapture = vi.fn()
    captureEl.releasePointerCapture = vi.fn()

    const resizeStart = vm.handleResizeStart as (
      e: PointerEvent,
      dir: string,
    ) => void
    const resizeMove = vm.handleResizeMove as (e: PointerEvent) => void
    const resizeEnd = vm.handleResizeEnd as (e: PointerEvent) => void

    resizeStart(makePointerEvent('pointerdown', captureEl, 200, 200), 'se')
    resizeMove(makePointerEvent('pointermove', captureEl, 600, 600))
    resizeEnd(makePointerEvent('pointerup', captureEl, 600, 600))

    expect(vm.modelValue.y + vm.modelValue.height).toBeLessThanOrEqual(400)
  })

  it('ends resize and clears direction on pointerup', async () => {
    const vm = await mountHarness()
    setupImageLayout(vm, 400, 400)
    const captureEl = document.createElement('div')
    captureEl.setPointerCapture = vi.fn()
    captureEl.releasePointerCapture = vi.fn()

    const resizeStart = vm.handleResizeStart as (
      e: PointerEvent,
      dir: string,
    ) => void
    const resizeMove = vm.handleResizeMove as (e: PointerEvent) => void
    const resizeEnd = vm.handleResizeEnd as (e: PointerEvent) => void
    const h0 = vm.cropHeight as number
    resizeStart(makePointerEvent('pointerdown', captureEl, 10, 10), 'bottom')
    resizeMove(makePointerEvent('pointermove', captureEl, 10, 80))
    resizeEnd(makePointerEvent('pointerup', captureEl, 10, 80))
    expect(vm.cropHeight as number).toBeGreaterThan(h0)
  })
})

describe('WidgetImageCrop', () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        imageCrop: {
          loading: 'Loading...',
          noInputImage: 'No input image connected',
          runToSeeInputImage: 'Run the workflow to see the input image',
          cropPreviewAlt: 'Crop preview',
          ratio: 'Ratio',
          lockRatio: 'Lock aspect ratio',
          unlockRatio: 'Unlock aspect ratio',
          custom: 'Custom',
        },
        widgetHistory: { undo: 'Undo', redo: 'Redo' },
      },
    },
  })

  let cropNode: LGraphNode

  beforeEach(() => {
    resizeObserverCallbacks.length = 0
    const graph = createTestRootGraph()
    const source = addImageSource(graph)
    cropNode = addCropNode(graph)
    source.connect(0, cropNode, 0)
    mockCanvasNode.mockReturnValue(cropNode)
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockImplementation((n) =>
      n === source ? ['https://example.com/a.png'] : undefined,
    )
  })

  it.for([
    {
      name: 'no input image is connected',
      arrange: (crop: LGraphNode) => crop.disconnectInput(0),
      message: 'No input image connected',
    },
    {
      name: 'to run the workflow while the connected input has no image',
      arrange: () => {},
      message: 'Run the workflow to see the input image',
    },
  ])('tells the user $name', async ({ arrange, message }) => {
    arrange(cropNode)
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue(undefined)
    const widgetId = registerTestWidget({
      name: 'crop_region',
      type: 'imagecrop',
      value: { x: 0, y: 0, width: 100, height: 100 },
    })
    const attach = document.createElement('div')
    document.body.appendChild(attach)
    const { unmount } = render(WidgetImageCrop, {
      container: attach,
      props: {
        widgetId,
        nodeId: toNodeId(2),
        modelValue: { x: 0, y: 0, width: 100, height: 100 },
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetBoundingBox: {
            name: 'WidgetBoundingBox',
            template: '<div data-testid="bbox-stub" />',
          },
        },
      },
    })
    await flushTicks()
    expect(screen.getByText(message)).toBeTruthy()
    unmount()
    attach.remove()
  })

  it('shows crop overlay after the preview image loads', async () => {
    const widgetId = registerTestWidget({
      name: 'crop_region',
      type: 'imagecrop',
      value: { x: 0, y: 0, width: 100, height: 100 },
    })
    const attach = document.createElement('div')
    attach.style.width = '420px'
    attach.style.height = '320px'
    document.body.appendChild(attach)
    const { unmount } = render(WidgetImageCrop, {
      container: attach,
      props: {
        widgetId,
        nodeId: toNodeId(2),
        modelValue: { x: 0, y: 0, width: 200, height: 200 },
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetBoundingBox: {
            name: 'WidgetBoundingBox',
            template: '<div data-testid="bbox-stub" />',
          },
        },
      },
    })
    await flushTicks()
    const img = screen.getByAltText('Crop preview')
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 400,
    })
    Object.defineProperty(img, 'naturalHeight', {
      configurable: true,
      value: 400,
    })
    img.dispatchEvent(new Event('load'))
    await flushTicks()
    expect(screen.getByTestId('crop-overlay')).toBeTruthy()
    unmount()
    attach.remove()
  })

  it('toggles aspect ratio lock from the toolbar button', async () => {
    const user = userEvent.setup()
    const widgetId = registerTestWidget({
      name: 'crop_region',
      type: 'imagecrop',
      value: { x: 0, y: 0, width: 100, height: 100 },
    })
    const attach = document.createElement('div')
    attach.style.width = '420px'
    attach.style.height = '320px'
    document.body.appendChild(attach)
    const { unmount } = render(WidgetImageCrop, {
      container: attach,
      props: {
        widgetId,
        nodeId: toNodeId(2),
        modelValue: { x: 0, y: 0, width: 200, height: 200 },
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetBoundingBox: {
            name: 'WidgetBoundingBox',
            template: '<div data-testid="bbox-stub" />',
          },
        },
      },
    })
    await flushTicks()
    const img = screen.getByAltText('Crop preview')
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 400,
    })
    Object.defineProperty(img, 'naturalHeight', {
      configurable: true,
      value: 400,
    })
    img.dispatchEvent(new Event('load'))
    await flushTicks()

    await user.click(screen.getByRole('button', { name: 'Lock aspect ratio' }))
    await flushTicks()
    expect(
      screen.getByRole('button', { name: 'Unlock aspect ratio' }),
    ).toBeTruthy()
    unmount()
    attach.remove()
  })

  it('renders ratio controls when the widget is enabled', async () => {
    const widgetId = registerTestWidget({
      name: 'crop_region',
      type: 'imagecrop',
      value: { x: 0, y: 0, width: 100, height: 100 },
    })
    const attach = document.createElement('div')
    document.body.appendChild(attach)
    const { unmount } = render(WidgetImageCrop, {
      container: attach,
      props: {
        widgetId,
        nodeId: toNodeId(2),
        modelValue: { x: 0, y: 0, width: 100, height: 100 },
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetBoundingBox: {
            name: 'WidgetBoundingBox',
            template: '<div data-testid="bbox-stub" />',
          },
        },
      },
    })
    await flushTicks()
    expect(screen.getByText('Ratio')).toBeTruthy()
    unmount()
    attach.remove()
  })
})
