import { fromAny } from '@total-typescript/shoehorn'
import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Viewport3dDeps } from './Viewport3d'
import { Viewport3d } from './Viewport3d'

type CameraStub = {
  toggleCamera: ReturnType<typeof vi.fn>
  setupForModel: ReturnType<typeof vi.fn>
  reset: ReturnType<typeof vi.fn>
  getCameraState: ReturnType<typeof vi.fn>
  setCameraState: ReturnType<typeof vi.fn>
  setFOV: ReturnType<typeof vi.fn>
  getCurrentCameraType: ReturnType<typeof vi.fn>
  handleResize: ReturnType<typeof vi.fn>
  updateAspectRatio: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
  setUseCustomUp: ReturnType<typeof vi.fn>
  activeCamera: THREE.Camera
}

type SceneStub = {
  captureScene: ReturnType<typeof vi.fn>
  setBackgroundColor: ReturnType<typeof vi.fn>
  setBackgroundImage: ReturnType<typeof vi.fn>
  removeBackgroundImage: ReturnType<typeof vi.fn>
  toggleGrid: ReturnType<typeof vi.fn>
  setBackgroundRenderMode: ReturnType<typeof vi.fn>
  handleResize: ReturnType<typeof vi.fn>
  renderBackground: ReturnType<typeof vi.fn>
  hasSplats: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
  updateBackgroundSize: ReturnType<typeof vi.fn>
  backgroundTexture: unknown
  backgroundMesh: unknown
  scene: THREE.Scene
}

function makeViewportInstance() {
  const cameraManager: CameraStub = {
    toggleCamera: vi.fn(),
    setupForModel: vi.fn(),
    reset: vi.fn(),
    getCameraState: vi.fn(() => ({
      position: new THREE.Vector3(),
      target: new THREE.Vector3(),
      zoom: 1,
      cameraType: 'perspective' as const,
    })),
    setCameraState: vi.fn(),
    setFOV: vi.fn(),
    getCurrentCameraType: vi.fn(() => 'perspective' as const),
    handleResize: vi.fn(),
    updateAspectRatio: vi.fn(),
    dispose: vi.fn(),
    setUseCustomUp: vi.fn(),
    activeCamera: new THREE.PerspectiveCamera(),
  }
  const sceneManager: SceneStub = {
    captureScene: vi.fn(),
    setBackgroundColor: vi.fn(),
    setBackgroundImage: vi.fn().mockResolvedValue(undefined),
    removeBackgroundImage: vi.fn(),
    toggleGrid: vi.fn(),
    setBackgroundRenderMode: vi.fn(),
    handleResize: vi.fn(),
    renderBackground: vi.fn(),
    hasSplats: vi.fn(() => false),
    dispose: vi.fn(),
    updateBackgroundSize: vi.fn(),
    backgroundTexture: null,
    backgroundMesh: null,
    scene: new THREE.Scene(),
  }
  const controlsManager = {
    updateCamera: vi.fn(),
    update: vi.fn(),
    dispose: vi.fn(),
    reset: vi.fn(),
    detach: vi.fn(),
    attach: vi.fn(),
  }
  const lightingManager = {
    setLightIntensity: vi.fn(),
    dispose: vi.fn(),
  }
  const viewHelperManager = {
    recreateViewHelper: vi.fn(),
    update: vi.fn(),
    visibleViewHelper: vi.fn(),
    viewHelper: { render: vi.fn() },
    dispose: vi.fn(),
  }
  const eventManager = {
    emitEvent: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }

  const viewport = Object.create(Viewport3d.prototype) as Viewport3d
  Object.assign(viewport, {
    cameraManager,
    sceneManager,
    controlsManager,
    lightingManager,
    viewHelperManager,
    eventManager,
    forceRender: vi.fn(),
    handleResize: vi.fn(),
  })

  return {
    viewport,
    cameraManager,
    sceneManager,
    controlsManager,
    lightingManager,
    viewHelperManager,
    eventManager,
    forceRender: viewport.forceRender as ReturnType<typeof vi.fn>,
  }
}

describe('Viewport3d', () => {
  let ctx: ReturnType<typeof makeViewportInstance>

  beforeEach(() => {
    ctx = makeViewportInstance()
  })

  describe('camera delegation (model-independent)', () => {
    it('toggleCamera updates controls and recreates view helper without touching model state', () => {
      ctx.viewport.toggleCamera('orthographic')

      expect(ctx.cameraManager.toggleCamera).toHaveBeenCalledWith(
        'orthographic',
      )
      expect(ctx.controlsManager.updateCamera).toHaveBeenCalledWith(
        ctx.cameraManager.activeCamera,
      )
      expect(ctx.viewHelperManager.recreateViewHelper).toHaveBeenCalledOnce()
    })
  })

  describe('isActive (no model concerns)', () => {
    it('returns false when no mouse activity is present', () => {
      Object.assign(ctx.viewport, {
        STATUS_MOUSE_ON_NODE: false,
        STATUS_MOUSE_ON_SCENE: false,
        STATUS_MOUSE_ON_VIEWER: false,
        INITIAL_RENDER_DONE: true,
      })
      expect(ctx.viewport.isActive()).toBe(false)
    })

    it('is active from mouse presence alone — recording and animation are Load3d concerns', () => {
      Object.assign(ctx.viewport, {
        STATUS_MOUSE_ON_NODE: false,
        STATUS_MOUSE_ON_SCENE: true,
        STATUS_MOUSE_ON_VIEWER: false,
        INITIAL_RENDER_DONE: true,
      })
      expect(ctx.viewport.isActive()).toBe(true)
    })
  })

  describe('manager accessors', () => {
    it('exposes managers through both fields and getters', () => {
      expect(ctx.viewport.cameraManager).toBe(ctx.cameraManager)
      expect(ctx.viewport.getCameraManager()).toBe(ctx.cameraManager)
      expect(ctx.viewport.sceneManager).toBe(ctx.sceneManager)
      expect(ctx.viewport.getSceneManager()).toBe(ctx.sceneManager)
      expect(ctx.viewport.controlsManager).toBe(ctx.controlsManager)
      expect(ctx.viewport.getControlsManager()).toBe(ctx.controlsManager)
      expect(ctx.viewport.lightingManager).toBe(ctx.lightingManager)
      expect(ctx.viewport.getLightingManager()).toBe(ctx.lightingManager)
      expect(ctx.viewport.viewHelperManager).toBe(ctx.viewHelperManager)
      expect(ctx.viewport.getViewHelperManager()).toBe(ctx.viewHelperManager)
      expect(ctx.viewport.eventManager).toBe(ctx.eventManager)
      expect(ctx.viewport.getEventManager()).toBe(ctx.eventManager)
    })
  })

  describe('POV swap (setExternalActiveCamera)', () => {
    it('getRenderCamera returns the orbit camera when no external camera is set', () => {
      expect(ctx.viewport.getRenderCamera()).toBe(
        ctx.cameraManager.activeCamera,
      )
    })

    it('getRenderCamera returns the external camera once installed', () => {
      const subjectCamera = new THREE.PerspectiveCamera()
      ctx.viewport.setExternalActiveCamera(subjectCamera)

      expect(ctx.viewport.getRenderCamera()).toBe(subjectCamera)
    })

    it('installing an external camera detaches controls and hides the view helper', () => {
      const subjectCamera = new THREE.PerspectiveCamera()
      ctx.viewport.setExternalActiveCamera(subjectCamera)

      expect(ctx.controlsManager.detach).toHaveBeenCalledOnce()
      expect(ctx.viewHelperManager.visibleViewHelper).toHaveBeenCalledWith(
        false,
      )
      expect(ctx.forceRender).toHaveBeenCalled()
    })

    it('clearing the external camera re-attaches controls and shows the view helper', () => {
      const subjectCamera = new THREE.PerspectiveCamera()
      ctx.viewport.setExternalActiveCamera(subjectCamera)
      ctx.controlsManager.detach.mockClear()
      ctx.controlsManager.attach.mockClear()
      ctx.viewHelperManager.visibleViewHelper.mockClear()

      ctx.viewport.setExternalActiveCamera(null)

      expect(ctx.controlsManager.attach).toHaveBeenCalledOnce()
      expect(ctx.viewHelperManager.visibleViewHelper).toHaveBeenCalledWith(true)
      expect(ctx.viewport.getRenderCamera()).toBe(
        ctx.cameraManager.activeCamera,
      )
    })

    it('setting the same external camera twice is a no-op', () => {
      const subjectCamera = new THREE.PerspectiveCamera()
      ctx.viewport.setExternalActiveCamera(subjectCamera)
      ctx.controlsManager.detach.mockClear()

      ctx.viewport.setExternalActiveCamera(subjectCamera)

      expect(ctx.controlsManager.detach).not.toHaveBeenCalled()
    })
  })

  describe('overlay', () => {
    function makeOverlay() {
      return {
        attach: vi.fn(),
        detach: vi.fn(),
        update: vi.fn(),
        onActiveCameraChange: vi.fn(),
        dispose: vi.fn(),
      }
    }

    it('setOverlay attaches to the scene and notifies of the current render camera', () => {
      const overlay = makeOverlay()
      ctx.viewport.setOverlay(overlay)

      expect(overlay.attach).toHaveBeenCalledWith(ctx.sceneManager.scene)
      expect(overlay.onActiveCameraChange).toHaveBeenCalledWith(
        ctx.cameraManager.activeCamera,
      )
    })

    it('replacing an overlay detaches and disposes the prior one', () => {
      const first = makeOverlay()
      const second = makeOverlay()
      ctx.viewport.setOverlay(first)
      ctx.viewport.setOverlay(second)

      expect(first.detach).toHaveBeenCalledOnce()
      expect(first.dispose).toHaveBeenCalledOnce()
      expect(second.attach).toHaveBeenCalledWith(ctx.sceneManager.scene)
    })

    it('tickPerFrame forwards delta to the overlay before view-helper/controls update', () => {
      const overlay = makeOverlay()
      ctx.viewport.setOverlay(overlay)

      const tick = fromAny<
        {
          tickPerFrame(delta: number): void
        },
        unknown
      >(ctx.viewport).tickPerFrame.bind(ctx.viewport)
      tick(0.016)

      expect(overlay.update).toHaveBeenCalledWith(0.016)
      expect(ctx.viewHelperManager.update).toHaveBeenCalledWith(0.016)
      expect(ctx.controlsManager.update).toHaveBeenCalledOnce()
    })

    it('toggleCamera notifies the overlay with the new orbit camera (when no POV)', () => {
      const overlay = makeOverlay()
      ctx.viewport.setOverlay(overlay)
      overlay.onActiveCameraChange.mockClear()

      ctx.viewport.toggleCamera('orthographic')

      expect(overlay.onActiveCameraChange).toHaveBeenCalledWith(
        ctx.cameraManager.activeCamera,
      )
    })

    it('toggleCamera does NOT notify the overlay while a POV camera is active', () => {
      const overlay = makeOverlay()
      const subjectCamera = new THREE.PerspectiveCamera()
      ctx.viewport.setOverlay(overlay)
      ctx.viewport.setExternalActiveCamera(subjectCamera)
      overlay.onActiveCameraChange.mockClear()

      ctx.viewport.toggleCamera('orthographic')

      expect(overlay.onActiveCameraChange).not.toHaveBeenCalled()
    })

    it('setExternalActiveCamera notifies the overlay with the new render camera', () => {
      const overlay = makeOverlay()
      const subjectCamera = new THREE.PerspectiveCamera()
      ctx.viewport.setOverlay(overlay)
      overlay.onActiveCameraChange.mockClear()

      ctx.viewport.setExternalActiveCamera(subjectCamera)

      expect(overlay.onActiveCameraChange).toHaveBeenCalledWith(subjectCamera)
    })
  })

  describe('applyTargetSize guards', () => {
    function applyTargetSize(width: number, height: number): void {
      fromAny<
        {
          applyTargetSize(w: number, h: number): void
        },
        unknown
      >(ctx.viewport).applyTargetSize(width, height)
    }

    beforeEach(() => {
      Object.assign(ctx.viewport, {
        targetWidth: 0,
        targetHeight: 0,
        targetAspectRatio: 1,
      })
    })

    it('writes width / height / aspect when both inputs are positive finite', () => {
      applyTargetSize(800, 400)

      expect(ctx.viewport.targetWidth).toBe(800)
      expect(ctx.viewport.targetHeight).toBe(400)
      expect(ctx.viewport.targetAspectRatio).toBe(2)
    })

    it.for([
      ['zero width', 0, 100],
      ['zero height', 100, 0],
      ['negative width', -100, 100],
      ['negative height', 100, -100],
      ['NaN width', Number.NaN, 100],
      ['Infinity height', 100, Number.POSITIVE_INFINITY],
    ] as const)('rejects %s without touching prior state', ([, w, h]) => {
      Object.assign(ctx.viewport, {
        targetWidth: 800,
        targetHeight: 400,
        targetAspectRatio: 2,
      })

      applyTargetSize(w, h)

      expect(ctx.viewport.targetWidth).toBe(800)
      expect(ctx.viewport.targetHeight).toBe(400)
      expect(ctx.viewport.targetAspectRatio).toBe(2)
    })

    it('setTargetSize routes through the guard', () => {
      Object.assign(ctx.viewport, {
        targetWidth: 800,
        targetHeight: 400,
        targetAspectRatio: 2,
      })

      ctx.viewport.setTargetSize(0, 0)

      expect(ctx.viewport.targetAspectRatio).toBe(2)
    })
  })

  describe('clientPointToNdc', () => {
    function installCanvas(rect: {
      left: number
      top: number
      width: number
      height: number
    }) {
      const canvas = document.createElement('canvas')
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        ...rect,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
      })
      Object.assign(ctx.viewport, { view: { canvas } })
    }

    beforeEach(() => {
      Object.assign(ctx.viewport, {
        targetWidth: 100,
        targetHeight: 100,
        targetAspectRatio: 1,
        isViewerMode: false,
      })
    })

    it('normalizes client coordinates against the canvas rect before letterbox mapping', () => {
      installCanvas({ left: 100, top: 50, width: 400, height: 200 })

      expect(ctx.viewport.clientPointToNdc(300, 150)).toEqual({
        x: expect.closeTo(0),
        y: expect.closeTo(0),
        inside: true,
      })
      expect(ctx.viewport.clientPointToNdc(150, 150)).toEqual({
        x: expect.closeTo(-1.5),
        y: expect.closeTo(0),
        inside: false,
      })
    })

    it('returns null when the canvas has no layout size', () => {
      installCanvas({ left: 0, top: 0, width: 0, height: 0 })

      expect(ctx.viewport.clientPointToNdc(10, 10)).toBeNull()
    })

    it('maps the full canvas when no aspect ratio is maintained', () => {
      installCanvas({ left: 100, top: 50, width: 400, height: 200 })
      Object.assign(ctx.viewport, { targetWidth: 0, targetHeight: 0 })

      expect(ctx.viewport.clientPointToNdc(100, 50)).toEqual({
        x: expect.closeTo(-1),
        y: expect.closeTo(1),
        inside: true,
      })
    })
  })

  describe('letterbox dimmer lifecycle', () => {
    type DimmerInternals = {
      dimLetterboxBars(
        bars: { x: number; y: number; width: number; height: number }[],
      ): void
      disposeManagers(): void
      letterboxDimmer: {
        scene: THREE.Scene
        camera: THREE.OrthographicCamera
        geometry: THREE.PlaneGeometry
        material: THREE.MeshBasicMaterial
      } | null
    }

    it('does not create the dim overlay when there are no letterbox bars', () => {
      const render = vi.fn()
      Object.assign(ctx.viewport, {
        view: {
          setViewport: vi.fn(),
          setScissor: vi.fn(),
          renderer: { render },
        },
      })
      const internals = fromAny<DimmerInternals, unknown>(ctx.viewport)

      internals.dimLetterboxBars([])

      expect(render).not.toHaveBeenCalled()
      expect(internals.letterboxDimmer ?? null).toBeNull()
    })

    it('renders each bar with a lazily created dim overlay', () => {
      const setViewport = vi.fn()
      const setScissor = vi.fn()
      const render = vi.fn()
      Object.assign(ctx.viewport, {
        view: { setViewport, setScissor, renderer: { render } },
      })
      const internals = fromAny<DimmerInternals, unknown>(ctx.viewport)

      internals.dimLetterboxBars([
        { x: 0, y: 0, width: 100, height: 20 },
        { x: 0, y: 80, width: 100, height: 20 },
      ])

      const dimmer = internals.letterboxDimmer
      expect(dimmer).not.toBeNull()
      expect(setViewport).toHaveBeenNthCalledWith(1, 0, 0, 100, 20)
      expect(setViewport).toHaveBeenNthCalledWith(2, 0, 80, 100, 20)
      expect(render).toHaveBeenCalledTimes(2)
      expect(render).toHaveBeenCalledWith(dimmer!.scene, dimmer!.camera)
    })

    it('disposeManagers disposes the dim overlay resources', () => {
      Object.assign(ctx.viewport, {
        view: {
          setViewport: vi.fn(),
          setScissor: vi.fn(),
          renderer: { render: vi.fn() },
        },
      })
      const internals = fromAny<DimmerInternals, unknown>(ctx.viewport)

      internals.dimLetterboxBars([{ x: 0, y: 0, width: 100, height: 20 }])
      const dimmer = internals.letterboxDimmer!
      const geometryDispose = vi.spyOn(dimmer.geometry, 'dispose')
      const materialDispose = vi.spyOn(dimmer.material, 'dispose')

      internals.disposeManagers()

      expect(geometryDispose).toHaveBeenCalledOnce()
      expect(materialDispose).toHaveBeenCalledOnce()
      expect(internals.letterboxDimmer).toBeNull()
    })
  })

  describe('start / remove lifecycle', () => {
    beforeEach(() => {
      Object.assign(ctx.viewport, {
        hasStarted: false,
        initialRenderTimer: null,
        startAnimation: vi.fn(),
        renderLoop: { stop: vi.fn() },
        disposeContextMenuGuard: null,
        view: {
          canvas: document.createElement('canvas'),
          dispose: vi.fn(),
        },
        disposeManagers: vi.fn(),
      })
    })

    it('start schedules a deferred forceRender and remove clears it before the timer fires', () => {
      ctx.viewport.start()
      ctx.forceRender.mockClear()

      ctx.viewport.remove()
      vi.advanceTimersByTime(500)

      expect(ctx.forceRender).not.toHaveBeenCalled()
    })

    it('the deferred forceRender does fire when remove is not called', () => {
      ctx.viewport.start()
      ctx.forceRender.mockClear()

      vi.advanceTimersByTime(100)

      expect(ctx.forceRender).toHaveBeenCalledOnce()
    })
  })

  describe('frame timing (constructed instance)', () => {
    function makeConstructedViewport(hasSplats = false) {
      const renderer = {
        setClearColor: vi.fn(),
        clear: vi.fn(),
        render: vi.fn(),
        state: { reset: vi.fn() },
      }
      const view = {
        canvas: document.createElement('canvas'),
        renderer,
        setViewport: vi.fn(),
        setScissor: vi.fn(),
        setScissorTest: vi.fn(),
        width: 800,
        height: 600,
        state: { clearColor: new THREE.Color(0x000000), clearAlpha: 0 },
        observeResize: vi.fn(),
        beginRender: vi.fn(),
        blit: vi.fn(),
        setSize: vi.fn(),
        dispose: vi.fn(),
      }
      const controlsManager = { init: vi.fn(), update: vi.fn() }
      const viewHelperManager = {
        createViewHelper: vi.fn(),
        init: vi.fn(),
        update: vi.fn<(delta: number) => void>(),
        render: vi.fn(),
      }
      const deps = fromAny<Viewport3dDeps, unknown>({
        view,
        eventManager: {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          emitEvent: vi.fn(),
        },
        sceneManager: {
          init: vi.fn(),
          scene: new THREE.Scene(),
          renderBackground: vi.fn(),
          hasSplats: () => hasSplats,
        },
        cameraManager: {
          init: vi.fn(),
          activeCamera: new THREE.PerspectiveCamera(),
        },
        controlsManager,
        lightingManager: { init: vi.fn() },
        viewHelperManager,
      })

      const viewport = new Viewport3d(document.createElement('div'), deps)
      return { viewport, view, renderer, controlsManager, viewHelperManager }
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance'] })
    })

    it('forceRender feeds elapsed time between frames to per-frame updates and renders the view', () => {
      const { viewport, view, renderer, controlsManager, viewHelperManager } =
        makeConstructedViewport()

      viewport.forceRender()
      vi.advanceTimersByTime(100)
      viewport.forceRender()

      const deltas = viewHelperManager.update.mock.calls.map(([delta]) => delta)
      expect(deltas).toHaveLength(2)
      expect(deltas[1]).toBeCloseTo(0.1)

      expect(controlsManager.update).toHaveBeenCalledTimes(2)
      expect(view.beginRender).toHaveBeenCalledTimes(2)
      expect(renderer.render).toHaveBeenCalledTimes(2)
      expect(view.blit).toHaveBeenCalledTimes(2)
      expect(viewport.INITIAL_RENDER_DONE).toBe(true)
    })

    it.for([false, true])(
      'renders with high precision only when the scene has splats (%s)',
      (hasSplats) => {
        const { viewport, view } = makeConstructedViewport(hasSplats)

        viewport.forceRender()

        expect(view.beginRender).toHaveBeenCalledWith(hasSplats)
      },
    )

    it('resyncs the shared GL state before every frame so texture uploads keep flipY', () => {
      const { viewport, renderer } = makeConstructedViewport()

      viewport.forceRender()

      expect(renderer.state.reset).toHaveBeenCalledOnce()
      expect(renderer.state.reset.mock.invocationCallOrder[0]).toBeLessThan(
        renderer.render.mock.invocationCallOrder[0],
      )
    })
  })

  describe('render callback dispatch', () => {
    interface CallbackAccess {
      preRenderCallbacks: Array<() => void>
      postRenderCallbacks: Array<() => void>
      addPreRenderCallback(cb: () => void): () => void
      addPostRenderCallback(cb: () => void): () => void
      runPreRenderCallbacks(): void
      runPostRenderCallbacks(): void
    }

    it('does not skip siblings when a post-render callback disposes itself', () => {
      const vp = fromAny<CallbackAccess, unknown>(ctx.viewport)
      vp.postRenderCallbacks = []
      const calls: string[] = []

      const disposeA = vp.addPostRenderCallback(() => {
        calls.push('a')
        disposeA()
      })
      vp.addPostRenderCallback(() => calls.push('b'))

      vp.runPostRenderCallbacks()

      expect(calls).toEqual(['a', 'b'])
    })

    it('runs pre-render callbacks and stops after disposal', () => {
      const vp = fromAny<CallbackAccess, unknown>(ctx.viewport)
      vp.preRenderCallbacks = []
      const cb = vi.fn()

      const dispose = vp.addPreRenderCallback(cb)
      vp.runPreRenderCallbacks()
      dispose()
      vp.runPreRenderCallbacks()

      expect(cb).toHaveBeenCalledOnce()
    })

    it('scopes each disposer to its own registration of the same callback', () => {
      const vp = fromAny<CallbackAccess, unknown>(ctx.viewport)
      vp.postRenderCallbacks = []
      const cb = vi.fn()

      const disposeA = vp.addPostRenderCallback(cb)
      vp.addPostRenderCallback(cb)
      disposeA()
      disposeA()
      vp.runPostRenderCallbacks()

      expect(cb).toHaveBeenCalledOnce()
    })

    it('dispatches pre -> main scene -> post within a render cycle', () => {
      const order: string[] = []
      Object.assign(ctx.viewport, {
        view: {
          setScissorTest: vi.fn(),
          renderer: { state: { reset: vi.fn() } },
          beginRender: () => order.push('begin'),
          blit: vi.fn(),
        },
        renderMainScene: () => order.push('main'),
        viewHelperManager: { render: vi.fn() },
      })
      const vp = fromAny<
        CallbackAccess & {
          renderView(): void
        },
        unknown
      >(ctx.viewport)
      vp.preRenderCallbacks = []
      vp.postRenderCallbacks = []
      vp.addPreRenderCallback(() => order.push('pre'))
      vp.addPostRenderCallback(() => order.push('post'))

      vp.renderView()

      expect(order).toEqual(['begin', 'pre', 'main', 'post'])
    })
  })

  describe('setUseCustomUp', () => {
    it('delegates to the camera manager and forces a render', () => {
      ctx.viewport.setUseCustomUp(true)

      expect(ctx.cameraManager.setUseCustomUp).toHaveBeenCalledWith(true)
      expect(ctx.forceRender).toHaveBeenCalled()
    })
  })
})
