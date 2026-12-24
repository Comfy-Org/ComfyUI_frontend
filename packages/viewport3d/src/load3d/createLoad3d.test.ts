import { fromPartial } from '@total-typescript/shoehorn'
import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createLoad3d } from './createLoad3d'
import type { Load3dHost } from './interfaces'
import { DEFAULT_MODEL_CAPABILITIES } from './ModelAdapter'
import type { ModelAdapter, ModelAdapterCapabilities } from './ModelAdapter'
const { rendererCtor, instances } = vi.hoisted(() => ({
  rendererCtor: vi.fn(),
  instances: [] as FakeLoad3d[],
}))

vi.mock(import('three'), { spy: true })

beforeEach(() => {
  instances.length = 0
  function MockWebGLRenderer(opts: unknown) {
    rendererCtor(opts)
    return {
      domElement: document.createElement('canvas'),
      autoClear: false,
      outputColorSpace: '',
      setSize() {},
      setPixelRatio() {},
      setClearColor() {},
      getSize(target: { set(x: number, y: number): unknown }) {
        target.set(300, 300)
        return target
      },
      forceContextLoss() {},
      dispose() {},
    }
  }
  vi.spyOn(THREE, 'WebGLRenderer').mockImplementation(MockWebGLRenderer)
})

vi.mock<unknown>(import('./SceneManager'), () => ({
  SceneManager: class {
    scene = { __scene: true }
  },
}))

vi.mock<unknown>(import('./CameraManager'), () => ({
  CameraManager: class {
    activeCamera = { __camera: true }
    setControls = vi.fn()
    setupForModel = vi.fn()
  },
}))

vi.mock<unknown>(import('./ControlsManager'), () => ({
  ControlsManager: class {
    controls = { __controls: true }
  },
}))

vi.mock<unknown>(import('./LightingManager'), () => ({
  LightingManager: class {},
}))

vi.mock<unknown>(import('./HDRIManager'), () => ({
  HDRIManager: class {},
}))

vi.mock<unknown>(import('./ViewHelperManager'), () => ({
  ViewHelperManager: class {},
}))

vi.mock<unknown>(import('./SceneModelManager'), () => ({
  SceneModelManager: class {
    getCurrentCapabilities: () => unknown
    getBoundsFromAdapter: (model: unknown) => unknown
    disposeModelViaAdapter: (model: unknown) => unknown
    getDefaultCameraPose: () => unknown
    constructor(
      _scene: unknown,
      _renderer: unknown,
      _eventManager: unknown,
      _getActiveCamera: unknown,
      _setupCamera: unknown,
      _setupGizmo: unknown,
      getCurrentCapabilities: () => unknown,
      getBoundsFromAdapter: (model: unknown) => unknown,
      disposeModelViaAdapter: (model: unknown) => unknown,
      getDefaultCameraPose: () => unknown,
    ) {
      this.getCurrentCapabilities = getCurrentCapabilities
      this.getBoundsFromAdapter = getBoundsFromAdapter
      this.disposeModelViaAdapter = disposeModelViaAdapter
      this.getDefaultCameraPose = getDefaultCameraPose
    }
  },
}))

vi.mock<unknown>(import('./LoaderManager'), () => ({
  LoaderManager: class {
    adapterRefArg: unknown
    constructor(
      _modelManager: unknown,
      _eventManager: unknown,
      _host: unknown,
      _adapters: unknown,
      adapterRef: unknown,
    ) {
      this.adapterRefArg = adapterRef
    }
  },
}))

vi.mock<unknown>(import('./RecordingManager'), () => ({
  RecordingManager: class {},
}))

vi.mock<unknown>(import('./AnimationManager'), () => ({
  AnimationManager: class {},
}))

vi.mock<unknown>(import('./GizmoManager'), () => ({
  GizmoManager: class {
    setupForModel = vi.fn()
    getTransform = vi.fn(() => ({}))
    isEnabled = vi.fn(() => false)
    getMode = vi.fn(() => 'translate')
  },
}))

vi.mock<unknown>(import('./Load3d'), () => ({
  default: class {
    deps: FakeLoad3d['deps']
    options: unknown
    constructor(
      _container: unknown,
      deps: FakeLoad3d['deps'],
      options: unknown,
    ) {
      this.deps = deps
      this.options = options
      instances.push(this)
    }
  },
}))

type FakeAdapterRef = {
  current: ModelAdapter | null
  capabilities: ModelAdapterCapabilities | null
}
type FakeLoaderManager = { adapterRefArg: FakeAdapterRef }
type FakeSceneModelManager = {
  getCurrentCapabilities: () => unknown
  getBoundsFromAdapter: (model: unknown) => unknown
  disposeModelViaAdapter: (model: unknown) => void
  getDefaultCameraPose: () => unknown
}
type FakeLoad3d = {
  deps: {
    adapterRef: FakeAdapterRef
    loaderManager: FakeLoaderManager
    modelManager: FakeSceneModelManager
  }
  options: unknown
}

function createContainer(): HTMLElement {
  const container = document.createElement('div')
  // Stub appendChild — we only care that one was called, not what was attached.
  container.appendChild = vi.fn().mockReturnValue(container)
  return container
}

function makeAdapter(overrides: Partial<ModelAdapter> = {}): ModelAdapter {
  return {
    kind: 'mesh',
    extensions: [],
    capabilities: DEFAULT_MODEL_CAPABILITIES,
    load: vi.fn().mockResolvedValue(null),
    ...overrides,
  } satisfies ModelAdapter
}

const host: Load3dHost = {
  fetchApi: vi.fn(),
  getPLYEngine: () => 'threejs',
  resolveImageURL: (uploadPath) => uploadPath,
}

describe('createLoad3d', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      fromPartial<CanvasRenderingContext2D>({
        drawImage: vi.fn(),
      }),
    )
  })

  it('constructs the renderer with alpha + antialias and appends it to the container', () => {
    rendererCtor.mockClear()
    const container = createContainer()

    createLoad3d(container, host)

    expect(rendererCtor).toHaveBeenCalledWith({ alpha: true, antialias: true })
    expect(container.appendChild).toHaveBeenCalledOnce()
  })

  it('forwards Load3DOptions to the Load3d constructor', () => {
    const container = createContainer()
    const options = { width: 640, height: 480, isViewerMode: true }

    createLoad3d(container, host, options)
    const instance = instances.at(-1)!

    expect(instance.options).toEqual(options)
  })

  it('shares one AdapterRef between LoaderManager and SceneModelManager lambdas', () => {
    const container = createContainer()
    createLoad3d(container, host)
    const instance = instances.at(-1)!

    const adapterRef = instance.deps.adapterRef
    expect(adapterRef.current).toBeNull()

    const loaderRef = instance.deps.loaderManager.adapterRefArg
    expect(loaderRef).toBe(adapterRef)
  })

  describe('SceneModelManager capability lambdas (default — no adapter loaded)', () => {
    it('getCurrentCapabilities falls back to DEFAULT_MODEL_CAPABILITIES', () => {
      createLoad3d(createContainer(), host)
      const instance = instances.at(-1)!

      expect(instance.deps.modelManager.getCurrentCapabilities()).toEqual(
        DEFAULT_MODEL_CAPABILITIES,
      )
    })

    it('getBoundsFromAdapter returns null', () => {
      createLoad3d(createContainer(), host)
      const instance = instances.at(-1)!
      expect(instance.deps.modelManager.getBoundsFromAdapter({})).toBeNull()
    })

    it('disposeModelViaAdapter is a no-op', () => {
      createLoad3d(createContainer(), host)
      const instance = instances.at(-1)!
      expect(() =>
        instance.deps.modelManager.disposeModelViaAdapter({}),
      ).not.toThrow()
    })

    it('getDefaultCameraPose returns null', () => {
      createLoad3d(createContainer(), host)
      const instance = instances.at(-1)!
      expect(instance.deps.modelManager.getDefaultCameraPose()).toBeNull()
    })
  })

  describe('SceneModelManager capability lambdas (after adapter is published)', () => {
    function withAdapter(adapter: ModelAdapter) {
      createLoad3d(createContainer(), host)
      const instance = instances.at(-1)!
      instance.deps.adapterRef.current = adapter
      instance.deps.adapterRef.capabilities = adapter.capabilities
      return instance
    }

    it('getCurrentCapabilities reads the published adapter capabilities', () => {
      const caps: ModelAdapterCapabilities = {
        ...DEFAULT_MODEL_CAPABILITIES,
        gizmoTransform: false,
        materialModes: [],
      }
      const instance = withAdapter(makeAdapter({ capabilities: caps }))

      expect(instance.deps.modelManager.getCurrentCapabilities()).toBe(caps)
    })

    it('getBoundsFromAdapter delegates to adapter.computeBounds', () => {
      const computeBounds = vi.fn().mockReturnValue('bbox-result')
      const instance = withAdapter(makeAdapter({ computeBounds }))
      const model = { fake: 'model' }

      const result = instance.deps.modelManager.getBoundsFromAdapter(model)

      expect(computeBounds).toHaveBeenCalledWith(model)
      expect(result).toBe('bbox-result')
    })

    it('getBoundsFromAdapter returns null when adapter has no computeBounds', () => {
      const instance = withAdapter(makeAdapter())
      expect(instance.deps.modelManager.getBoundsFromAdapter({})).toBeNull()
    })

    it('disposeModelViaAdapter delegates to adapter.disposeModel', () => {
      const disposeModel = vi.fn()
      const instance = withAdapter(makeAdapter({ disposeModel }))
      const model = { fake: 'model' }

      instance.deps.modelManager.disposeModelViaAdapter(model)

      expect(disposeModel).toHaveBeenCalledWith(model)
    })

    it('getDefaultCameraPose delegates to adapter.defaultCameraPose', () => {
      const pose = { size: { x: 5 }, center: { x: 0 } }
      const defaultCameraPose = vi.fn().mockReturnValue(pose)
      const instance = withAdapter(makeAdapter({ defaultCameraPose }))

      expect(instance.deps.modelManager.getDefaultCameraPose()).toBe(pose)
      expect(defaultCameraPose).toHaveBeenCalledOnce()
    })
  })
})
