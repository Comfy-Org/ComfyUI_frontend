import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useGLSLPreview } from '@/renderer/glsl/useGLSLPreview'
import type { GLSLRendererConfig } from '@/renderer/glsl/useGLSLRenderer'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { stubCanvasGetContext } from '@/utils/__tests__/canvasTestUtils'
import type { UUID } from '@/utils/uuid'

const mockRendererFactory = vi.hoisted(() => {
  const init = vi.fn(() => true)
  const compileFragment = vi.fn(() => ({ success: true, log: '' }))
  const setResolution = vi.fn()
  const setFloatUniform = vi.fn()
  const setIntUniform = vi.fn()
  const setBoolUniform = vi.fn()
  const bindCurveTexture = vi.fn()
  const bindInputImage = vi.fn()
  const clearInputImage = vi.fn()
  const isContextLost = vi.fn(() => false)
  const render = vi.fn()
  const toBlob = vi.fn(() => Promise.resolve(new Blob(['test'])))
  const dispose = vi.fn()
  const lastConfig = { value: undefined as GLSLRendererConfig | undefined }

  return {
    create: (config?: GLSLRendererConfig) => {
      lastConfig.value = config
      return {
        init,
        compileFragment,
        setResolution,
        setFloatUniform,
        setIntUniform,
        setBoolUniform,
        bindCurveTexture,
        bindInputImage,
        clearInputImage,
        isContextLost,
        render,
        toBlob,
        dispose,
      }
    },
    lastConfig,
    init,
    compileFragment,
    setResolution,
    setFloatUniform,
    setIntUniform,
    setBoolUniform,
    bindCurveTexture,
    bindInputImage,
    clearInputImage,
    isContextLost,
    render,
    toBlob,
    dispose,
  }
})

vi.mock<unknown>(import('@/renderer/glsl/useGLSLRenderer'), () => ({
  useGLSLRenderer: (config?: GLSLRendererConfig) =>
    mockRendererFactory.create(config),
}))

vi.mock(import('@/scripts/app'))

vi.mock(import('@/utils/objectUrlUtil'), () => ({
  createSharedObjectUrl: () => 'blob:test',
  releaseSharedObjectUrl: vi.fn(),
}))

const GRAPH_ID: UUID = '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f'

function createMockNode({
  type = 'GLSLShader',
  comfyDynamic,
}: { type?: string; comfyDynamic?: unknown } = {}): LGraphNode {
  const graph = createTestRootGraph(GRAPH_ID)
  const node = new LGraphNode(type)
  node.type = type
  if (comfyDynamic) Object.assign(node, { comfyDynamic })
  graph.add(node)
  app.canvas.graph = graph
  return node
}

type ExecutedImages = Map<LGraphNode, string[]>

function executedImages(): ExecutedImages {
  const urls = reactive(new Map<LGraphNode, string[]>())
  vi.mocked(useNodeOutputStore().getNodeImageUrls).mockImplementation((node) =>
    urls.get(node),
  )
  return urls
}

function linkImage(
  executed: ExecutedImages,
  shader: LGraphNode,
  inputName: string,
  urls: string[] = [],
) {
  const graph = shader.graph
  if (!graph) throw new Error('shader is not in a graph')
  const source = new LGraphNode('LoadImage')
  source.addOutput('IMAGE', 'IMAGE')
  graph.add(source)
  if (shader.findInputSlot(inputName) < 0) shader.addInput(inputName, 'IMAGE')
  source.connect(0, shader, shader.findInputSlot(inputName))
  if (urls.length) executed.set(source, urls)
  return source
}

class LoadedImage {
  onload: (() => void) | null = null
  crossOrigin = ''
  naturalWidth = 64
  naturalHeight = 48
  set src(url: string) {
    this.naturalWidth = Number(
      new URL(url, 'http://test').searchParams.get('w') ?? 64,
    )
    queueMicrotask(() => this.onload?.())
  }
}

function boundSlots() {
  return mockRendererFactory.bindInputImage.mock.calls.map(([slot, image]) => [
    slot,
    image instanceof HTMLCanvasElement ? image.width : image,
  ])
}

function wrapNode(
  node: LGraphNode | null,
): MaybeRefOrGetter<LGraphNode | null> {
  return ref(node) as MaybeRefOrGetter<LGraphNode | null>
}

function mountPreview(node: MaybeRefOrGetter<LGraphNode | null>) {
  const scope = effectScope()
  const preview = scope.run(() => useGLSLPreview(node))!
  onTestFinished(() => scope.stop())
  return preview
}

beforeEach(() => {
  vi.mocked(useWorkflowStore().nodeIdToNodeLocatorId).mockImplementation((id) =>
    createNodeLocatorId(null, id),
  )
  vi.mocked(useWorkflowStore().nodeToNodeLocatorId).mockImplementation((node) =>
    createNodeLocatorId(null, node.id),
  )
  vi.mocked(useNodeOutputStore().setNodePreviewsByNodeId).mockImplementation(
    () => undefined,
  )
  vi.mocked(useNodeOutputStore().setNodePreviewsByLocatorId).mockImplementation(
    () => undefined,
  )
  vi.mocked(useNodeOutputStore().revokePreviewsByLocatorId).mockImplementation(
    () => undefined,
  )
  vi.stubGlobal('Image', LoadedImage)
  stubCanvasGetContext()
})

describe('useGLSLPreview', () => {
  beforeEach(() => {
    mockRendererFactory.lastConfig.value = undefined
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:test')
    globalThis.URL.revokeObjectURL = vi.fn()
  })

  it('does not activate for non-GLSLShader nodes', () => {
    const node = createMockNode({ type: 'KSampler' })
    const { isActive } = mountPreview(wrapNode(node))
    expect(isActive.value).toBe(false)
  })

  it('does not activate before first execution', () => {
    const node = createMockNode()
    Object.keys(useNodeOutputStore().nodeOutputs).forEach(
      (k) => delete useNodeOutputStore().nodeOutputs[k],
    )
    const { isActive } = mountPreview(wrapNode(node))
    expect(isActive.value).toBe(false)
  })

  it('activates for GLSLShader nodes with execution output', () => {
    const node = createMockNode()
    useNodeOutputStore().nodeOutputs['1'] = {
      images: [{ filename: 'test.png', subfolder: '', type: 'temp' }],
    }
    const { isActive } = mountPreview(wrapNode(node))
    expect(isActive.value).toBe(true)
  })

  it('exposes lastError as null initially', () => {
    const node = createMockNode()
    const { lastError } = mountPreview(wrapNode(node))
    expect(lastError.value).toBe(null)
  })

  it('does not activate for null node', () => {
    const { isActive } = mountPreview(wrapNode(null))
    expect(isActive.value).toBe(false)
  })

  it('cleans up on dispose', () => {
    const node = createMockNode()
    const { dispose } = mountPreview(wrapNode(node))
    expect(() => dispose()).not.toThrow()
  })

  describe('autogrow config extraction', () => {
    async function triggerRender(node: LGraphNode) {
      useNodeOutputStore().nodeOutputs[String(node.id)] = {
        images: [{ filename: 'test.png', subfolder: '', type: 'temp' }],
      }
      const store = useWidgetValueStore()
      store.registerWidget(widgetId(GRAPH_ID, node.id, 'fragment_shader'), {
        type: 'customtext',
        options: {},
        value: 'void main() {}',
      })

      const nodeRef = shallowRef<LGraphNode | null>(null)
      mountPreview(nodeRef)

      nodeRef.value = node
      await nextTick()
      vi.advanceTimersByTime(100)
      await nextTick()
    }

    it('passes default config when node has no comfyDynamic', async () => {
      const node = createMockNode()
      await triggerRender(node)

      expect(mockRendererFactory.lastConfig.value).toEqual({
        maxInputs: 5,
        maxFloatUniforms: 20,
        maxIntUniforms: 20,
        maxBoolUniforms: 10,
        maxCurves: 4,
      })
    })

    it('extracts autogrow limits from node comfyDynamic', async () => {
      const node = createMockNode({
        comfyDynamic: {
          autogrow: {
            images: { min: 1, max: 3 },
            floats: { min: 0, max: 8 },
            ints: { min: 0, max: 4 },
          },
        },
      })
      await triggerRender(node)

      expect(mockRendererFactory.lastConfig.value).toEqual({
        maxInputs: 3,
        maxFloatUniforms: 8,
        maxIntUniforms: 4,
        maxBoolUniforms: 10,
        maxCurves: 4,
      })
    })
  })

  describe('render pipeline', () => {
    async function setupAndRender(node: LGraphNode) {
      useNodeOutputStore().nodeOutputs[String(node.id)] = {
        images: [{ filename: 'test.png', subfolder: '', type: 'temp' }],
      }
      const store = useWidgetValueStore()
      store.registerWidget(widgetId(GRAPH_ID, node.id, 'fragment_shader'), {
        type: 'customtext',
        options: {},
        value: 'void main() {}',
      })

      const nodeRef = shallowRef<LGraphNode | null>(null)
      const result = mountPreview(nodeRef)

      nodeRef.value = node
      await nextTick()
      vi.advanceTimersByTime(100)
      await nextTick()
      // Allow async renderPreview to complete
      await nextTick()

      return result
    }

    it('calls compileFragment, render, and toBlob in sequence', async () => {
      const node = createMockNode()
      await setupAndRender(node)

      expect(mockRendererFactory.compileFragment).toHaveBeenCalledWith(
        'void main() {}',
      )
      expect(mockRendererFactory.render).toHaveBeenCalled()
      expect(mockRendererFactory.toBlob).toHaveBeenCalled()

      const compileOrder =
        mockRendererFactory.compileFragment.mock.invocationCallOrder[0]
      const renderOrder = mockRendererFactory.render.mock.invocationCallOrder[0]
      const toBlobOrder = mockRendererFactory.toBlob.mock.invocationCallOrder[0]
      expect(compileOrder).toBeLessThan(renderOrder)
      expect(renderOrder).toBeLessThan(toBlobOrder)
    })

    it('recreates the renderer when its context was lost', async () => {
      const node = createMockNode()
      await setupAndRender(node)
      expect(mockRendererFactory.init).toHaveBeenCalledTimes(1)

      mockRendererFactory.isContextLost.mockReturnValueOnce(true)
      delete useNodeOutputStore().nodeOutputs['1']
      await nextTick()
      useNodeOutputStore().nodeOutputs['1'] = {
        images: [{ filename: 'test.png', subfolder: '', type: 'temp' }],
      }
      await nextTick()
      vi.advanceTimersByTime(100)
      for (let i = 0; i < 5; i++) await nextTick()

      expect(mockRendererFactory.dispose).toHaveBeenCalledTimes(1)
      expect(mockRendererFactory.init).toHaveBeenCalledTimes(2)
    })

    it('binds a resolved image to its original slot when an earlier slot is unused', async () => {
      const node = createMockNode()
      const executed = executedImages()
      node.addInput('images.image0', 'IMAGE')
      linkImage(executed, node, 'images.image1', ['/view?filename=cat.png'])
      await setupAndRender(node)
      await vi.advanceTimersByTimeAsync(0)

      expect(boundSlots()).toEqual([[1, 64]])
    })

    it('shows the executed output when a connected image becomes unavailable while another still resolves', async () => {
      const node = createMockNode()
      const executed = executedImages()
      const first = linkImage(executed, node, 'images.image0', [
        '/view?filename=a.png',
      ])
      linkImage(executed, node, 'images.image1', ['/view?filename=b.png'])
      const { hideExecutedOutput } = await setupAndRender(node)
      await vi.advanceTimersByTimeAsync(0)
      expect(boundSlots()).toEqual([
        [0, 64],
        [1, 64],
      ])

      vi.clearAllMocks()
      executed.delete(first)
      await vi.advanceTimersByTimeAsync(100)

      expect(hideExecutedOutput.value).toBe(false)
      expect(boundSlots()).toEqual([])
    })

    it('hides the executed output after publishing a live preview', async () => {
      const node = createMockNode()
      const { hideExecutedOutput } = await setupAndRender(node)
      for (let i = 0; i < 5; i++) await nextTick()

      expect(hideExecutedOutput.value).toBe(true)
    })

    it('renders the shader inside a subgraph from the image linked into the host it is shown on', async () => {
      const subgraph = createTestSubgraph({
        rootGraph: createTestRootGraph(GRAPH_ID),
        inputs: [{ name: 'image', type: 'IMAGE' }],
      })
      const graph = subgraph.rootGraph
      const executed = executedImages()
      const [, owner] = [32, 96].map((width) => {
        const host = createTestSubgraphNode(subgraph)
        graph.add(host)
        const upstream = new LGraphNode('LoadImage')
        upstream.addOutput('IMAGE', 'IMAGE')
        graph.add(upstream)
        upstream.connect(0, host, 0)
        executed.set(upstream, [`/api/view?filename=input.png&w=${width}`])
        return host
      })
      app.canvas.graph = graph

      const shader = new LGraphNode('GLSLShader')
      shader.type = 'GLSLShader'
      const input = shader.addInput('images.image0', 'IMAGE')
      subgraph.add(shader)
      subgraph.inputNode.slots[0].connect(input, shader)
      useWidgetValueStore().registerWidget(
        widgetId(graph.id, shader.id, 'fragment_shader'),
        { type: 'customtext', options: {}, value: 'void main() {}' },
      )
      useNodeOutputStore().nodeOutputs[String(owner.id)] = {
        images: [{ filename: 'shader.png', subfolder: '', type: 'temp' }],
      }
      const preview = mountPreview(shallowRef(owner))
      onTestFinished(preview.dispose)

      await vi.advanceTimersByTimeAsync(100)

      expect(boundSlots()).toEqual([[0, 96]])
      expect(useNodeOutputStore().setInstanceLivePreview).toHaveBeenCalledWith(
        createNodeExecutionId([owner.id, shader.id]),
        'blob:test',
      )
    })

    it('does not read links from a shader node removed from the subgraph', async () => {
      const subgraph = createTestSubgraph()
      const graph = subgraph.rootGraph
      const owner = createTestSubgraphNode(subgraph)
      graph.add(owner)

      const source = new LGraphNode('PrimitiveFloat', 'PrimitiveFloat')
      source.addWidget('number', 'value', 0.5, () => {})
      source.addOutput('FLOAT', 'FLOAT')
      subgraph.add(source)

      const shader = new LGraphNode('GLSLShader', 'GLSLShader')
      shader.addInput('floats.u_float0', 'FLOAT')
      subgraph.add(shader)
      source.connect(0, shader, 0)

      useWidgetValueStore().registerWidget(
        widgetId(graph.id, shader.id, 'fragment_shader'),
        { type: 'customtext', options: {}, value: 'void main() {}' },
      )
      useNodeOutputStore().nodeOutputs[String(owner.id)] = {
        images: [{ filename: 'shader.png', subfolder: '', type: 'temp' }],
      }

      const preview = mountPreview(shallowRef(owner))
      onTestFinished(preview.dispose)
      await vi.advanceTimersByTimeAsync(100)
      expect(mockRendererFactory.setFloatUniform).toHaveBeenCalledWith(0, 0.5)

      mockRendererFactory.setFloatUniform.mockClear()
      subgraph.remove(shader)
      expect(shader.graph).toBeNull()

      await nextTick()
      await vi.advanceTimersByTimeAsync(100)
      expect(mockRendererFactory.setFloatUniform).not.toHaveBeenCalled()
    })

    it('revokes the live preview and reveals the executed output when the input is unavailable', async () => {
      const node = createMockNode()
      linkImage(executedImages(), node, 'images.image0')
      const { hideExecutedOutput } = await setupAndRender(node)
      for (let i = 0; i < 5; i++) await nextTick()

      expect(hideExecutedOutput.value).toBe(false)
      expect(
        useNodeOutputStore().revokePreviewsByLocatorId,
      ).toHaveBeenCalledWith('1')
      expect(mockRendererFactory.compileFragment).not.toHaveBeenCalled()
    })

    it('sets lastError on compilation failure', async () => {
      mockRendererFactory.compileFragment.mockReturnValueOnce({
        success: false,
        log: 'syntax error at line 5',
      })

      const node = createMockNode()
      const { lastError } = await setupAndRender(node)

      expect(lastError.value).toBe('syntax error at line 5')
    })

    it('clears lastError on successful compilation', async () => {
      const node = createMockNode()
      const { lastError } = await setupAndRender(node)

      expect(lastError.value).toBe(null)
    })

    it('skips render when shader source is unavailable', async () => {
      const node = createMockNode()
      const store = useWidgetValueStore()
      store.deleteWidget(widgetId(GRAPH_ID, node.id, 'fragment_shader'))
      useNodeOutputStore().nodeOutputs[String(node.id)] = {
        images: [{ filename: 'test.png', subfolder: '', type: 'temp' }],
      }

      const nodeRef = shallowRef<LGraphNode | null>(null)
      mountPreview(nodeRef)
      nodeRef.value = node
      await nextTick()
      vi.advanceTimersByTime(100)
      await nextTick()

      expect(mockRendererFactory.compileFragment).not.toHaveBeenCalled()
    })

    it('uses custom resolution when size_mode is custom', async () => {
      const store = useWidgetValueStore()

      const node = createMockNode()
      store.registerWidget(widgetId(GRAPH_ID, node.id, 'size_mode'), {
        type: 'customtext',
        options: {},
        value: 'custom',
      })
      store.registerWidget(widgetId(GRAPH_ID, node.id, 'size_mode.width'), {
        type: 'customtext',
        options: {},
        value: 800,
      })
      store.registerWidget(widgetId(GRAPH_ID, node.id, 'size_mode.height'), {
        type: 'customtext',
        options: {},
        value: 600,
      })
      await setupAndRender(node)

      expect(mockRendererFactory.setResolution).toHaveBeenCalledWith(800, 600)

      store.deleteWidget(widgetId(GRAPH_ID, node.id, 'size_mode'))
      store.deleteWidget(widgetId(GRAPH_ID, node.id, 'size_mode.width'))
      store.deleteWidget(widgetId(GRAPH_ID, node.id, 'size_mode.height'))
    })

    it('uses default resolution when size_mode is not custom', async () => {
      const store = useWidgetValueStore()

      const node = createMockNode()
      store.registerWidget(widgetId(GRAPH_ID, node.id, 'size_mode'), {
        type: 'customtext',
        options: {},
        value: 'from_input',
      })
      await setupAndRender(node)

      expect(mockRendererFactory.setResolution).toHaveBeenCalledWith(512, 512)

      store.deleteWidget(widgetId(GRAPH_ID, node.id, 'size_mode'))
    })

    it('disposes renderer and cancels debounce on cleanup', async () => {
      const node = createMockNode()
      const { dispose } = await setupAndRender(node)

      dispose()

      expect(mockRendererFactory.dispose).toHaveBeenCalled()
    })
  })
})
