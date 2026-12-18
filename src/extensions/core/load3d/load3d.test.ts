import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { CameraState } from '@comfyorg/viewport3d/load3d/interfaces'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  load3dExtension,
  preview3DAdvancedExtension,
  preview3DExtension,
  save3DAdvancedExtension,
} from '@/extensions/core/load3d/load3d'
import { load3dAdvancedExtension } from '@/extensions/core/load3d/load3dAdvanced'
import type { useLoad3dService } from '@/extensions/core/load3d/services/load3dService'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { ComfyApp } from '@/scripts/app'
import { app } from '@/scripts/app'
import * as graphTraversal from '@/utils/graphTraversalUtil'

const {
  waitForLoad3dMock,
  onLoad3dReadyMock,
  configureMock,
  configureForSaveMeshMock,
  getLoad3dMock,
  nodeToLoad3dMap,
} = vi.hoisted(() => {
  return {
    waitForLoad3dMock: vi.fn(),
    onLoad3dReadyMock: vi.fn(),
    configureMock: vi.fn(),
    configureForSaveMeshMock: vi.fn(),
    getLoad3dMock: vi.fn(),
    nodeToLoad3dMap: new Map<object, unknown>(),
  }
})

vi.mock(import('@/extensions/core/load3d/load3dInstances'), () => ({
  nodeToLoad3dMap: fromAny(nodeToLoad3dMap),
}))

vi.mock(import('@/extensions/core/load3d/services/load3dService'), () => ({
  useLoad3dService: () =>
    fromPartial<ReturnType<typeof useLoad3dService>>({
      getLoad3d: getLoad3dMock,
      handleViewerClose: vi.fn(),
    }),
}))

vi.mock(import('@/extensions/core/load3d/composables/useLoad3d'), () => {
  const sceneDirty = new WeakMap<LGraphNode, boolean>()
  const sceneRevisions = new WeakMap<LGraphNode, number>()
  const outputCache = new WeakMap<LGraphNode, unknown>()
  return {
    waitForLoad3d: (_node, callback) => waitForLoad3dMock(callback),
    onLoad3dReady: (_node, callback) => onLoad3dReadyMock(callback),
    markLoad3dSceneDirty: (node: LGraphNode | null) => {
      if (!node) return
      sceneRevisions.set(node, (sceneRevisions.get(node) ?? 0) + 1)
      sceneDirty.set(node, true)
    },
    getLoad3dSceneRevision: (node: LGraphNode) => sceneRevisions.get(node) ?? 0,
    isLoad3dSceneDirty: (node: LGraphNode) => sceneDirty.get(node) !== false,
    getLoad3dOutputCache: fromAny((node: LGraphNode) => outputCache.get(node)),
    setLoad3dOutputCache: (
      node: LGraphNode,
      value: unknown,
      revision: number = sceneRevisions.get(node) ?? 0,
    ) => {
      if ((sceneRevisions.get(node) ?? 0) !== revision) return false
      outputCache.set(node, value)
      sceneDirty.set(node, false)
      return true
    },
  }
})

vi.mock(import('@/extensions/core/load3d/Load3DConfiguration'), () => ({
  default: fromAny(
    class {
      configure = configureMock
      configureForSaveMesh = configureForSaveMeshMock
    },
  ),
}))

vi.mock(import('@/extensions/core/load3d/Load3dUtils'), () => ({
  default: fromAny({
    splitFilePath: vi.fn((p: string) => ['', p]),
    getResourceURL: vi.fn(() => '/view'),
    uploadFile: vi.fn(),
    uploadMultipleFiles: vi.fn(),
    uploadTempImage: vi.fn(),
  }),
}))

vi.mock(
  import('@/extensions/core/load3d/components/Load3dViewerContent.vue'),
  () => ({
    default: defineComponent({ render: () => null }),
  }),
)

vi.mock(import('@/scripts/api'))

vi.mock(import('@/scripts/app'), () => ({
  app: fromPartial<ComfyApp>({
    canvas: { selected_nodes: {} },
    rootGraph: {},
    rootGraphOrUndefined: {},
  }),
  ComfyApp: fromAny({ copyToClipspace: vi.fn(), clipspace_return_node: null }),
}))

vi.mock(import('@/utils/graphTraversalUtil'))

vi.mock(import('@/i18n'))

vi.mock(import('@/utils/litegraphUtil'), () => ({
  isLoad3dNode: vi.fn(() => true),
}))

interface FakeWidget {
  name: string
  type?: string
  value: unknown
  serializeValue?: () => Promise<unknown>
}

function makePreview3DNode(
  overrides: Partial<{
    comfyClass: string
    properties: Record<string, unknown>
    widgets: FakeWidget[]
  }> = {},
): LGraphNode {
  return {
    constructor: { comfyClass: overrides.comfyClass ?? 'Preview3D' },
    size: [400, 550],
    setSize: vi.fn(),
    widgets: overrides.widgets ?? [{ name: 'model_file', value: '' }],
    properties: overrides.properties ?? {},
  } as unknown as LGraphNode
}

function makePreview3DAdvancedNode(
  overrides: Partial<{
    comfyClass: string
    properties: Record<string, unknown>
    widgets: FakeWidget[]
  }> = {},
): LGraphNode {
  return {
    constructor: { comfyClass: overrides.comfyClass ?? 'Preview3DAdvanced' },
    size: [400, 550],
    setSize: vi.fn(),
    widgets: overrides.widgets ?? [{ name: 'viewport_state', value: '' }],
    properties: overrides.properties ?? {},
  } as unknown as LGraphNode
}

function makeLoad3DNode(
  overrides: Partial<{
    comfyClass: string
    properties: Record<string, unknown>
    widgets: FakeWidget[]
  }> = {},
): LGraphNode {
  return {
    constructor: { comfyClass: overrides.comfyClass ?? 'Load3D' },
    size: [300, 600],
    setSize: vi.fn(),
    addWidget: vi.fn(),
    widgets: overrides.widgets ?? [
      { name: 'model_file', value: '', options: { values: [] } },
      { name: 'width', value: 512 },
      { name: 'height', value: 512 },
      { name: 'image', value: '' },
    ],
    properties: overrides.properties ?? {},
  } as unknown as LGraphNode
}

interface FakeLoad3d {
  whenLoadIdle: () => Promise<void>
  setCameraFromMatrices: ReturnType<typeof vi.fn>
  setBackgroundImage: ReturnType<typeof vi.fn>
  setCameraState: ReturnType<typeof vi.fn>
  getCameraState: ReturnType<typeof vi.fn>
  getCurrentCameraType: ReturnType<typeof vi.fn>
  getModelInfo: ReturnType<typeof vi.fn>
  getAppliedAnimation: ReturnType<typeof vi.fn>
  getLightInfo: ReturnType<typeof vi.fn>
  applyModelTransform: ReturnType<typeof vi.fn>
  isSplatModel: ReturnType<typeof vi.fn>
  forceRender: ReturnType<typeof vi.fn>
  cameraManager: { perspectiveCamera: { fov: number } }
  currentLoadGeneration: number
}

function makeLoad3dMock(): FakeLoad3d {
  return {
    whenLoadIdle: vi.fn().mockResolvedValue(undefined),
    setCameraFromMatrices: vi.fn(),
    setBackgroundImage: vi.fn(),
    setCameraState: vi.fn(),
    getCameraState: vi.fn(() => ({ position: [0, 0, 5], target: [0, 0, 0] })),
    getCurrentCameraType: vi.fn(() => 'perspective'),
    getModelInfo: vi.fn(() => null),
    getAppliedAnimation: vi.fn(() => null),
    getLightInfo: vi.fn(() => ({ lights: [] })),
    applyModelTransform: vi.fn(),
    isSplatModel: vi.fn(() => false),
    forceRender: vi.fn(),
    cameraManager: { perspectiveCamera: { fov: 35 } },
    currentLoadGeneration: 0,
  }
}

async function flush() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function setupBaseMocks() {
  vi.clearAllMocks()
  nodeToLoad3dMap.clear()
  waitForLoad3dMock.mockImplementation((cb: (load3d: FakeLoad3d) => void) => {
    cb(makeLoad3dMock())
  })
  onLoad3dReadyMock.mockImplementation((cb: (load3d: FakeLoad3d) => void) => {
    cb(makeLoad3dMock())
  })
}

describe('Comfy.Preview3D.nodeCreated', () => {
  beforeEach(setupBaseMocks)

  it('skips nodes whose comfyClass is not Preview3D', async () => {
    const node = makePreview3DNode({ comfyClass: 'OtherNode' })

    await preview3DExtension.nodeCreated!(node, app)

    expect(waitForLoad3dMock).not.toHaveBeenCalled()
    expect(configureMock).not.toHaveBeenCalled()
  })

  it('does not configure on creation when no Last Time Model File is persisted', async () => {
    const node = makePreview3DNode()

    await preview3DExtension.nodeCreated!(node, app)

    expect(configureMock).not.toHaveBeenCalled()
  })

  it('restores via configure with persisted cameraState when Last Time Model File is set', async () => {
    const cameraState = { position: [1, 2, 3] }
    const node = makePreview3DNode({
      properties: {
        'Last Time Model File': 'prev/model.glb',
        'Camera Config': { cameraType: 'perspective', state: cameraState },
      },
    })

    await preview3DExtension.nodeCreated!(node, app)

    expect(configureMock).toHaveBeenCalledWith({
      loadFolder: 'output',
      modelWidget: expect.objectContaining({ value: 'prev/model.glb' }),
      cameraState,
      silentOnNotFound: true,
    })
  })

  it('registers a persistent onLoad3dReady hook so subgraph re-entry rehydrates the model', async () => {
    const onReadyCallbacks: Array<(load3d: FakeLoad3d) => void> = []
    onLoad3dReadyMock.mockImplementation((cb: (load3d: FakeLoad3d) => void) => {
      onReadyCallbacks.push(cb)
    })
    const node = makePreview3DNode({
      properties: { 'Last Time Model File': 'persisted/model.glb' },
    })

    await preview3DExtension.nodeCreated!(node, app)
    expect(onReadyCallbacks).toHaveLength(1)
    expect(configureMock).not.toHaveBeenCalled()

    // First mount.
    onReadyCallbacks[0](makeLoad3dMock())
    expect(configureMock).toHaveBeenCalledTimes(1)

    // Subgraph exit + re-entry: same callback fires again with a fresh load3d.
    onReadyCallbacks[0](makeLoad3dMock())
    expect(configureMock).toHaveBeenCalledTimes(2)
  })

  it('persists Last Time Model File and normalizes backslashes after onExecuted', async () => {
    const node = makePreview3DNode()

    await preview3DExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: ['sub\\nested\\mesh.glb'] })

    expect(node.properties['Last Time Model File']).toBe('sub/nested/mesh.glb')
    expect(configureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        loadFolder: 'output',
        silentOnNotFound: true,
      }),
    )
  })

  it('forwards bgImagePath to load3d.setBackgroundImage on execute', async () => {
    const load3d = makeLoad3dMock()
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    const node = makePreview3DNode()

    await preview3DExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: ['mesh.glb', undefined, 'bg.png'] })

    expect(load3d.setBackgroundImage).toHaveBeenCalledWith('bg.png')
  })

  it('applies camera matrices when load3d generation is unchanged', async () => {
    const load3d = makeLoad3dMock()
    load3d.currentLoadGeneration = 5
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    const extrinsics = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ]
    const intrinsics = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]

    const node = makePreview3DNode()
    await preview3DExtension.nodeCreated!(node, app)
    node.onExecuted!({
      result: ['mesh.glb', undefined, undefined, extrinsics, intrinsics],
    })
    await flush()

    expect(load3d.setCameraFromMatrices).toHaveBeenCalledWith(
      extrinsics,
      intrinsics,
    )
  })

  it('skips camera matrix application when load3d generation changes before whenLoadIdle resolves', async () => {
    const load3d = makeLoad3dMock()
    load3d.currentLoadGeneration = 5
    let resolveIdle: () => void = () => {}
    load3d.whenLoadIdle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveIdle = resolve
        }),
    )
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )

    const node = makePreview3DNode()
    await preview3DExtension.nodeCreated!(node, app)
    node.onExecuted!({
      result: ['mesh.glb', undefined, undefined, [[1]], [[1]]],
    })

    load3d.currentLoadGeneration = 6
    resolveIdle()
    await flush()

    expect(load3d.setCameraFromMatrices).not.toHaveBeenCalled()
  })

  it('shows an error toast when onExecuted has no file path', async () => {
    const node = makePreview3DNode()

    await preview3DExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: [] })

    expect(useToast().warning).toHaveBeenCalledWith(
      'toastMessages.unableToGetModelFilePath',
    )
  })
})

describe('Comfy.Load3D.nodeCreated', () => {
  beforeEach(setupBaseMocks)

  it('skips nodes whose comfyClass is not Load3D', async () => {
    const node = makeLoad3DNode({ comfyClass: 'OtherNode' })

    await load3dExtension.nodeCreated!(node, app)

    expect(waitForLoad3dMock).not.toHaveBeenCalled()
  })

  it('configures with the input folder and width/height widgets', async () => {
    const widgets: FakeWidget[] = [
      { name: 'model_file', value: 'model.glb' },
      { name: 'width', type: 'number', value: 1024 },
      { name: 'height', type: 'number', value: 768 },
      { name: 'image', value: '' },
    ]
    const node = makeLoad3DNode({ widgets })

    await load3dExtension.nodeCreated!(node, app)

    expect(configureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        loadFolder: 'input',
        modelWidget: widgets[0],
        cameraState: undefined,
        width: widgets[1],
        height: widgets[2],
        onSceneInvalidated: expect.any(Function),
      }),
    )
  })

  it('attaches a serializeValue function to the scene widget', async () => {
    const widgets: FakeWidget[] = [
      { name: 'model_file', value: '' },
      { name: 'width', value: 512 },
      { name: 'height', value: 512 },
      { name: 'image', value: '' },
    ]
    const node = makeLoad3DNode({ widgets })

    await load3dExtension.nodeCreated!(node, app)

    expect(typeof widgets[3].serializeValue).toBe('function')
  })

  it('skips configure when required widgets are missing', async () => {
    const node = makeLoad3DNode({
      widgets: [{ name: 'model_file', value: '' }],
    })

    await load3dExtension.nodeCreated!(node, app)

    expect(configureMock).not.toHaveBeenCalled()
  })
})

describe('getNodeMenuItems', () => {
  beforeEach(setupBaseMocks)

  it('Comfy.Load3D returns [] for non-Load3D nodes', async () => {
    const node = {
      constructor: { comfyClass: 'OtherNode' },
    } as unknown as LGraphNode

    expect(load3dExtension.getNodeMenuItems!(node)).toEqual([])
  })

  it('Comfy.Preview3D returns [] for non-Preview3D nodes', async () => {
    const node = {
      constructor: { comfyClass: 'OtherNode' },
    } as unknown as LGraphNode

    expect(preview3DExtension.getNodeMenuItems!(node)).toEqual([])
  })

  it('returns [] when no load3d instance exists for the node', async () => {
    getLoad3dMock.mockReturnValue(null)
    const node = {
      constructor: { comfyClass: 'Preview3D' },
    } as unknown as LGraphNode

    expect(preview3DExtension.getNodeMenuItems!(node)).toEqual([])
  })

  it('returns [] for splat models', async () => {
    getLoad3dMock.mockReturnValue({ isSplatModel: () => true })
    const node = {
      constructor: { comfyClass: 'Preview3D' },
    } as unknown as LGraphNode

    expect(preview3DExtension.getNodeMenuItems!(node)).toEqual([])
  })

  it('returns export menu items for non-splat 3D nodes', async () => {
    getLoad3dMock.mockReturnValue({ isSplatModel: () => false })
    const node = {
      constructor: { comfyClass: 'Preview3D' },
    } as unknown as LGraphNode

    expect(preview3DExtension.getNodeMenuItems!(node)).toEqual([
      null,
      expect.objectContaining({ content: 'Save' }),
    ])
  })
})

describe('Comfy.Preview3D.onNodeOutputsUpdated', () => {
  beforeEach(setupBaseMocks)

  it('rehydrates a Preview3D node from restored outputs', async () => {
    const node = makePreview3DNode()
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(node)

    preview3DExtension.onNodeOutputsUpdated!({
      '7': { result: ['sub\\nested\\mesh.glb', { position: [1, 2, 3] }] },
    } as never)

    const modelWidget = node.widgets!.find((w) => w.name === 'model_file')!
    expect(modelWidget.value).toBe('sub/nested/mesh.glb')
    expect(node.properties['Last Time Model File']).toBe('sub/nested/mesh.glb')
    expect(configureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        loadFolder: 'output',
        cameraState: { position: [1, 2, 3] },
        silentOnNotFound: true,
      }),
    )
  })

  it('skips entries with no result file path', async () => {
    const node = makePreview3DNode()
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(node)

    preview3DExtension.onNodeOutputsUpdated!({
      '7': { result: [undefined] },
    } as never)

    expect(graphTraversal.getNodeByLocatorId).not.toHaveBeenCalled()
    expect(configureMock).not.toHaveBeenCalled()
  })

  it('skips entries whose node is not in the active rootGraph', async () => {
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(null)

    preview3DExtension.onNodeOutputsUpdated!({
      '7': { result: ['mesh.glb'] },
    } as never)

    expect(configureMock).not.toHaveBeenCalled()
  })

  it('skips nodes whose comfyClass is not Preview3D', async () => {
    const node = makePreview3DNode({ comfyClass: 'Load3D' })
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(node)

    preview3DExtension.onNodeOutputsUpdated!({
      '7': { result: ['mesh.glb'] },
    } as never)

    expect(configureMock).not.toHaveBeenCalled()
  })

  it('re-applies even when the file path is unchanged so camera/bg updates do not get dropped', async () => {
    const node = makePreview3DNode({
      properties: { 'Last Time Model File': 'mesh.glb' },
      widgets: [{ name: 'model_file', value: 'mesh.glb' }],
    })
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(node)

    preview3DExtension.onNodeOutputsUpdated!({
      '7': {
        result: ['mesh.glb', { position: [9, 9, 9] }, 'new-bg.png'],
      },
    } as never)

    expect(configureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        cameraState: { position: [9, 9, 9] },
        bgImagePath: 'new-bg.png',
      }),
    )
  })
})

describe('Comfy.Save3DAdvanced.onNodeOutputsUpdated', () => {
  beforeEach(setupBaseMocks)

  it('restores the saved model from the output folder when opened from history', async () => {
    const node = makePreview3DAdvancedNode({ comfyClass: 'Save3DAdvanced' })
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(node)

    save3DAdvancedExtension.onNodeOutputsUpdated!({
      '7': { result: ['3d\\ComfyUI_00001.glb'] },
    } as never)

    expect(node.properties['Last Time Model File']).toBe('3d/ComfyUI_00001.glb')
    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'output',
      '3d/ComfyUI_00001.glb',
      expect.objectContaining({ silentOnNotFound: true }),
    )
  })

  it('restores the saved model from a standard 3d output item', () => {
    const node = makePreview3DAdvancedNode({ comfyClass: 'Save3DAdvanced' })
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(node)

    save3DAdvancedExtension.onNodeOutputsUpdated!({
      [createNodeLocatorId(null, toNodeId(7))]: {
        '3d': [
          { filename: 'ComfyUI_00001.glb', subfolder: '3d', type: 'output' },
        ],
        camera_info: [null],
        model_3d_info: [],
      },
    })

    expect(node.properties['Last Time Model File']).toBe('3d/ComfyUI_00001.glb')
    expect(node.properties['Last Time Model Folder']).toBe('output')
    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'output',
      '3d/ComfyUI_00001.glb',
      expect.objectContaining({ silentOnNotFound: true }),
    )
  })

  it('skips nodes whose comfyClass is not Save3DAdvanced', async () => {
    const node = makePreview3DAdvancedNode({ comfyClass: 'Preview3DAdvanced' })
    vi.mocked(graphTraversal.getNodeByLocatorId).mockReturnValue(node)

    save3DAdvancedExtension.onNodeOutputsUpdated!({
      '7': { result: ['mesh.glb'] },
    } as never)

    expect(configureForSaveMeshMock).not.toHaveBeenCalled()
  })

  it('restores a persisted temp preview on startup instead of its output default', async () => {
    const node = makePreview3DAdvancedNode({
      comfyClass: 'Save3DAdvanced',
      properties: {
        'Last Time Model File': 'preview3d_advanced_1.glb',
        'Last Time Model Folder': 'temp',
      },
    })

    await save3DAdvancedExtension.nodeCreated!(node, app)

    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'temp',
      'preview3d_advanced_1.glb',
      { silentOnNotFound: true },
    )
  })
})

describe('Comfy.Preview3DAdvanced.nodeCreated', () => {
  beforeEach(setupBaseMocks)

  it('skips nodes whose comfyClass is not Preview3DAdvanced', async () => {
    const node = makePreview3DAdvancedNode({ comfyClass: 'OtherNode' })

    await preview3DAdvancedExtension.nodeCreated!(node, app)

    expect(waitForLoad3dMock).not.toHaveBeenCalled()
    expect(configureForSaveMeshMock).not.toHaveBeenCalled()
  })

  it('does not call configureForSaveMesh on creation when no Last Time Model File is persisted', async () => {
    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)

    expect(configureForSaveMeshMock).not.toHaveBeenCalled()
  })

  it('restores via configureForSaveMesh when Last Time Model File is persisted', async () => {
    const node = makePreview3DAdvancedNode({
      properties: { 'Last Time Model File': 'prev/model.glb' },
    })

    await preview3DAdvancedExtension.nodeCreated!(node, app)

    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'temp',
      'prev/model.glb',
      { silentOnNotFound: true },
    )
  })

  it('restores from the persisted output folder instead of its temp default', async () => {
    const node = makePreview3DAdvancedNode({
      properties: {
        'Last Time Model File': '3d/kept.glb',
        'Last Time Model Folder': 'output',
      },
    })

    await preview3DAdvancedExtension.nodeCreated!(node, app)

    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'output',
      '3d/kept.glb',
      { silentOnNotFound: true },
    )
  })

  it('restores the saved camera state after model load when reloading the page', async () => {
    const persistedCameraState = {
      position: [1, 2, 3],
      target: [0, 0, 0],
    } as unknown as CameraState
    const load3dInstance = makeLoad3dMock()
    onLoad3dReadyMock.mockImplementationOnce(
      (cb: (load3d: FakeLoad3d) => void) => {
        cb(load3dInstance)
      },
    )
    const node = makePreview3DAdvancedNode({
      properties: {
        'Last Time Model File': 'prev/model.glb',
        'Camera Config': {
          cameraType: 'perspective',
          fov: 35,
          state: persistedCameraState,
        },
      },
    })

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    await flush()

    expect(load3dInstance.setCameraState).toHaveBeenCalledWith(
      persistedCameraState,
    )
    expect(load3dInstance.forceRender).toHaveBeenCalled()
  })

  it('does not call setCameraState when no Camera Config state is persisted', async () => {
    const load3dInstance = makeLoad3dMock()
    onLoad3dReadyMock.mockImplementationOnce(
      (cb: (load3d: FakeLoad3d) => void) => {
        cb(load3dInstance)
      },
    )
    const node = makePreview3DAdvancedNode({
      properties: { 'Last Time Model File': 'prev/model.glb' },
    })

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    await flush()

    expect(load3dInstance.setCameraState).not.toHaveBeenCalled()
  })

  it('attaches a camera-only serializeValue to the viewport_state widget', async () => {
    const widgets: FakeWidget[] = [{ name: 'viewport_state', value: '' }]
    const node = makePreview3DAdvancedNode({ widgets })

    await preview3DAdvancedExtension.nodeCreated!(node, app)

    expect(typeof widgets[0].serializeValue).toBe('function')
  })

  it('serializeValue returns live camera_info plus empty media fields, omitting model_3d_info when none', async () => {
    const widgets: FakeWidget[] = [{ name: 'viewport_state', value: '' }]
    const node = makePreview3DAdvancedNode({ widgets })

    const load3d = makeLoad3dMock()
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    nodeToLoad3dMap.set(node, load3d)

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    const payload = await widgets[0].serializeValue!()

    expect(payload).toEqual({
      image: '',
      mask: '',
      normal: '',
      camera_info: { position: [0, 0, 5], target: [0, 0, 0] },
      recording: '',
      model_3d_info: [],
    })
  })

  it('serializeValue wraps a present getModelInfo result in a single-element list', async () => {
    const widgets: FakeWidget[] = [{ name: 'viewport_state', value: '' }]
    const node = makePreview3DAdvancedNode({ widgets })

    const load3d = makeLoad3dMock()
    const modelInfo = {
      position: { x: 1, y: 2, z: 3 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
    }
    load3d.getModelInfo = vi.fn(() => modelInfo)
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    nodeToLoad3dMap.set(node, load3d)

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    const payload = (await widgets[0].serializeValue!()) as {
      model_3d_info: unknown[]
    }

    expect(payload.model_3d_info).toEqual([modelInfo])
  })

  it('onExecuted persists Last Time Model File with normalized slashes and calls configureForSaveMesh', async () => {
    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: ['sub\\nested\\mesh.glb'] })

    expect(node.properties['Last Time Model File']).toBe('sub/nested/mesh.glb')
    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'temp',
      'sub/nested/mesh.glb',
      { silentOnNotFound: true },
    )
  })

  it('onExecuted applies the input cameraState when one is forwarded via PreviewUI3D', async () => {
    const load3d = makeLoad3dMock()
    load3d.currentLoadGeneration = 5
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    const cameraState = {
      position: { x: 1, y: 2, z: 3 },
      target: { x: 0, y: 0, z: 0 },
      zoom: 1,
      cameraType: 'perspective',
    }
    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: ['mesh.glb', cameraState] })
    await flush()

    expect(load3d.setCameraState).toHaveBeenCalledWith(cameraState)
  })

  it('onExecuted applies the first model_3d_info entry to the viewport when present', async () => {
    const load3d = makeLoad3dMock()
    load3d.currentLoadGeneration = 5
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    const transform = {
      position: { x: 1, y: 2, z: 3 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 2, y: 2, z: 2 },
    }
    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({
      result: ['mesh.glb', undefined, [transform]],
    })
    await flush()

    expect(load3d.applyModelTransform).toHaveBeenCalledWith(transform)
  })

  it('onExecuted does not call applyModelTransform when model_3d_info is empty', async () => {
    const load3d = makeLoad3dMock()
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({
      result: ['mesh.glb', undefined, []],
    })
    await flush()

    expect(load3d.applyModelTransform).not.toHaveBeenCalled()
  })

  it('onExecuted defensively skips cameraState apply when result[1] is missing', async () => {
    const load3d = makeLoad3dMock()
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )
    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: ['mesh.glb'] })
    await flush()

    expect(load3d.setCameraState).not.toHaveBeenCalled()
  })

  it('onExecuted skips cameraState apply when load3d generation changes before whenLoadIdle resolves', async () => {
    const load3d = makeLoad3dMock()
    load3d.currentLoadGeneration = 5
    let resolveIdle: () => void = () => {}
    load3d.whenLoadIdle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveIdle = resolve
        }),
    )
    waitForLoad3dMock.mockImplementation((cb: (l: FakeLoad3d) => void) =>
      cb(load3d),
    )

    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: ['mesh.glb', { position: [1, 2, 3] }] })

    load3d.currentLoadGeneration = 6
    resolveIdle()
    await flush()

    expect(load3d.setCameraState).not.toHaveBeenCalled()
  })

  it('onExecuted shows an error toast when no file path is returned', async () => {
    const node = makePreview3DAdvancedNode()

    await preview3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: [] })

    expect(useToast().warning).toHaveBeenCalledWith(
      'toastMessages.unableToGetModelFilePath',
    )
    expect(configureForSaveMeshMock).not.toHaveBeenCalled()
  })
})

describe('Comfy.Preview3DAdvanced.getNodeMenuItems', () => {
  beforeEach(setupBaseMocks)

  it('returns [] for non-Preview3DAdvanced nodes', async () => {
    const node = {
      constructor: { comfyClass: 'OtherNode' },
    } as unknown as LGraphNode

    expect(preview3DAdvancedExtension.getNodeMenuItems!(node)).toEqual([])
  })

  it('returns [] when no load3d instance exists for the node', async () => {
    getLoad3dMock.mockReturnValue(null)
    const node = {
      constructor: { comfyClass: 'Preview3DAdvanced' },
    } as unknown as LGraphNode

    expect(preview3DAdvancedExtension.getNodeMenuItems!(node)).toEqual([])
  })

  it('returns [] for splat models', async () => {
    getLoad3dMock.mockReturnValue({ isSplatModel: () => true })
    const node = {
      constructor: { comfyClass: 'Preview3DAdvanced' },
    } as unknown as LGraphNode

    expect(preview3DAdvancedExtension.getNodeMenuItems!(node)).toEqual([])
  })

  it('returns export menu items for non-splat models', async () => {
    getLoad3dMock.mockReturnValue({ isSplatModel: () => false })
    const node = {
      constructor: { comfyClass: 'Preview3DAdvanced' },
    } as unknown as LGraphNode

    expect(preview3DAdvancedExtension.getNodeMenuItems!(node)).toEqual([
      null,
      expect.objectContaining({ content: 'Save' }),
    ])
  })
})

describe('Comfy.Save3DAdvanced.nodeCreated', () => {
  beforeEach(setupBaseMocks)

  it('skips nodes whose comfyClass is not Save3DAdvanced', async () => {
    const node = makePreview3DAdvancedNode({ comfyClass: 'Preview3DAdvanced' })

    await save3DAdvancedExtension.nodeCreated!(node, app)

    expect(waitForLoad3dMock).not.toHaveBeenCalled()
    expect(configureForSaveMeshMock).not.toHaveBeenCalled()
  })

  it('restores persisted models from the output folder, not temp', async () => {
    const node = makePreview3DAdvancedNode({
      comfyClass: 'Save3DAdvanced',
      properties: { 'Last Time Model File': '3d/ComfyUI_00001_.glb' },
    })

    await save3DAdvancedExtension.nodeCreated!(node, app)

    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'output',
      '3d/ComfyUI_00001_.glb',
      { silentOnNotFound: true },
    )
  })

  it('onExecuted loads the saved file from the output folder', async () => {
    const node = makePreview3DAdvancedNode({ comfyClass: 'Save3DAdvanced' })

    await save3DAdvancedExtension.nodeCreated!(node, app)
    node.onExecuted!({ result: ['3d/ComfyUI_00002_.glb'] })

    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'output',
      '3d/ComfyUI_00002_.glb',
      { silentOnNotFound: true },
    )
  })

  it('wires onExecuted before the Load3d viewer mounts, so an execution result that arrives early is not dropped', async () => {
    const pendingCallbacks: Array<(load3d: FakeLoad3d) => void> = []
    waitForLoad3dMock.mockImplementation((cb: (load3d: FakeLoad3d) => void) => {
      pendingCallbacks.push(cb)
    })
    const node = makePreview3DAdvancedNode({ comfyClass: 'Save3DAdvanced' })

    await save3DAdvancedExtension.nodeCreated!(node, app)

    expect(node.onExecuted).toBeTypeOf('function')

    node.onExecuted!({ result: ['3d/ComfyUI_00003_.glb'] })

    expect(configureForSaveMeshMock).not.toHaveBeenCalled()

    pendingCallbacks.at(-1)!(makeLoad3dMock())

    expect(configureForSaveMeshMock).toHaveBeenCalledWith(
      'output',
      '3d/ComfyUI_00003_.glb',
      { silentOnNotFound: true },
    )
  })
})

describe('Load 3D scene serialization', () => {
  beforeEach(setupBaseMocks)

  function makeFullFakeLoad3d() {
    return {
      whenLoadIdle: vi.fn(async () => {}),
      getCurrentCameraType: vi.fn(() => 'perspective'),
      cameraManager: { perspectiveCamera: { fov: 35 } },
      getCameraState: vi.fn(() => ({ position: { x: 0, y: 0, z: 0 } })),
      stopRecording: vi.fn(),
      captureScene: vi.fn(async () => ({
        scene: 'scene-data',
        mask: 'mask-data',
        normal: 'normal-data',
      })),
      handleResize: vi.fn(),
      getModelInfo: vi.fn(() => null),
      getAppliedAnimation: vi.fn(() => null),
      getLightInfo: vi.fn(() => ({ lights: [] })),
      getRecordingData: vi.fn(() => null),
    }
  }

  it('serializes Advanced metadata after the pending model and camera settle', async () => {
    const sceneWidget: FakeWidget = { name: 'viewport_state', value: '' }
    const node = makeLoad3DNode({
      comfyClass: 'Load3DAdvanced',
      widgets: [
        { name: 'model_file', value: 'chair.glb' },
        { name: 'width', value: 512 },
        { name: 'height', value: 768 },
        sceneWidget,
      ],
    })
    let releaseLoad!: () => void
    const promise = new Promise<void>((resolve) => {
      releaseLoad = resolve
    })
    let loaded = false
    const camera = { position: { x: 3, y: 4, z: 5 } }
    const model = {
      position: { x: 1, y: 2, z: 3 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 2, y: 3, z: 4 },
    }
    nodeToLoad3dMap.set(node, {
      ...makeFullFakeLoad3d(),
      whenLoadIdle: () => promise,
      getCameraState: () => (loaded ? camera : null),
      getModelInfo: () => (loaded ? model : null),
    })
    await load3dAdvancedExtension.nodeCreated!(node, app)

    const pending = sceneWidget.serializeValue!()
    loaded = true
    releaseLoad()

    expect(await pending).toEqual({
      camera_info: camera,
      model_3d_info: [model],
      light_info: { lights: [] },
    })
    expect(node.properties['Camera Config']).toMatchObject({ state: camera })
  })

  it('does not serialize a viewer removed during its pending model load', async () => {
    const sceneWidget: FakeWidget = { name: 'viewport_state', value: '' }
    const node = makeLoad3DNode({
      comfyClass: 'Load3DAdvanced',
      widgets: [sceneWidget],
    })
    let releaseLoad!: () => void
    const promise = new Promise<void>((resolve) => {
      releaseLoad = resolve
    })
    nodeToLoad3dMap.set(node, {
      ...makeFullFakeLoad3d(),
      whenLoadIdle: () => promise,
    })
    await load3dAdvancedExtension.nodeCreated!(node, app)

    const pending = sceneWidget.serializeValue!()
    nodeToLoad3dMap.delete(node)
    releaseLoad()

    expect(await pending).toBeNull()
    expect(node.properties).not.toHaveProperty('Camera Config')
  })

  async function setup() {
    const useLoad3dModule =
      await import('@/extensions/core/load3d/composables/useLoad3d')
    const utilsModule = await import('@/extensions/core/load3d/Load3dUtils')
    const uploadTempImage = utilsModule.default.uploadTempImage as ReturnType<
      typeof vi.fn
    >
    let counter = 0
    uploadTempImage.mockImplementation(
      async (_data: unknown, kind: string) => ({
        name: `${kind}-${++counter}.png`,
      }),
    )

    const widgets: FakeWidget[] = [
      { name: 'model_file', value: 'm.glb' },
      { name: 'width', value: 256 },
      { name: 'height', value: 256 },
      { name: 'image', value: '' },
    ]
    const node = makeLoad3DNode({ widgets, properties: {} })
    const load3d = makeFullFakeLoad3d()
    nodeToLoad3dMap.set(node, load3d)

    await load3dExtension.nodeCreated!(node, app)
    const serialize = widgets[3].serializeValue! as () => Promise<{
      image: string
    } | null>

    return { node, load3d, serialize, uploadTempImage, useLoad3dModule }
  }

  it('waits for a pending model load before capturing the scene', async () => {
    const { load3d, serialize } = await setup()
    let releaseLoad!: () => void
    load3d.whenLoadIdle.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseLoad = resolve
        }),
    )

    const pending = serialize()
    await flush()
    expect(load3d.whenLoadIdle).toHaveBeenCalledTimes(1)
    expect(load3d.captureScene).not.toHaveBeenCalled()

    releaseLoad()
    const result = await pending

    expect(load3d.captureScene).toHaveBeenCalledTimes(1)
    expect(result?.image).toBe('threed/scene-1.png [temp]')
  })

  it('reuses the cached output when the scene has not been dirtied', async () => {
    const { node, serialize, uploadTempImage, useLoad3dModule } = await setup()

    const first = await serialize()
    expect(uploadTempImage).toHaveBeenCalledTimes(3)
    expect(first?.image).toBe('threed/scene-1.png [temp]')
    expect(useLoad3dModule.isLoad3dSceneDirty(node)).toBe(false)
    expect(useLoad3dModule.getLoad3dOutputCache(node)).toBe(first)

    const second = await serialize()
    expect(uploadTempImage).toHaveBeenCalledTimes(3)
    expect(second).toBe(first)
  })

  it('re-captures after the scene is marked dirty', async () => {
    const { node, serialize, uploadTempImage, useLoad3dModule } = await setup()

    await serialize()
    expect(uploadTempImage).toHaveBeenCalledTimes(3)

    useLoad3dModule.markLoad3dSceneDirty(node)

    const refreshed = await serialize()
    expect(uploadTempImage).toHaveBeenCalledTimes(6)
    expect(refreshed?.image).toBe('threed/scene-4.png [temp]')
  })

  it('re-captures when the scene changes during an upload', async () => {
    const { node, load3d, serialize, uploadTempImage, useLoad3dModule } =
      await setup()
    let releaseUploads!: () => void
    const uploadsBlocked = new Promise<void>((resolve) => {
      releaseUploads = resolve
    })
    uploadTempImage.mockImplementationOnce(async () => {
      await uploadsBlocked
      return { name: 'stale-scene.png' }
    })

    const pending = serialize()
    await flush()

    useLoad3dModule.markLoad3dSceneDirty(node)
    releaseUploads()

    const refreshed = await pending

    expect(load3d.captureScene).toHaveBeenCalledTimes(2)
    expect(uploadTempImage).toHaveBeenCalledTimes(6)
    expect(refreshed?.image).toBe('threed/scene-3.png [temp]')
  })

  it('returns no scene when capture never stabilizes', async () => {
    const { node, load3d, serialize, useLoad3dModule } = await setup()
    load3d.captureScene.mockImplementation(async () => {
      useLoad3dModule.markLoad3dSceneDirty(node)
      return { scene: 'scene-data', mask: 'mask-data', normal: 'normal-data' }
    })

    expect(await serialize()).toBeNull()

    expect(load3d.captureScene).toHaveBeenCalledTimes(3)
    expect(useLoad3dModule.isLoad3dSceneDirty(node)).toBe(true)
    expect(useLoad3dModule.getLoad3dOutputCache(node)).toBeUndefined()
  })

  it('returns null when no load3d instance is registered for the node', async () => {
    const widgets: FakeWidget[] = [
      { name: 'model_file', value: 'm.glb' },
      { name: 'width', value: 256 },
      { name: 'height', value: 256 },
      { name: 'image', value: '' },
    ]
    const node = makeLoad3DNode({ widgets })
    await load3dExtension.nodeCreated!(node, app)
    expect(await widgets[3].serializeValue!()).toBeNull()
  })
})
