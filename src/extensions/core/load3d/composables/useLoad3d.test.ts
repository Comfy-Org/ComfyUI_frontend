import type { IBaseWidget, IWidget } from '@comfyorg/graph-model/widgets'
import type { SizeTuple as Size } from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { createLoad3d } from '@comfyorg/viewport3d/load3d/createLoad3d'
import Load3d from '@comfyorg/viewport3d/load3d/Load3d'
import type { ModelStats } from '@comfyorg/viewport3d/load3d/modelStats'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef, effectScope } from 'vue'
import type { EffectScope, ShallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  getLoad3dOutputCache,
  getLoad3dSceneRevision,
  isLoad3dSceneDirty,
  markLoad3dSceneDirty,
  nodeToLoad3dMap,
  onLoad3dReady,
  setLoad3dOutputCache,
  useLoad3d as useLoad3dImpl,
  waitForLoad3d,
} from '@/extensions/core/load3d/composables/useLoad3d'
import { load3dHost } from '@/extensions/core/load3d/load3dHost'
import { isKeepingLoadedModel } from '@/extensions/core/load3d/load3dInstances'
import Load3dUtils from '@/extensions/core/load3d/Load3dUtils'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { createMockCanvasPointerEvent } from '@/utils/__tests__/canvasTestUtils'
import { createMockLGraphNode } from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@comfyorg/viewport3d/load3d/Load3d'), () => ({
  default: vi.fn(),
}))

vi.mock(import('@comfyorg/viewport3d/load3d/createLoad3d'), () => ({
  createLoad3d: vi.fn(),
}))

vi.mock<unknown>(import('@/extensions/core/load3d/Load3dUtils'), () => ({
  default: {
    isSameResourceURL: vi.fn((a: string | null, b: string) => a === b),
    splitFilePath: vi.fn(),
    getResourceURL: vi.fn(),
    uploadFile: vi.fn(),
    mapSceneLightIntensityToHdri: vi.fn(
      (scene: number, min: number, max: number) => {
        const span = max - min
        const t = span > 0 ? (scene - min) / span : 0
        const clampedT = Math.min(1, Math.max(0, t))
        const mapped = clampedT * 5
        const minHdri = 0.25
        return Math.min(5, Math.max(minHdri, mapped))
      },
    ),
  },
}))

vi.mock(import('@/scripts/api'))

vi.mock(import('@/i18n'))

vi.mock(import('@/platform/assets/utils/assetPreviewUtil'), () => ({
  isAssetPreviewSupported: vi.fn(() => false),
  persistThumbnail: vi.fn().mockResolvedValue(undefined),
}))

const identityTransform = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
}

function gizmoManagerWithBase(base: typeof identityTransform) {
  return fromPartial<ReturnType<Load3d['getGizmoManager']>>({
    getInitialTransform: () => base,
  })
}

describe('useLoad3d', () => {
  let scope: EffectScope
  function useLoad3d(...args: Parameters<typeof useLoad3dImpl>) {
    return scope.run(() => useLoad3dImpl(...args))!
  }
  afterEach(() => scope.stop())
  let mockLoad3d: Partial<Load3d>
  let mockNode: LGraphNode

  beforeEach(() => {
    vi.mocked(api.getServerFeature).mockReturnValue(false)
    scope = effectScope()
    nodeToLoad3dMap.clear()
    useSettingStore().settingValues['Comfy.Load3D.BackgroundColor'] = '282828'

    mockNode = createMockLGraphNode({
      properties: {
        'Scene Config': {
          showGrid: true,
          backgroundColor: '#000000',
          backgroundImage: '',
          backgroundRenderMode: 'tiled',
        },
        'Model Config': {
          upDirection: 'original',
          materialMode: 'original',
          showSkeleton: false,
        },
        'Camera Config': {
          cameraType: 'perspective',
          fov: 75,
          state: null,
        },
        'Light Config': {
          intensity: 5,
          hdri: {
            enabled: false,
            hdriPath: '',
            showAsBackground: false,
            intensity: 1,
          },
        },
        'Resource Folder': '',
      },
      widgets: [
        { name: 'width', value: 512, type: 'number' } as IWidget,
        { name: 'height', value: 512, type: 'number' } as IWidget,
      ],
      graph: fromPartial<LGraph>({
        setDirtyCanvas: vi.fn(),
        rootGraph: fromPartial<LGraph>({ id: 'root-graph' }),
      }),
      isSubgraphNode: () => false,
      flags: {},
      onMouseEnter: undefined,
      onMouseLeave: undefined,
      onResize: undefined,
      onDrawBackground: undefined,
    })

    const mockCanvas = document.createElement('canvas')
    mockCanvas.hidden = false

    mockLoad3d = {
      toggleGrid: vi.fn(),
      setBackgroundColor: vi.fn(),
      setBackgroundImage: vi.fn().mockResolvedValue(undefined),
      setBackgroundRenderMode: vi.fn(),
      setUpDirection: vi.fn(),
      setMaterialMode: vi.fn(),
      toggleCamera: vi.fn(),
      setFOV: vi.fn(),
      setLightIntensity: vi.fn(),
      setCameraState: vi.fn(),
      loadModel: vi.fn<Load3d['loadModel']>().mockResolvedValue('loaded'),
      refreshViewport: vi.fn(),
      updateStatusMouseOnNode: vi.fn(),
      updateStatusMouseOnScene: vi.fn(),
      handleResize: vi.fn(),
      toggleAnimation: vi.fn(),
      setAnimationSpeed: vi.fn(),
      updateSelectedAnimation: vi.fn(),
      animationManager: fromPartial({ selectedAnimationIndex: 0 }),
      startRecording: vi.fn().mockResolvedValue(undefined),
      stopRecording: vi.fn(),
      getRecordingDuration: vi.fn().mockReturnValue(10),
      exportRecording: vi.fn(),
      clearRecording: vi.fn(),
      exportModel: vi.fn().mockResolvedValue(undefined),
      isSplatModel: vi.fn().mockReturnValue(false),
      isPlyModel: vi.fn().mockReturnValue(false),
      getSourceFormat: vi.fn().mockReturnValue(null),
      getCurrentModelCapabilities: vi.fn().mockReturnValue({
        fitToViewer: true,
        requiresMaterialRebuild: false,
        gizmoTransform: true,
        lighting: true,
        exportable: true,
        materialModes: ['original', 'normal', 'wireframe'],
        fitTargetSize: 5,
      }),
      hasSkeleton: vi.fn().mockReturnValue(false),
      getModelStats: vi.fn().mockResolvedValue(null),
      setShowSkeleton: vi.fn(),
      loadHDRI: vi.fn().mockResolvedValue(undefined),
      setHDRIEnabled: vi.fn(),
      setHDRIAsBackground: vi.fn(),
      setHDRIIntensity: vi.fn(),
      clearHDRI: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      remove: vi.fn(),
      setGizmoEnabled: vi.fn(),
      setGizmoMode: vi.fn(),
      resetGizmoTransform: vi.fn(),
      applyGizmoTransform: vi.fn(),
      fitToViewer: vi.fn(),
      centerCameraOnModel: vi.fn(),
      getGizmoTransform: vi.fn().mockReturnValue({
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      }),
      getGizmoManager: vi.fn(() => gizmoManagerWithBase(identityTransform)),
      getModelInfo: vi.fn().mockReturnValue(null),
      captureThumbnail: vi.fn().mockResolvedValue('data:image/png;base64,test'),
      setAnimationTime: vi.fn(),
      setConfigurationCleanup: vi.fn(),
      hdriManager: fromPartial<Load3d['hdriManager']>({ loadedUrl: null }),
      modelManager: fromPartial<Load3d['modelManager']>({ originalURL: null }),
      domElement: mockCanvas,
    }

    vi.mocked(Load3d).mockImplementation(function (this: Load3d) {
      Object.assign(this, mockLoad3d)
      return this
    })
    vi.mocked(createLoad3d).mockImplementation(() => mockLoad3d as Load3d)
  })

  describe('initialization', () => {
    it('should initialize Load3d with container and node', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(createLoad3d).toHaveBeenCalledWith(
        containerRef,
        load3dHost,
        expect.objectContaining({
          width: 512,
          height: 512,
          getDimensions: expect.any(Function),
          onContextMenu: expect.any(Function),
        }),
      )
      expect(nodeToLoad3dMap.has(mockNode)).toBe(true)
    })

    it('should restore configurations from node', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      await nextTick()

      expect(mockLoad3d.toggleGrid).toHaveBeenCalledWith(true)
      expect(mockLoad3d.setBackgroundColor).toHaveBeenCalledWith('#000000')
      expect(mockLoad3d.setBackgroundRenderMode).toHaveBeenCalledWith('tiled')
      expect(mockLoad3d.toggleCamera).toHaveBeenCalledWith('perspective')
      expect(mockLoad3d.setFOV).toHaveBeenCalledWith(75)
      expect(mockLoad3d.setLightIntensity).toHaveBeenCalledWith(5)
    })

    it('should set up node event handlers', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(mockNode.onMouseEnter).toBeDefined()
      expect(mockNode.onMouseLeave).toBeDefined()
      expect(mockNode.onResize).toBeDefined()
      expect(mockNode.onDrawBackground).toBeDefined()

      // Test the handlers
      mockNode.onMouseEnter?.(createMockCanvasPointerEvent(0, 0))
      expect(mockLoad3d.refreshViewport).toHaveBeenCalled()
      expect(mockLoad3d.updateStatusMouseOnNode).toHaveBeenCalledWith(true)

      mockNode.onMouseLeave?.(createMockCanvasPointerEvent(0, 0))
      expect(mockLoad3d.updateStatusMouseOnNode).toHaveBeenCalledWith(false)

      mockNode.onResize?.([512, 512] as Size)
      expect(mockLoad3d.handleResize).toHaveBeenCalled()
    })

    it('should handle collapsed state', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      mockNode.flags.collapsed = true
      mockNode.onDrawBackground?.({} as CanvasRenderingContext2D)

      expect(mockLoad3d.domElement!.hidden).toBe(true)
    })

    it('should initialize without loading model (model loading is handled by Load3DConfiguration)', async () => {
      mockNode.widgets!.push({
        name: 'model_file',
        value: 'test.glb',
        type: 'text',
      } as IWidget)

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(mockLoad3d.loadModel).not.toHaveBeenCalled()
      expect(nodeToLoad3dMap.has(mockNode)).toBe(true)
    })

    it('should restore camera config from node properties', async () => {
      ;(mockNode.properties['Camera Config'] as Record<string, unknown>).state =
        {
          position: { x: 1, y: 2, z: 3 },
          target: { x: 0, y: 0, z: 0 },
        }

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      await nextTick()

      expect(composable.cameraConfig.value.state).toEqual({
        position: { x: 1, y: 2, z: 3 },
        target: { x: 0, y: 0, z: 0 },
      })
    })

    it('should set preview mode when no width/height widgets', async () => {
      mockNode.widgets = []

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(composable.isPreview.value).toBe(true)
    })

    it('should set preview mode when comfyClass starts with Preview, even with width/height widgets', async () => {
      Object.defineProperty(mockNode, 'constructor', {
        value: { comfyClass: 'Preview3DAdvanced' },
        configurable: true,
      })

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(composable.isPreview.value).toBe(true)
    })

    it('should set preview mode for save-viewer nodes despite width/height widgets', async () => {
      Object.defineProperty(mockNode, 'constructor', {
        value: { comfyClass: 'Save3DAdvanced' },
        configurable: true,
      })

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(composable.isPreview.value).toBe(true)
    })

    it('should handle initialization errors', async () => {
      vi.mocked(createLoad3d).mockImplementationOnce(() => {
        throw new Error('Load3d creation failed')
      })

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(useToast().warning).toHaveBeenCalledWith(
        'toastMessages.failedToInitializeLoad3dViewer',
      )
    })

    it('should handle missing container or node', async () => {
      const composable = useLoad3d(mockNode)

      await composable.initializeLoad3d(null)

      expect(createLoad3d).not.toHaveBeenCalled()
    })

    it('should accept ref as parameter', () => {
      const nodeRef = shallowRef<LGraphNode | undefined>(mockNode)
      const composable = useLoad3d(nodeRef)

      expect(composable.sceneConfig.value.backgroundColor).toBe('#282828')
    })

    it('defaults background color from the Comfy.Load3D.BackgroundColor setting', () => {
      useSettingStore().settingValues['Comfy.Load3D.BackgroundColor'] = '123456'

      const composable = useLoad3d(mockNode)

      expect(composable.sceneConfig.value.backgroundColor).toBe('#123456')
    })

    it('attaches event listeners before running queued ready callbacks', async () => {
      const composable = useLoad3d(mockNode)
      let listenersAttachedWhenCallbackRan = false

      waitForLoad3d(mockNode, () => {
        listenersAttachedWhenCallbackRan =
          vi.mocked(mockLoad3d.addEventListener!).mock.calls.length > 0
      })

      await composable.initializeLoad3d(document.createElement('div'))

      expect(listenersAttachedWhenCallbackRan).toBe(true)
    })

    it('passes getZoomScale callback to createLoad3d', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(createLoad3d).toHaveBeenCalledWith(
        containerRef,
        load3dHost,
        expect.objectContaining({ getZoomScale: expect.any(Function) }),
      )
    })
  })

  describe('zoom watcher', () => {
    it('calls load3d.handleResize after debounce when canvas appScalePercentage changes', async () => {
      const canvasStore = useCanvasStore()

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      vi.mocked(mockLoad3d.handleResize!).mockClear()

      canvasStore.appScalePercentage = 200
      await nextTick()
      expect(mockLoad3d.handleResize).not.toHaveBeenCalled()

      vi.advanceTimersByTime(150)
      expect(mockLoad3d.handleResize).toHaveBeenCalledOnce()
    })

    it('debounces rapid zoom changes into a single handleResize call', async () => {
      const canvasStore = useCanvasStore()

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      vi.mocked(mockLoad3d.handleResize!).mockClear()

      canvasStore.appScalePercentage = 150
      await nextTick()
      canvasStore.appScalePercentage = 200
      await nextTick()
      canvasStore.appScalePercentage = 250
      await nextTick()

      vi.advanceTimersByTime(150)
      expect(mockLoad3d.handleResize).toHaveBeenCalledOnce()
    })
  })

  describe('preserves existing node callbacks through initializeLoad3d', () => {
    // Regression: FE-214 — undo triggers rootGraph.clear() which fires
    // node.onRemoved on the outgoing node. addWidget() chains a cleanup that
    // unregisters the component widget from the DOM widget store. If
    // initializeLoad3d overwrites node.onRemoved instead of chaining, that
    // cleanup is lost and the interactive UI persists with a stale reference.
    it('chains node.onRemoved with a preexisting callback', async () => {
      const existingOnRemoved = vi.fn()
      mockNode.onRemoved = existingOnRemoved

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      mockNode.onRemoved()

      expect(existingOnRemoved).toHaveBeenCalledTimes(1)
    })

    it('chains node.onResize with a preexisting callback', async () => {
      const existingOnResize = vi.fn()
      mockNode.onResize = existingOnResize

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      mockNode.onResize([512, 512] as Size)

      expect(existingOnResize).toHaveBeenCalledTimes(1)
    })
  })

  describe('when the node is replaced', () => {
    function replacementNode(width = 512) {
      return createMockLGraphNode({
        properties: mockNode.properties,
        widgets: [
          { name: 'width', value: width, type: 'number' } as IWidget,
          { name: 'height', value: 512, type: 'number' } as IWidget,
        ],
        graph: mockNode.graph,
        flags: {},
      })
    }

    function reloadGraphInto(
      nodeRef: ShallowRef<LGraphNode>,
      replacement: LGraphNode,
    ) {
      nodeRef.value.onRemoved?.()
      nodeRef.value = replacement
    }

    async function replaceNode(
      nodeRef: ShallowRef<LGraphNode>,
      replacement: LGraphNode,
    ) {
      reloadGraphInto(nodeRef, replacement)
      await vi.waitFor(() =>
        expect(nodeToLoad3dMap.get(replacement)).toBe(mockLoad3d),
      )
    }

    it('keeps the Load3d for the replacement node and runs its queued callbacks', async () => {
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))
      const replacement = replacementNode()
      const queued = vi.fn()
      waitForLoad3d(replacement, queued)

      await replaceNode(nodeRef, replacement)

      expect(queued).toHaveBeenCalledWith(mockLoad3d)
      expect(createLoad3d).toHaveBeenCalledOnce()
      expect(mockLoad3d.remove).not.toHaveBeenCalled()
      expect(nodeToLoad3dMap.has(mockNode)).toBe(false)
    })

    it('returns the kept Load3d gizmo to the replacement node defaults', async () => {
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))

      await replaceNode(nodeRef, replacementNode())

      expect(mockLoad3d.applyGizmoTransform).toHaveBeenLastCalledWith(
        identityTransform.position,
        identityTransform.rotation,
        identityTransform.scale,
      )
      expect(mockLoad3d.setGizmoEnabled).toHaveBeenLastCalledWith(false)
      expect(mockLoad3d.setGizmoMode).toHaveBeenLastCalledWith('translate')
    })

    it('keeps the up-direction rotation of the kept model when the gizmo is untouched', async () => {
      const upDirectionBase = {
        ...identityTransform,
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
      }
      mockLoad3d.getGizmoManager = vi.fn(() =>
        gizmoManagerWithBase(upDirectionBase),
      )
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))

      await replaceNode(nodeRef, replacementNode())

      expect(mockLoad3d.applyGizmoTransform).toHaveBeenLastCalledWith(
        upDirectionBase.position,
        upDirectionBase.rotation,
        upDirectionBase.scale,
      )
    })

    it('recounts the kept model after a stats count was cut short by the reload', async () => {
      const nodeRef = shallowRef(mockNode)
      const composable = useLoad3d(nodeRef)
      await composable.initializeLoad3d(document.createElement('div'))
      const stats = { vertices: 4, edges: 5, triangles: 2 }
      vi.mocked(mockLoad3d.getModelStats!).mockResolvedValue(stats)

      await replaceNode(nodeRef, replacementNode())

      await vi.waitFor(() => expect(composable.modelStats.value).toEqual(stats))
    })

    it('forgets the stats when a node of another workflow takes its place', async () => {
      let modelLoadingEndHandler: (() => void) | undefined
      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'modelLoadingEnd') {
            modelLoadingEndHandler = handler as () => void
          }
        },
      )
      const nodeRef = shallowRef(mockNode)
      const composable = useLoad3d(nodeRef)
      await composable.initializeLoad3d(document.createElement('div'))
      const stats = { vertices: 4, edges: 5, triangles: 2 }
      vi.mocked(mockLoad3d.getModelStats!).mockResolvedValue(stats)
      modelLoadingEndHandler?.()
      await vi.waitFor(() => expect(composable.modelStats.value).toEqual(stats))
      vi.mocked(mockLoad3d.getModelStats!).mockResolvedValue(null)

      reloadGraphInto(
        nodeRef,
        createMockLGraphNode({
          properties: mockNode.properties,
          widgets: mockNode.widgets,
          graph: fromPartial<LGraph>({
            rootGraph: fromPartial<LGraph>({ id: 'other-graph' }),
          }),
          flags: {},
        }),
      )
      await nextTick()

      expect(composable.modelStats.value).toBeNull()
    })

    it('leaves disposing the Load3d of a removed node to its widget', async () => {
      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))

      mockNode.onRemoved?.()
      expect(mockLoad3d.remove).not.toHaveBeenCalled()

      composable.cleanup()
      expect(mockLoad3d.remove).toHaveBeenCalledOnce()
    })

    it('disposes the kept Load3d when the reload drops its node', async () => {
      const nodeRef = shallowRef<LGraphNode | undefined>(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))
      mockNode.onRemoved?.()

      nodeRef.value = undefined
      await nextTick()

      expect(mockLoad3d.remove).toHaveBeenCalledOnce()
    })

    it('creates a new Load3d for a node of another workflow loaded in its place', async () => {
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))
      const otherWorkflowNode = createMockLGraphNode({
        properties: mockNode.properties,
        widgets: mockNode.widgets,
        graph: fromPartial<LGraph>({
          rootGraph: fromPartial<LGraph>({ id: 'other-graph' }),
        }),
        flags: {},
      })

      reloadGraphInto(nodeRef, otherWorkflowNode)
      await vi.waitFor(() =>
        expect(nodeToLoad3dMap.get(otherWorkflowNode)).toBeDefined(),
      )

      expect(mockLoad3d.remove).toHaveBeenCalledOnce()
      expect(createLoad3d).toHaveBeenCalledTimes(2)
    })

    it('sizes the kept Load3d from the replacement node', async () => {
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))

      await replaceNode(nodeRef, replacementNode(768))

      const options = vi.mocked(createLoad3d).mock.calls[0][2]
      expect(options?.getDimensions?.()).toEqual({ width: 768, height: 512 })
    })

    it('runs the replacement node ready callbacks keeping the loaded model', async () => {
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))
      const replacement = replacementNode()
      const keptModelWhenReady = vi.fn()
      onLoad3dReady(replacement, (instance) =>
        keptModelWhenReady(isKeepingLoadedModel(instance)),
      )

      await replaceNode(nodeRef, replacement)

      expect(keptModelWhenReady).toHaveBeenCalledWith(true)
    })

    it('reuses the HDRI the kept Load3d already loaded', async () => {
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue(['3d', 'env.hdr'])
      vi.mocked(api.apiURL).mockReturnValue('http://localhost/view?env.hdr')
      mockNode.properties['Light Config'] = {
        intensity: 5,
        hdri: {
          enabled: true,
          hdriPath: '3d/env.hdr',
          showAsBackground: false,
          intensity: 1,
        },
      }
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))
      expect(mockLoad3d.loadHDRI).toHaveBeenCalledOnce()
      mockLoad3d.hdriManager = fromPartial<Load3d['hdriManager']>({
        loadedUrl: 'http://localhost/view?env.hdr',
      })

      await replaceNode(nodeRef, replacementNode())

      expect(mockLoad3d.loadHDRI).toHaveBeenCalledOnce()
    })

    it('releases the Load3d when its node leaves the graph', async () => {
      const nodeRef = shallowRef<LGraphNode | undefined>(mockNode)
      const composable = useLoad3d(nodeRef)
      await composable.initializeLoad3d(document.createElement('div'))
      mockNode.graph = null

      nodeRef.value = undefined
      await nextTick()

      expect(mockLoad3d.remove).toHaveBeenCalledOnce()
      expect(nodeToLoad3dMap.has(mockNode)).toBe(false)
      nodeRef.value = mockNode
      await nextTick()
      expect(createLoad3d).toHaveBeenCalledOnce()
    })

    it('falls back to defaults for configuration the replacement node does not store', async () => {
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue(['3d', 'env.hdr'])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue('/view?env.hdr')
      vi.mocked(api.apiURL).mockReturnValue('http://localhost/view?env.hdr')
      mockNode.properties['Scene Config'] = {
        showGrid: false,
        backgroundColor: '#000000',
        backgroundImage: '',
        backgroundRenderMode: 'tiled',
      }
      mockNode.properties['Light Config'] = {
        intensity: 2,
        hdri: {
          enabled: true,
          hdriPath: '3d/env.hdr',
          showAsBackground: false,
          intensity: 1,
        },
      }
      const nodeRef = shallowRef(mockNode)
      const composable = useLoad3d(nodeRef)
      await composable.initializeLoad3d(document.createElement('div'))
      expect(mockLoad3d.loadHDRI).toHaveBeenCalledOnce()
      const replacement = createMockLGraphNode({
        properties: {},
        widgets: mockNode.widgets,
        graph: mockNode.graph,
        flags: {},
      })

      reloadGraphInto(nodeRef, replacement)
      await vi.waitFor(() =>
        expect(nodeToLoad3dMap.get(replacement)).toBeDefined(),
      )
      await nextTick()

      expect(mockLoad3d.loadHDRI).toHaveBeenCalledOnce()
      expect(composable.sceneConfig.value.showGrid).toBe(true)
      expect(composable.lightConfig.value).toMatchObject({
        intensity: 5,
        hdri: { enabled: false, hdriPath: '' },
      })
      expect(replacement.properties).toEqual({})
    })

    it('shows the saved background image in the viewer created for the replacement node', async () => {
      const sceneWithBackground = {
        showGrid: true,
        backgroundColor: '#000000',
        backgroundImage: '3d/background.png',
        backgroundRenderMode: 'tiled',
      }
      mockNode.properties['Scene Config'] = { ...sceneWithBackground }
      const nodeRef = shallowRef(mockNode)
      await useLoad3d(nodeRef).initializeLoad3d(document.createElement('div'))
      await nextTick()
      vi.mocked(mockLoad3d.setBackgroundImage!).mockClear()
      const replacement = createMockLGraphNode({
        properties: { 'Scene Config': { ...sceneWithBackground } },
        widgets: mockNode.widgets,
        graph: mockNode.graph,
        flags: {},
      })

      reloadGraphInto(nodeRef, replacement)
      await vi.waitFor(() =>
        expect(nodeToLoad3dMap.get(replacement)).toBeDefined(),
      )
      await nextTick()

      expect(mockLoad3d.setBackgroundImage).toHaveBeenCalledOnce()
      expect(mockLoad3d.setBackgroundImage).toHaveBeenCalledWith(
        '3d/background.png',
      )
    })

    it('keeps an overtaken HDRI load from enabling HDRI on the replacement node', async () => {
      let finishHdriLoad!: () => void
      vi.mocked(mockLoad3d.loadHDRI!).mockImplementationOnce(
        () => new Promise<void>((resolve) => (finishHdriLoad = resolve)),
      )
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue(['3d', 'env.hdr'])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue('/view?env.hdr')
      vi.mocked(api.apiURL).mockReturnValue('http://localhost/view?env.hdr')
      mockNode.properties['Light Config'] = {
        intensity: 5,
        hdri: {
          enabled: true,
          hdriPath: '3d/env.hdr',
          showAsBackground: false,
          intensity: 1,
        },
      }
      const nodeRef = shallowRef(mockNode)
      const composable = useLoad3d(nodeRef)
      const overtaken = composable.initializeLoad3d(
        document.createElement('div'),
      )
      await vi.waitFor(() => expect(finishHdriLoad).toBeTypeOf('function'))
      const replacement = createMockLGraphNode({
        properties: {},
        widgets: mockNode.widgets,
        graph: mockNode.graph,
        flags: {},
      })
      reloadGraphInto(nodeRef, replacement)
      await vi.waitFor(() =>
        expect(nodeToLoad3dMap.get(replacement)).toBe(mockLoad3d),
      )

      finishHdriLoad()
      await overtaken
      await nextTick()

      expect(composable.lightConfig.value.hdri?.enabled).toBe(false)
      expect(replacement.properties).toEqual({})
    })

    it('drops an initialization the node replacement overtook', async () => {
      let finishHdriLoad!: () => void
      vi.mocked(mockLoad3d.loadHDRI!).mockImplementationOnce(
        () => new Promise<void>((resolve) => (finishHdriLoad = resolve)),
      )
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue(['3d', 'env.hdr'])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue('/view?env.hdr')
      vi.mocked(api.apiURL).mockReturnValue('http://localhost/view?env.hdr')
      mockNode.properties['Light Config'] = {
        intensity: 5,
        hdri: {
          enabled: false,
          hdriPath: '3d/env.hdr',
          showAsBackground: false,
          intensity: 1,
        },
      }
      const nodeRef = shallowRef(mockNode)
      const overtaken = useLoad3d(nodeRef).initializeLoad3d(
        document.createElement('div'),
      )
      await vi.waitFor(() => expect(finishHdriLoad).toBeTypeOf('function'))
      const replacement = replacementNode()

      await replaceNode(nodeRef, replacement)
      const replacementHooks = replacement.onMouseEnter
      finishHdriLoad()
      await overtaken

      expect(nodeToLoad3dMap.has(mockNode)).toBe(false)
      expect(nodeToLoad3dMap.get(replacement)).toBe(mockLoad3d)
      expect(mockNode.onMouseEnter).toBeUndefined()
      expect(replacement.onMouseEnter).toBe(replacementHooks)
    })
  })

  describe('waitForLoad3d', () => {
    it('should execute callback immediately if Load3d exists', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      const callback = vi.fn()
      waitForLoad3d(mockNode, callback)

      expect(callback).toHaveBeenCalledWith(mockLoad3d)
    })

    it('should queue callback if Load3d does not exist', () => {
      const callback = vi.fn()

      waitForLoad3d(mockNode, callback)

      expect(callback).not.toHaveBeenCalled()
    })

    it('should execute queued callbacks after initialization', async () => {
      const composable = useLoad3d(mockNode)
      const callback1 = vi.fn()
      const callback2 = vi.fn()

      waitForLoad3d(mockNode, callback1)
      waitForLoad3d(mockNode, callback2)

      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      expect(callback1).toHaveBeenCalledWith(mockLoad3d)
      expect(callback2).toHaveBeenCalledWith(mockLoad3d)
    })
  })

  describe('configuration watchers', () => {
    it('should update scene config when values change', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      vi.mocked(mockLoad3d.toggleGrid!).mockClear()
      vi.mocked(mockLoad3d.setBackgroundColor!).mockClear()
      vi.mocked(mockLoad3d.setBackgroundImage!).mockClear()

      composable.sceneConfig.value = {
        showGrid: false,
        backgroundColor: '#ffffff',
        backgroundImage: 'test.jpg',
        backgroundRenderMode: 'panorama',
      }
      await nextTick()

      expect(mockLoad3d.toggleGrid).toHaveBeenCalledWith(false)
      expect(mockLoad3d.setBackgroundColor).toHaveBeenCalledWith('#ffffff')
      expect(mockLoad3d.setBackgroundImage).toHaveBeenCalledWith('test.jpg')
      expect(mockLoad3d.setBackgroundRenderMode).toHaveBeenCalledWith(
        'panorama',
      )
      expect(mockNode.properties['Scene Config']).toEqual({
        showGrid: false,
        backgroundColor: '#ffffff',
        backgroundImage: 'test.jpg',
        backgroundRenderMode: 'panorama',
      })
    })

    it('should update model config when values change', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      await nextTick()

      vi.mocked(mockLoad3d.setUpDirection!).mockClear()
      vi.mocked(mockLoad3d.setMaterialMode!).mockClear()

      composable.modelConfig.value.upDirection = '+y'
      composable.modelConfig.value.materialMode = 'wireframe'
      await nextTick()

      expect(mockLoad3d.setUpDirection).toHaveBeenCalledWith('+y')
      expect(mockLoad3d.setMaterialMode).toHaveBeenCalledWith('wireframe')
      const savedModelConfig = mockNode.properties['Model Config'] as Record<
        string,
        unknown
      >
      expect(savedModelConfig.upDirection).toBe('+y')
      expect(savedModelConfig.materialMode).toBe('wireframe')
      expect(savedModelConfig.showSkeleton).toBe(false)
    })

    it('should update camera config when values change', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      await nextTick()

      vi.mocked(mockLoad3d.toggleCamera!).mockClear()
      vi.mocked(mockLoad3d.setFOV!).mockClear()

      composable.cameraConfig.value.cameraType = 'orthographic'
      composable.cameraConfig.value.fov = 90
      await nextTick()

      expect(mockLoad3d.toggleCamera).toHaveBeenCalledWith('orthographic')
      expect(mockLoad3d.setFOV).toHaveBeenCalledWith(90)
      expect(mockNode.properties['Camera Config']).toEqual({
        cameraType: 'orthographic',
        fov: 90,
        state: null,
      })
    })

    it('should update light config when values change', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      await nextTick()

      vi.mocked(mockLoad3d.setLightIntensity!).mockClear()

      composable.lightConfig.value.intensity = 10
      await nextTick()

      expect(mockLoad3d.setLightIntensity).toHaveBeenCalledWith(10)
      expect(mockNode.properties['Light Config']).toMatchObject({
        intensity: 10,
      })
    })
  })

  describe('animation controls', () => {
    it('should toggle animation playback', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.playing.value = true
      await nextTick()

      expect(mockLoad3d.toggleAnimation).toHaveBeenCalledWith(true)

      composable.playing.value = false
      await nextTick()

      expect(mockLoad3d.toggleAnimation).toHaveBeenCalledWith(false)
    })

    it('should update animation speed', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.selectedSpeed.value = 2
      await nextTick()

      expect(mockLoad3d.setAnimationSpeed).toHaveBeenCalledWith(2)
    })

    it('should update selected animation', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.selectedAnimation.value = 1
      await nextTick()

      expect(mockLoad3d.updateSelectedAnimation).toHaveBeenCalledWith(1)
    })

    it('follows a clip selected by the viewer without selecting it again', async () => {
      let selectionHandler: ((index: number) => void) | undefined
      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'animationSelectionChange') {
            selectionHandler = handler as (index: number) => void
          }
        },
      )
      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))

      mockLoad3d.animationManager!.selectedAnimationIndex = 2
      selectionHandler?.(2)
      await nextTick()

      expect(composable.selectedAnimation.value).toBe(2)
      expect(mockLoad3d.updateSelectedAnimation).not.toHaveBeenCalled()
    })
  })

  describe('recording controls', () => {
    it('should start recording', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      await composable.handleStartRecording()

      expect(mockLoad3d.startRecording).toHaveBeenCalled()
      expect(composable.isRecording.value).toBe(true)
    })

    it('should stop recording', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleStopRecording()

      expect(mockLoad3d.stopRecording).toHaveBeenCalled()
      expect(composable.isRecording.value).toBe(false)
      expect(composable.recordingDuration.value).toBe(10)
      expect(composable.hasRecording.value).toBe(true)
    })

    it('should export recording with timestamp', async () => {
      const dateSpy = vi
        .spyOn(Date.prototype, 'toISOString')
        .mockReturnValue('2024-01-01T12:00:00.000Z')

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleExportRecording()

      expect(mockLoad3d.exportRecording).toHaveBeenCalledWith(
        '2024-01-01T12-00-00-000Z-scene-recording.mp4',
      )

      dateSpy.mockRestore()
    })

    it('should clear recording', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.hasRecording.value = true
      composable.recordingDuration.value = 10

      composable.handleClearRecording()

      expect(mockLoad3d.clearRecording).toHaveBeenCalled()
      expect(composable.hasRecording.value).toBe(false)
      expect(composable.recordingDuration.value).toBe(0)
    })
  })

  describe('background image handling', () => {
    it('should upload and set background image', async () => {
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('uploaded-image.jpg')

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await composable.handleBackgroundImageUpdate(file)

      expect(Load3dUtils.uploadFile).toHaveBeenCalledWith(file, '3d')
      expect(composable.sceneConfig.value.backgroundImage).toBe(
        'uploaded-image.jpg',
      )
      expect(mockLoad3d.setBackgroundImage).toHaveBeenCalledWith(
        'uploaded-image.jpg',
      )
    })

    it('should use resource folder for upload', async () => {
      mockNode.properties['Resource Folder'] = 'subfolder'
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('uploaded-image.jpg')

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await composable.handleBackgroundImageUpdate(file)

      expect(Load3dUtils.uploadFile).toHaveBeenCalledWith(file, '3d/subfolder')
    })

    it('should clear background image when file is null', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.sceneConfig.value.backgroundImage = 'existing.jpg'

      await composable.handleBackgroundImageUpdate(null)

      expect(composable.sceneConfig.value.backgroundImage).toBe('')
      expect(mockLoad3d.setBackgroundImage).toHaveBeenCalledWith('')
    })

    it('should reset a leftover panorama mode to tiled when uploading a new image', async () => {
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('uploaded-image.jpg')

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      composable.sceneConfig.value.backgroundRenderMode = 'panorama'
      await nextTick()

      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await composable.handleBackgroundImageUpdate(file)

      expect(composable.sceneConfig.value.backgroundRenderMode).toBe('tiled')
      await nextTick()
      expect(mockLoad3d.setBackgroundRenderMode).toHaveBeenLastCalledWith(
        'tiled',
      )
    })

    it('should not clear the background or touch render mode when the upload fails', async () => {
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue(undefined)

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      composable.sceneConfig.value.backgroundImage = 'existing.jpg'
      composable.sceneConfig.value.backgroundRenderMode = 'panorama'
      await nextTick()

      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await composable.handleBackgroundImageUpdate(file)

      expect(composable.sceneConfig.value.backgroundImage).toBe('existing.jpg')
      expect(composable.sceneConfig.value.backgroundRenderMode).toBe('panorama')
    })
  })

  describe('model export', () => {
    it('should export model successfully', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      await composable.handleExportModel('glb')

      expect(mockLoad3d.exportModel).toHaveBeenCalledWith('glb')
    })

    it('should show alert when no Load3d instance', async () => {
      const composable = useLoad3d(mockNode)

      await composable.handleExportModel('glb')

      expect(useToast().warning).toHaveBeenCalledWith(
        'toastMessages.no3dSceneToExport',
      )
    })

    it('should handle export errors', async () => {
      vi.mocked(mockLoad3d.exportModel!).mockRejectedValueOnce(
        new Error('Export failed'),
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      await composable.handleExportModel('glb')

      expect(useToast().warning).toHaveBeenCalledWith(
        'toastMessages.failedToExportModel',
      )
    })
  })

  describe('mouse interactions', () => {
    it('should handle mouse enter on scene', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleMouseEnter()

      expect(mockLoad3d.updateStatusMouseOnScene).toHaveBeenCalledWith(true)
    })

    it('should handle mouse leave on scene', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleMouseLeave()

      expect(mockLoad3d.updateStatusMouseOnScene).toHaveBeenCalledWith(false)
    })
  })

  describe('event handling', () => {
    it('should add event listeners on initialization', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      const expectedEvents = [
        'materialModeChange',
        'backgroundColorChange',
        'backgroundRenderModeChange',
        'lightIntensityChange',
        'fovChange',
        'cameraTypeChange',
        'showGridChange',
        'upDirectionChange',
        'backgroundImageChange',
        'backgroundImageLoadingStart',
        'backgroundImageLoadingEnd',
        'modelLoadingStart',
        'modelLoadingEnd',
        'modelReady',
        'skeletonVisibilityChange',
        'exportLoadingStart',
        'exportLoadingEnd',
        'recordingStatusChange',
        'animationListChange',
        'animationProgressChange',
        'cameraChanged',
      ]

      expectedEvents.forEach((event) => {
        expect(mockLoad3d.addEventListener).toHaveBeenCalledWith(
          event,
          expect.any(Function),
        )
      })
    })

    it('should handle materialModeChange event', async () => {
      let materialModeHandler: ((mode: string) => void) | undefined

      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'materialModeChange') {
            materialModeHandler = handler as (mode: string) => void
          }
        },
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      materialModeHandler?.('wireframe')

      expect(composable.modelConfig.value.materialMode).toBe('wireframe')
    })

    it('should handle loading events', async () => {
      let modelLoadingStartHandler: (() => void) | undefined
      let modelLoadingEndHandler: (() => void) | undefined

      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'modelLoadingStart') {
            modelLoadingStartHandler = handler as () => void
          } else if (event === 'modelLoadingEnd') {
            modelLoadingEndHandler = handler as () => void
          }
        },
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      const stats = { vertices: 4, edges: 5, triangles: 2 }
      vi.mocked(mockLoad3d.getModelStats!).mockResolvedValue(stats)

      modelLoadingStartHandler?.()
      expect(composable.loading.value).toBe(true)
      expect(composable.loadingMessage.value).toBe('load3d.loadingModel')
      expect(composable.modelStats.value).toBeNull()

      modelLoadingEndHandler?.()
      expect(composable.loading.value).toBe(false)
      expect(composable.loadingMessage.value).toBe('')
      await vi.waitFor(() => expect(composable.modelStats.value).toEqual(stats))
    })

    it('discards model stats that settle after the next load has started', async () => {
      let modelLoadingStartHandler: (() => void) | undefined
      let modelLoadingEndHandler: (() => void) | undefined

      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'modelLoadingStart') {
            modelLoadingStartHandler = handler as () => void
          } else if (event === 'modelLoadingEnd') {
            modelLoadingEndHandler = handler as () => void
          }
        },
      )

      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))

      const signals: AbortSignal[] = []
      let resolveFirstStats: (stats: ModelStats | null) => void = () => {}
      const firstStats = new Promise<ModelStats | null>((resolve) => {
        resolveFirstStats = resolve
      })
      vi.mocked(mockLoad3d.getModelStats!).mockImplementation(
        (signal?: AbortSignal) => {
          if (signal) signals.push(signal)
          return firstStats
        },
      )

      modelLoadingStartHandler?.()
      modelLoadingEndHandler?.()
      expect(signals).toHaveLength(1)
      expect(signals[0].aborted).toBe(false)

      modelLoadingStartHandler?.()
      expect(signals[0].aborted).toBe(true)

      resolveFirstStats({ vertices: 4, edges: 5, triangles: 2 })
      await firstStats
      await nextTick()

      expect(composable.modelStats.value).toBeNull()
    })

    it('forgets the stats and cancels a pending count when the model is cleared', async () => {
      const handlers = new Map<string, () => void>()
      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          handlers.set(event, handler as () => void)
        },
      )
      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))

      const stats = { vertices: 4, edges: 5, triangles: 2 }
      vi.mocked(mockLoad3d.getModelStats!).mockResolvedValue(stats)
      handlers.get('modelLoadingEnd')?.()
      await vi.waitFor(() => expect(composable.modelStats.value).toEqual(stats))

      const signals: AbortSignal[] = []
      vi.mocked(mockLoad3d.getModelStats!).mockImplementation(
        (signal?: AbortSignal) => {
          if (signal) signals.push(signal)
          return Promise.resolve(stats)
        },
      )
      handlers.get('modelLoadingEnd')?.()
      handlers.get('modelCleared')?.()
      await nextTick()

      expect(signals[0].aborted).toBe(true)
      expect(composable.modelStats.value).toBeNull()
    })

    it('reports a stats count that fails without being cancelled', async () => {
      let modelLoadingEndHandler: (() => void) | undefined
      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'modelLoadingEnd') {
            modelLoadingEndHandler = handler as () => void
          }
        },
      )
      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))
      const failure = new Error('count failed')
      vi.mocked(mockLoad3d.getModelStats!).mockRejectedValue(failure)

      modelLoadingEndHandler?.()

      await vi.waitFor(() =>
        expect(reportError).toHaveBeenCalledWith(failure, {
          errorType: 'error_computing_load3d_model_stats',
          surface: 'graph',
        }),
      )
      expect(composable.modelStats.value).toBeNull()
    })

    it('should handle recordingStatusChange event', async () => {
      let recordingStatusHandler: ((status: boolean) => void) | undefined

      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'recordingStatusChange') {
            recordingStatusHandler = handler as (status: boolean) => void
          }
        },
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      recordingStatusHandler?.(false)

      expect(composable.isRecording.value).toBe(false)
      expect(composable.recordingDuration.value).toBe(10)
      expect(composable.hasRecording.value).toBe(true)
    })
  })

  describe('cleanup', () => {
    it('should remove event listeners and clean up resources once the node left the graph', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)
      mockNode.graph = null

      composable.cleanup()

      expect(mockLoad3d.removeEventListener).toHaveBeenCalled()
      expect(mockLoad3d.remove).toHaveBeenCalled()
      expect(nodeToLoad3dMap.has(mockNode)).toBe(false)
    })

    it('disposes the Load3d when its widget unmounts while the node is still in a graph', async () => {
      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))

      composable.cleanup()

      expect(mockLoad3d.removeEventListener).toHaveBeenCalled()
      expect(mockLoad3d.remove).toHaveBeenCalledOnce()
    })

    it('disposes the Load3d when its widget unmounts after a reload dropped its node', async () => {
      const nodeRef = shallowRef<LGraphNode | undefined>(mockNode)
      const composable = useLoad3d(nodeRef)
      await composable.initializeLoad3d(document.createElement('div'))

      nodeRef.value = undefined
      scope.stop()
      composable.cleanup()
      await nextTick()

      expect(mockLoad3d.remove).toHaveBeenCalledOnce()
      expect(nodeToLoad3dMap.has(mockNode)).toBe(false)
    })

    it('should handle cleanup when not initialized', () => {
      const composable = useLoad3d(mockNode)

      expect(() => composable.cleanup()).not.toThrow()
    })
  })

  describe('handleModelDrop', () => {
    it('should upload file, construct URL, and load model', async () => {
      const modelWidget = fromPartial<IWidget>({
        name: 'model_file',
        value: '',
        type: 'text',
      })
      mockNode.widgets ??= []
      mockNode.widgets.push(modelWidget)
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('uploaded/model.glb')
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
        'uploaded',
        'model.glb',
      ])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue(
        '/api/view/uploaded/model.glb',
      )
      vi.mocked(api.apiURL).mockReturnValue(
        'http://localhost/api/view/uploaded/model.glb',
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      const file = new File([''], 'model.glb', {
        type: 'model/gltf-binary',
      })
      await composable.handleModelDrop(file)

      expect(Load3dUtils.uploadFile).toHaveBeenCalledWith(file, '3d')
      expect(mockLoad3d.loadModel).toHaveBeenCalledWith(
        'http://localhost/api/view/uploaded/model.glb',
      )
      expect(modelWidget.value).toBe('uploaded/model.glb')
    })

    function registerLoad3DListNode() {
      useNodeDefStore().addNodeDef({
        name: 'Load3DList',
        display_name: 'Load 3D List',
        category: '3d',
        python_module: 'custom_nodes.load3d_list',
        description: '',
        input: {
          required: {
            model_file: [['a.glb'], { mesh_upload: true, min: 0, max: 3 }],
          },
        },
        output: [],
        output_is_list: [],
        output_name: [],
        output_node: false,
        deprecated: false,
        experimental: false,
      })
      Object.assign(mockNode, { type: 'Load3DList' })
    }

    it('appends a dropped model to a list-valued model picker', async () => {
      registerLoad3DListNode()
      const modelWidget = fromPartial<IBaseWidget>({
        name: 'model_file',
        value: ['a.glb'],
      })
      mockNode.widgets ??= []
      mockNode.widgets.push(modelWidget)
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('3d/b.glb')
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue(['3d', 'b.glb'])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue('/view/3d/b.glb')

      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))
      await composable.handleModelDrop(new File([''], 'b.glb'))

      expect(modelWidget.value).toEqual(['a.glb', '3d/b.glb'])
    })

    it('keeps every model dropped while an earlier drop is still loading', async () => {
      registerLoad3DListNode()
      const modelWidget = fromPartial<IBaseWidget>({
        name: 'model_file',
        value: [],
      })
      mockNode.widgets ??= []
      mockNode.widgets.push(modelWidget)
      vi.mocked(Load3dUtils.uploadFile).mockImplementation(
        async (file) => `3d/${file.name}`,
      )
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue(['3d', 'model.glb'])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue(
        '/view/3d/model.glb',
      )
      let latestLoad = 0
      assert.exists(mockLoad3d.loadModel)
      vi.mocked(mockLoad3d.loadModel).mockImplementation(async () => {
        const load = ++latestLoad
        await Promise.resolve()
        return load === latestLoad ? 'loaded' : 'cancelled'
      })

      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))
      await Promise.all([
        composable.handleModelDrop(new File([''], 'a.glb')),
        composable.handleModelDrop(new File([''], 'b.glb')),
      ])

      expect(modelWidget.value).toEqual(['3d/a.glb', '3d/b.glb'])
    })

    it('does not commit the model widget when loading is not completed', async () => {
      const modelWidget = fromPartial<IWidget>({
        name: 'model_file',
        value: 'previous.glb',
        type: 'text',
      })
      mockNode.widgets ??= []
      mockNode.widgets.push(modelWidget)
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('uploaded/model.glb')
      assert.exists(mockLoad3d.loadModel)
      vi.mocked(mockLoad3d.loadModel).mockResolvedValueOnce('cancelled')

      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))
      await composable.handleModelDrop(new File([''], 'model.glb'))

      expect(modelWidget.value).toBe('previous.glb')
    })

    it.for([
      { outcome: 'loaded', expected: ['uploaded/model.glb'] },
      { outcome: 'cancelled', expected: [] },
    ] as const)(
      'records $expected in the undo history when the dropped model is $outcome',
      async ({ outcome, expected }) => {
        const modelWidget = fromPartial<IWidget>({
          name: 'model_file',
          value: 'previous.glb',
          type: 'text',
        })
        mockNode.widgets ??= []
        mockNode.widgets.push(modelWidget)
        const snapshots: unknown[] = []
        useWorkflowStore().activeWorkflow = fromPartial({
          changeTracker: {
            captureCanvasState: () => snapshots.push(modelWidget.value),
          },
        })
        vi.mocked(Load3dUtils.uploadFile).mockResolvedValue(
          'uploaded/model.glb',
        )
        vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
          'uploaded',
          'model.glb',
        ])
        vi.mocked(Load3dUtils.getResourceURL).mockReturnValue(
          '/api/view/uploaded/model.glb',
        )
        assert.exists(mockLoad3d.loadModel)
        vi.mocked(mockLoad3d.loadModel).mockResolvedValueOnce(outcome)

        const composable = useLoad3d(mockNode)
        await composable.initializeLoad3d(document.createElement('div'))
        await composable.handleModelDrop(new File([''], 'model.glb'))

        expect(snapshots).toEqual(expected)
      },
    )

    it('should use resource folder for upload subfolder', async () => {
      mockNode.properties['Resource Folder'] = 'subfolder'
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('uploaded/model.glb')
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
        'uploaded',
        'model.glb',
      ])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue(
        '/api/view/uploaded/model.glb',
      )
      vi.mocked(api.apiURL).mockReturnValue(
        'http://localhost/api/view/uploaded/model.glb',
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      const file = new File([''], 'model.glb', {
        type: 'model/gltf-binary',
      })
      await composable.handleModelDrop(file)

      expect(Load3dUtils.uploadFile).toHaveBeenCalledWith(file, '3d/subfolder')
    })

    it('should not load model when load3d is not initialized', async () => {
      const composable = useLoad3d(mockNode)

      const file = new File([''], 'model.glb', {
        type: 'model/gltf-binary',
      })
      await composable.handleModelDrop(file)

      expect(mockLoad3d.loadModel).not.toHaveBeenCalled()
      expect(useToast().warning).toHaveBeenCalledWith('toastMessages.no3dScene')
    })
  })

  describe('hdri controls', () => {
    it('should call setHDRIEnabled when hdriConfig.enabled changes', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      composable.lightConfig.value = {
        ...composable.lightConfig.value,
        hdri: { ...composable.lightConfig.value.hdri!, enabled: true },
      }
      await nextTick()

      expect(mockLoad3d.setHDRIEnabled).toHaveBeenCalledWith(true)
    })

    it('should call setHDRIAsBackground when hdriConfig.showAsBackground changes', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      composable.lightConfig.value = {
        ...composable.lightConfig.value,
        hdri: { ...composable.lightConfig.value.hdri!, showAsBackground: true },
      }
      await nextTick()

      expect(mockLoad3d.setHDRIAsBackground).toHaveBeenCalledWith(true)
    })

    it('should call setHDRIIntensity when hdriConfig.intensity changes', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      composable.lightConfig.value = {
        ...composable.lightConfig.value,
        hdri: { ...composable.lightConfig.value.hdri!, intensity: 2.5 },
      }
      await nextTick()

      expect(mockLoad3d.setHDRIIntensity).toHaveBeenCalledWith(2.5)
    })

    it('should upload file, load HDRI and update hdriConfig', async () => {
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('3d/env.hdr')
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue(['3d', 'env.hdr'])
      vi.mocked(Load3dUtils.getResourceURL).mockReturnValue(
        '/view?filename=env.hdr',
      )
      vi.mocked(api.apiURL).mockReturnValue(
        'http://localhost/view?filename=env.hdr',
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      const file = new File([''], 'env.hdr', { type: 'image/x-hdr' })
      await composable.handleHDRIFileUpdate(file)

      expect(Load3dUtils.uploadFile).toHaveBeenCalledWith(file, '3d')
      expect(mockLoad3d.loadHDRI).toHaveBeenCalledWith(
        'http://localhost/view?filename=env.hdr',
      )
      expect(composable.lightConfig.value.hdri!.hdriPath).toBe('3d/env.hdr')
      expect(composable.lightConfig.value.hdri!.enabled).toBe(true)
    })

    it('should clear HDRI when file is null', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      composable.lightConfig.value = {
        ...composable.lightConfig.value,
        hdri: {
          enabled: true,
          hdriPath: '3d/env.hdr',
          showAsBackground: true,
          intensity: 1,
        },
      }

      await composable.handleHDRIFileUpdate(null)

      expect(mockLoad3d.clearHDRI).toHaveBeenCalled()
      expect(composable.lightConfig.value.hdri!.hdriPath).toBe('')
      expect(composable.lightConfig.value.hdri!.enabled).toBe(false)
    })
  })

  describe('edge cases', () => {
    it('should handle missing configurations', async () => {
      delete mockNode.properties['Scene Config']
      delete mockNode.properties['Model Config']
      delete mockNode.properties['Camera Config']
      delete mockNode.properties['Light Config']

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      // Should not throw and should use defaults
      expect(createLoad3d).toHaveBeenCalled()
    })

    it('should handle background image with existing config', async () => {
      ;(
        mockNode.properties['Scene Config'] as {
          backgroundImage: string
        }
      ).backgroundImage = 'existing.jpg'

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(mockLoad3d.setBackgroundImage).toHaveBeenCalledWith('existing.jpg')
    })
  })

  describe('gizmo controls', () => {
    it('should include default gizmo config in modelConfig', () => {
      const composable = useLoad3d(mockNode)

      expect(composable.modelConfig.value.gizmo).toEqual({
        enabled: false,
        mode: 'translate',
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      })
    })

    it('should restore gizmo config from node properties', async () => {
      ;(mockNode.properties['Model Config'] as Record<string, unknown>).gizmo =
        {
          enabled: true,
          mode: 'rotate',
          position: { x: 1, y: 2, z: 3 },
          rotation: { x: 0.1, y: 0.2, z: 0.3 },
          scale: { x: 2, y: 2, z: 2 },
        }

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(composable.modelConfig.value.gizmo).toEqual({
        enabled: true,
        mode: 'rotate',
        position: { x: 1, y: 2, z: 3 },
        rotation: { x: 0.1, y: 0.2, z: 0.3 },
        scale: { x: 2, y: 2, z: 2 },
      })
    })

    it('should add default gizmo config when missing from saved config', async () => {
      mockNode.properties['Model Config'] = {
        upDirection: 'original',
        materialMode: 'original',
        showSkeleton: false,
      }

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(composable.modelConfig.value.gizmo).toBeDefined()
      expect(composable.modelConfig.value.gizmo!.enabled).toBe(false)
    })

    it('should add default scale when gizmo config lacks scale', async () => {
      ;(mockNode.properties['Model Config'] as Record<string, unknown>).gizmo =
        {
          enabled: false,
          mode: 'translate',
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
        }

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      expect(composable.modelConfig.value.gizmo!.scale).toEqual({
        x: 1,
        y: 1,
        z: 1,
      })
    })

    it('handleToggleGizmo should enable gizmo and update config', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleToggleGizmo(true)

      expect(mockLoad3d.setGizmoEnabled).toHaveBeenCalledWith(true)
      expect(composable.modelConfig.value.gizmo!.enabled).toBe(true)
    })

    it('handleToggleGizmo should disable gizmo and update config', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleToggleGizmo(true)
      composable.handleToggleGizmo(false)

      expect(mockLoad3d.setGizmoEnabled).toHaveBeenLastCalledWith(false)
      expect(composable.modelConfig.value.gizmo!.enabled).toBe(false)
    })

    it('handleSetGizmoMode should set mode and update config', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleSetGizmoMode('rotate')

      expect(mockLoad3d.setGizmoMode).toHaveBeenCalledWith('rotate')
      expect(composable.modelConfig.value.gizmo!.mode).toBe('rotate')
    })

    it('handleResetGizmoTransform should call resetGizmoTransform', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleResetGizmoTransform()

      expect(mockLoad3d.resetGizmoTransform).toHaveBeenCalled()
    })

    it('should persist gizmo config to node properties via modelConfig watcher', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleToggleGizmo(true)
      composable.handleSetGizmoMode('rotate')
      await nextTick()

      const savedConfig = mockNode.properties['Model Config'] as {
        gizmo: { enabled: boolean; mode: string }
      }
      expect(savedConfig.gizmo.enabled).toBe(true)
      expect(savedConfig.gizmo.mode).toBe('rotate')
    })

    it('gizmoTransformChange event should update modelConfig', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      const addEventCalls = vi.mocked(mockLoad3d.addEventListener!).mock.calls
      const gizmoEventCall = addEventCalls.find(
        ([event]) => event === 'gizmoTransformChange',
      )
      const handler = gizmoEventCall![1] as (data: unknown) => void

      handler({
        position: { x: 5, y: 6, z: 7 },
        rotation: { x: 0.5, y: 0.6, z: 0.7 },
        scale: { x: 3, y: 3, z: 3 },
        enabled: true,
        mode: 'rotate',
      })

      expect(composable.modelConfig.value.gizmo!.position).toEqual({
        x: 5,
        y: 6,
        z: 7,
      })
      expect(composable.modelConfig.value.gizmo!.rotation).toEqual({
        x: 0.5,
        y: 0.6,
        z: 0.7,
      })
      expect(composable.modelConfig.value.gizmo!.scale).toEqual({
        x: 3,
        y: 3,
        z: 3,
      })
      expect(composable.modelConfig.value.gizmo!.enabled).toBe(true)
      expect(composable.modelConfig.value.gizmo!.mode).toBe('rotate')
    })

    it('gizmoTransformChange mirrors the live scene into Scene Config models', async () => {
      const modelTransform = {
        position: { x: 5, y: 6, z: 7 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 3, y: 3, z: 3 },
      }
      vi.mocked(mockLoad3d.getModelInfo!).mockReturnValue(modelTransform)

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      const addEventCalls = vi.mocked(mockLoad3d.addEventListener!).mock.calls
      const handler = addEventCalls.find(
        ([event]) => event === 'gizmoTransformChange',
      )![1] as (data: unknown) => void

      handler({
        position: { x: 5, y: 6, z: 7 },
        rotation: { x: 0.5, y: 0.6, z: 0.7 },
        scale: { x: 3, y: 3, z: 3 },
        enabled: true,
        mode: 'rotate',
      })
      await nextTick()

      expect(composable.sceneConfig.value.models).toEqual([modelTransform])
      const savedScene = mockNode.properties['Scene Config'] as {
        models: unknown[]
      }
      expect(savedScene.models).toEqual([modelTransform])
    })

    it('should reset gizmo config on model switch (not first load)', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')

      await composable.initializeLoad3d(containerRef)

      composable.handleToggleGizmo(true)
      composable.handleSetGizmoMode('rotate')

      const addEventCalls = vi.mocked(mockLoad3d.addEventListener!).mock.calls
      const loadingStartCall = addEventCalls.find(
        ([event]) => event === 'modelLoadingStart',
      )
      const loadingStartHandler = loadingStartCall![1] as () => void

      const loadingEndCall = addEventCalls.find(
        ([event]) => event === 'modelLoadingEnd',
      )
      const loadingEndHandler = loadingEndCall![1] as () => void
      loadingEndHandler()

      loadingStartHandler()

      expect(composable.modelConfig.value.gizmo).toEqual({
        enabled: false,
        mode: 'translate',
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      })
    })

    it('should not call gizmo methods when load3d is not initialized', () => {
      const composable = useLoad3d(mockNode)

      // These should not throw
      composable.handleToggleGizmo(true)
      composable.handleSetGizmoMode('rotate')
      composable.handleResetGizmoTransform()

      expect(mockLoad3d.setGizmoEnabled).not.toHaveBeenCalled()
      expect(mockLoad3d.setGizmoMode).not.toHaveBeenCalled()
      expect(mockLoad3d.resetGizmoTransform).not.toHaveBeenCalled()
    })
  })

  describe('handleFitToViewer', () => {
    it('persists post-fit position and scale into modelConfig.gizmo so reload reapplies the transform via applyGizmoConfigToLoad3d', async () => {
      const fitTransform = {
        position: { x: 0, y: -1.25, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 0.42, y: 0.42, z: 0.42 },
      }
      vi.mocked(mockLoad3d.getGizmoTransform!).mockReturnValue(fitTransform)

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      composable.handleFitToViewer()

      expect(mockLoad3d.fitToViewer).toHaveBeenCalledOnce()
      expect(composable.modelConfig.value.gizmo!.position).toEqual(
        fitTransform.position,
      )
      expect(composable.modelConfig.value.gizmo!.scale).toEqual(
        fitTransform.scale,
      )
      // Rotation is owned by upDirection — fit must not overwrite it.
      expect(composable.modelConfig.value.gizmo!.rotation).toEqual({
        x: 0,
        y: 0,
        z: 0,
      })
    })

    it('is a no-op when load3d is not initialized', () => {
      const composable = useLoad3d(mockNode)
      // No initializeLoad3d() call.
      composable.handleFitToViewer()
      expect(mockLoad3d.fitToViewer).not.toHaveBeenCalled()
    })

    it('does not throw when modelConfig.gizmo is missing', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      composable.modelConfig.value.gizmo = undefined

      expect(() => composable.handleFitToViewer()).not.toThrow()
      expect(mockLoad3d.fitToViewer).toHaveBeenCalledOnce()
      // Without a gizmo slot we silently skip persistence — getGizmoTransform
      // is not called because the early-return saves the read.
      expect(mockLoad3d.getGizmoTransform).not.toHaveBeenCalled()
    })
  })

  describe('modelReady event handler (thumbnail capture)', () => {
    beforeEach(() => {
      vi.mocked(fetch).mockImplementation(
        async () => new Response(new Blob(['x'], { type: 'image/png' })),
      )
    })

    async function getModelReadyHandler() {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      const addEventListenerCalls = vi.mocked(mockLoad3d.addEventListener!).mock
        .calls
      const call = addEventListenerCalls.find(
        ([event]) => event === 'modelReady',
      )
      return { composable, handler: call![1] as () => void }
    }

    it('registers a modelReady listener separate from modelLoadingEnd', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)

      const addEventListenerCalls = vi.mocked(mockLoad3d.addEventListener!).mock
        .calls
      const events = addEventListenerCalls.map(([event]) => event)
      expect(events).toContain('modelReady')
      expect(events).toContain('modelLoadingEnd')
      expect(composable).toBeDefined()
    })

    it('does not call captureThumbnail when asset preview is unsupported', async () => {
      const { isAssetPreviewSupported } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(false)

      const { handler } = await getModelReadyHandler()
      handler()
      await Promise.resolve()

      expect(mockLoad3d.captureThumbnail).not.toHaveBeenCalled()
    })

    it('captures thumbnail and persists it when asset preview is supported and a model_file widget has a value', async () => {
      const { isAssetPreviewSupported, persistThumbnail } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
        '',
        'cube.glb',
      ] as unknown as ReturnType<typeof Load3dUtils.splitFilePath>)

      const modelWidget = {
        name: 'model_file',
        value: 'cube.glb [output]',
      } as unknown as IWidget
      mockNode.widgets = [modelWidget]

      const { handler } = await getModelReadyHandler()
      handler()
      // Two awaits: one for captureThumbnail, one for fetch().blob() chain.
      await new Promise((r) => setTimeout(r, 0))

      expect(mockLoad3d.captureThumbnail).toHaveBeenCalledWith(256, 256)
      expect(persistThumbnail).toHaveBeenCalledWith(
        'cube.glb',
        expect.any(Blob),
      )
    })

    it('falls back to the last loaded model file when the node has no model widget', async () => {
      const { isAssetPreviewSupported, persistThumbnail } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
        '3d',
        'ComfyUI_00110.glb',
      ] as unknown as ReturnType<typeof Load3dUtils.splitFilePath>)
      mockNode.widgets = [
        { name: 'viewport_state', value: {} } as unknown as IWidget,
      ]
      mockNode.properties['Last Time Model File'] = '3d/ComfyUI_00110.glb'

      const { handler } = await getModelReadyHandler()
      handler()
      await new Promise((r) => setTimeout(r, 0))

      expect(Load3dUtils.splitFilePath).toHaveBeenCalledWith(
        '3d/ComfyUI_00110.glb',
      )
      expect(persistThumbnail).toHaveBeenCalledWith(
        'ComfyUI_00110.glb',
        expect.any(Blob),
      )
    })

    it('falls back to the last loaded model file when the model widget value is empty', async () => {
      const { isAssetPreviewSupported, persistThumbnail } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
        '3d',
        'ComfyUI_00110.glb',
      ] as unknown as ReturnType<typeof Load3dUtils.splitFilePath>)
      mockNode.widgets = [{ name: 'image', value: '' } as unknown as IWidget]
      mockNode.properties['Last Time Model File'] = '3d/ComfyUI_00110.glb'

      const { handler } = await getModelReadyHandler()
      handler()
      await new Promise((r) => setTimeout(r, 0))

      expect(persistThumbnail).toHaveBeenCalledWith(
        'ComfyUI_00110.glb',
        expect.any(Blob),
      )
    })

    it('skips thumbnail persistence for a temp preview', async () => {
      const { isAssetPreviewSupported, persistThumbnail } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      mockNode.widgets = [
        { name: 'model_file', value: 'preview.glb' } as unknown as IWidget,
      ]
      mockNode.properties['Last Time Model Folder'] = 'temp'

      const { handler } = await getModelReadyHandler()
      handler()

      expect(mockLoad3d.captureThumbnail).not.toHaveBeenCalled()
      await expect
        .poll(() => vi.mocked(persistThumbnail).mock.calls.length)
        .toBe(0)
    })

    it('persists the thumbnail of a model loaded from the output folder', async () => {
      const { isAssetPreviewSupported, persistThumbnail } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
        '3d',
        'saved.glb',
      ] as unknown as ReturnType<typeof Load3dUtils.splitFilePath>)
      mockNode.widgets = [
        { name: 'model_file', value: '3d/saved.glb' } as unknown as IWidget,
      ]
      mockNode.properties['Last Time Model Folder'] = 'output'

      const { handler } = await getModelReadyHandler()
      handler()

      expect(mockLoad3d.captureThumbnail).toHaveBeenCalledWith(256, 256)
      await vi.waitFor(() =>
        expect(persistThumbnail).toHaveBeenCalledWith(
          'saved.glb',
          expect.any(Blob),
        ),
      )
    })

    it('skips persistence when the model widget has no value', async () => {
      const { isAssetPreviewSupported, persistThumbnail } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      mockNode.widgets = [
        { name: 'model_file', value: '' } as unknown as IWidget,
      ]

      const { handler } = await getModelReadyHandler()
      handler()
      await new Promise((r) => setTimeout(r, 0))

      expect(mockLoad3d.captureThumbnail).not.toHaveBeenCalled()
      expect(persistThumbnail).not.toHaveBeenCalled()
    })

    it('swallows captureThumbnail rejections silently', async () => {
      const { isAssetPreviewSupported, persistThumbnail } =
        await import('@/platform/assets/utils/assetPreviewUtil')
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      vi.mocked(Load3dUtils.splitFilePath).mockReturnValue([
        '',
        'broken.glb',
      ] as unknown as ReturnType<typeof Load3dUtils.splitFilePath>)
      vi.mocked(mockLoad3d.captureThumbnail!).mockRejectedValue(
        new Error('webgl context lost'),
      )
      mockNode.widgets = [
        { name: 'model_file', value: 'broken.glb' } as unknown as IWidget,
      ]

      const { handler } = await getModelReadyHandler()
      expect(() => handler()).not.toThrow()
      await new Promise((r) => setTimeout(r, 0))
      expect(persistThumbnail).not.toHaveBeenCalled()
    })
  })

  describe('waitForLoad3d / onLoad3dReady', () => {
    it('fires waitForLoad3d callback when load3d initializes, then drops it', async () => {
      const composable = useLoad3d(mockNode)
      const cb = vi.fn()
      waitForLoad3d(mockNode, cb)
      expect(cb).not.toHaveBeenCalled()

      await composable.initializeLoad3d(document.createElement('div'))
      expect(cb).toHaveBeenCalledTimes(1)

      composable.cleanup()
      await composable.initializeLoad3d(document.createElement('div'))
      expect(cb).toHaveBeenCalledTimes(1)
    })

    it('fires onLoad3dReady callback on every (re-)initialization', async () => {
      const composable = useLoad3d(mockNode)
      const cb = vi.fn()
      onLoad3dReady(mockNode, cb)
      expect(cb).not.toHaveBeenCalled()

      await composable.initializeLoad3d(document.createElement('div'))
      expect(cb).toHaveBeenCalledTimes(1)

      composable.cleanup()
      await composable.initializeLoad3d(document.createElement('div'))
      expect(cb).toHaveBeenCalledTimes(2)

      composable.cleanup()
      await composable.initializeLoad3d(document.createElement('div'))
      expect(cb).toHaveBeenCalledTimes(3)
    })

    it('fires onLoad3dReady synchronously when load3d already exists', async () => {
      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))

      const cb = vi.fn()
      onLoad3dReady(mockNode, cb)
      expect(cb).toHaveBeenCalledTimes(1)
    })

    it('clears persistent callbacks when the node is removed', async () => {
      const composable = useLoad3d(mockNode)
      const cb = vi.fn()
      onLoad3dReady(mockNode, cb)
      await composable.initializeLoad3d(document.createElement('div'))
      expect(cb).toHaveBeenCalledTimes(1)

      if (mockNode.onRemoved) mockNode.onRemoved()

      composable.cleanup()
      await composable.initializeLoad3d(document.createElement('div'))
      expect(cb).toHaveBeenCalledTimes(1)
    })

    it('isolates a throwing callback so subsequent callbacks and event wiring still run', async () => {
      const composable = useLoad3d(mockNode)
      const throwing = vi.fn(() => {
        throw new Error('boom')
      })
      const after = vi.fn()
      waitForLoad3d(mockNode, throwing)
      onLoad3dReady(mockNode, after)

      await composable.initializeLoad3d(document.createElement('div'))

      expect(throwing).toHaveBeenCalledTimes(1)
      expect(after).toHaveBeenCalledTimes(1)
      expect(mockLoad3d.addEventListener).toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
      expect(console.error).toHaveBeenCalledWith(
        'Load3d ready callback failed:',
        expect.any(Error),
      )
    })

    it('isolates a throwing callback in the synchronous already-mounted path', async () => {
      const composable = useLoad3d(mockNode)
      await composable.initializeLoad3d(document.createElement('div'))

      const throwing = vi.fn(() => {
        throw new Error('boom')
      })

      expect(() => waitForLoad3d(mockNode, throwing)).not.toThrow()
      expect(() => onLoad3dReady(mockNode, throwing)).not.toThrow()
      expect(throwing).toHaveBeenCalledTimes(2)
    })

    it('cleans up callback maps when the node is removed before initializeLoad3d runs', async () => {
      const leakedWait = vi.fn()
      const leakedReady = vi.fn()

      const composable = useLoad3d(mockNode)
      waitForLoad3d(mockNode, leakedWait)
      onLoad3dReady(mockNode, leakedReady)

      if (mockNode.onRemoved) mockNode.onRemoved()

      await composable.initializeLoad3d(document.createElement('div'))

      expect(leakedWait).not.toHaveBeenCalled()
      expect(leakedReady).not.toHaveBeenCalled()
    })

    it('chains the onRemoved cleanup only once per node', () => {
      const originalOnRemoved = vi.fn()
      mockNode.onRemoved = originalOnRemoved

      waitForLoad3d(mockNode, vi.fn())
      onLoad3dReady(mockNode, vi.fn())
      onLoad3dReady(mockNode, vi.fn())

      mockNode.onRemoved()

      expect(originalOnRemoved).toHaveBeenCalledTimes(1)
    })
  })

  describe('scene dirty tracking', () => {
    const fakeCache = {
      image: 'threed/scene-1.png [temp]',
      mask: 'threed/scene_mask-1.png [temp]',
      normal: 'threed/scene_normal-1.png [temp]',
      camera_info: null,
      recording: '',
      model_3d_info: [],
    }

    it('treats an unseen node as dirty by default', () => {
      const fresh = createMockLGraphNode({ properties: {} })
      expect(isLoad3dSceneDirty(fresh)).toBe(true)
    })

    it('markLoad3dSceneDirty sets the node dirty', () => {
      const fresh = createMockLGraphNode({ properties: {} })
      setLoad3dOutputCache(fresh, fakeCache)
      expect(isLoad3dSceneDirty(fresh)).toBe(false)

      markLoad3dSceneDirty(fresh)
      expect(isLoad3dSceneDirty(fresh)).toBe(true)
    })

    it('setLoad3dOutputCache stores the output and clears dirty', () => {
      const fresh = createMockLGraphNode({ properties: {} })
      setLoad3dOutputCache(fresh, fakeCache)

      expect(getLoad3dOutputCache(fresh)).toBe(fakeCache)
      expect(isLoad3dSceneDirty(fresh)).toBe(false)
    })

    it('two nodes keep independent dirty state', () => {
      const a = createMockLGraphNode({ properties: {} })
      const b = createMockLGraphNode({ properties: {} })

      setLoad3dOutputCache(a, fakeCache)
      expect(isLoad3dSceneDirty(a)).toBe(false)
      expect(isLoad3dSceneDirty(b)).toBe(true)

      markLoad3dSceneDirty(a)
      expect(isLoad3dSceneDirty(a)).toBe(true)
      expect(isLoad3dSceneDirty(b)).toBe(true)
    })

    it('setLoad3dOutputCache rejects a stale scene revision and keeps the node dirty', () => {
      const fresh = createMockLGraphNode({ properties: {} })
      const capturedRevision = getLoad3dSceneRevision(fresh)

      markLoad3dSceneDirty(fresh)
      expect(getLoad3dSceneRevision(fresh)).toBe(capturedRevision + 1)

      expect(setLoad3dOutputCache(fresh, fakeCache, capturedRevision)).toBe(
        false,
      )
      expect(getLoad3dOutputCache(fresh)).toBeUndefined()
      expect(isLoad3dSceneDirty(fresh)).toBe(true)

      expect(
        setLoad3dOutputCache(fresh, fakeCache, getLoad3dSceneRevision(fresh)),
      ).toBe(true)
      expect(getLoad3dOutputCache(fresh)).toBe(fakeCache)
      expect(isLoad3dSceneDirty(fresh)).toBe(false)
    })

    it('markLoad3dSceneDirty on null is a no-op', () => {
      expect(() => markLoad3dSceneDirty(null)).not.toThrow()
    })

    it('sceneConfig changes flip the node dirty', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      setLoad3dOutputCache(mockNode, fakeCache)
      expect(isLoad3dSceneDirty(mockNode)).toBe(false)

      composable.sceneConfig.value.backgroundColor = '#ffffff'
      await nextTick()

      expect(isLoad3dSceneDirty(mockNode)).toBe(true)
    })

    it('cameraChanged event marks the node dirty', async () => {
      let cameraChangedHandler: ((state: unknown) => void) | undefined
      vi.mocked(mockLoad3d.addEventListener!).mockImplementation(
        (event: string, handler: unknown) => {
          if (event === 'cameraChanged') {
            cameraChangedHandler = handler as (state: unknown) => void
          }
        },
      )

      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      setLoad3dOutputCache(mockNode, fakeCache)
      expect(isLoad3dSceneDirty(mockNode)).toBe(false)

      cameraChangedHandler!({ position: { x: 1, y: 2, z: 3 } })

      expect(isLoad3dSceneDirty(mockNode)).toBe(true)
    })

    it('handleStopRecording marks dirty when a recording was produced', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      setLoad3dOutputCache(mockNode, fakeCache)

      vi.mocked(mockLoad3d.getRecordingDuration!).mockReturnValue(5)
      composable.handleStopRecording()

      expect(isLoad3dSceneDirty(mockNode)).toBe(true)
    })

    it('handleStopRecording leaves dirty alone when no recording was produced', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      setLoad3dOutputCache(mockNode, fakeCache)

      vi.mocked(mockLoad3d.getRecordingDuration!).mockReturnValue(0)
      composable.handleStopRecording()

      expect(isLoad3dSceneDirty(mockNode)).toBe(false)
    })

    it('handleClearRecording marks dirty', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      setLoad3dOutputCache(mockNode, fakeCache)
      composable.handleClearRecording()

      expect(isLoad3dSceneDirty(mockNode)).toBe(true)
    })

    it('handleStartRecording marks dirty so an in-progress recording forces a re-capture', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      setLoad3dOutputCache(mockNode, fakeCache)
      expect(isLoad3dSceneDirty(mockNode)).toBe(false)

      await composable.handleStartRecording()

      expect(mockLoad3d.startRecording).toHaveBeenCalledTimes(1)
      expect(isLoad3dSceneDirty(mockNode)).toBe(true)
    })

    it('handleCenterCameraOnModel marks dirty', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      setLoad3dOutputCache(mockNode, fakeCache)
      expect(isLoad3dSceneDirty(mockNode)).toBe(false)

      composable.handleCenterCameraOnModel()

      expect(mockLoad3d.centerCameraOnModel).toHaveBeenCalledTimes(1)
      expect(isLoad3dSceneDirty(mockNode)).toBe(true)
    })

    it('handleSeek marks dirty when the animation has a duration', async () => {
      const composable = useLoad3d(mockNode)
      const containerRef = document.createElement('div')
      await composable.initializeLoad3d(containerRef)
      await nextTick()

      const calls = vi.mocked(mockLoad3d.addEventListener!).mock.calls
      const match = calls.find(([event]) => event === 'animationProgressChange')
      const animationProgressHandler = match![1] as (d: {
        progress: number
        currentTime: number
        duration: number
      }) => void

      animationProgressHandler({ progress: 0, currentTime: 0, duration: 10 })
      setLoad3dOutputCache(mockNode, fakeCache)

      composable.handleSeek(50)

      expect(isLoad3dSceneDirty(mockNode)).toBe(true)
    })
  })
})
