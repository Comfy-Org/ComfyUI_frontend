import { describe, expect, it, vi } from 'vitest'
import { nextTick, reactive, toRaw, watch } from 'vue'

import type Load3d from '@comfyorg/viewport3d/load3d/Load3d'
import { snapshotLoad3dState } from '@/extensions/core/load3d/load3dSerialize'
import type {
  CameraState,
  ModelAnimationState,
} from '@comfyorg/viewport3d/load3d/interfaces'
import type { LightInfoSet } from '@comfyorg/viewport3d/lightInfo/types'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

function makeNode(props: Record<string, unknown> = {}): LGraphNode {
  return { properties: { ...props } } as unknown as LGraphNode
}

const baseCameraState: CameraState = {
  position: { x: 1, y: 2, z: 3 },
  target: { x: 0, y: 0, z: 0 },
  zoom: 1,
  cameraType: 'perspective',
} as unknown as CameraState

const viewportLights: LightInfoSet = {
  lights: [],
  environment: { color: '#ffffff', intensity: 1.5 },
}

function makeLoad3d({
  cameraType = 'perspective',
  fov = 35,
  modelInfo = { transform: { position: [0, 0, 0] } },
  animation = null,
}: {
  cameraType?: string
  fov?: number
  modelInfo?: unknown
  animation?: ModelAnimationState | null
} = {}) {
  return {
    getCurrentCameraType: vi.fn(() => cameraType),
    cameraManager: { perspectiveCamera: { fov } },
    getCameraState: vi.fn(() => baseCameraState),
    stopRecording: vi.fn(),
    getModelInfo: vi.fn(() => modelInfo),
    getAppliedAnimation: vi.fn(() => animation),
    getLightInfo: vi.fn(() => viewportLights),
  } as unknown as Load3d
}

describe('snapshotLoad3dState', () => {
  it('returns camera_info, model_3d_info and light_info', () => {
    const result = snapshotLoad3dState(makeNode(), makeLoad3d())
    expect(Object.keys(result).sort()).toEqual([
      'camera_info',
      'light_info',
      'model_3d_info',
    ])
  })

  it('records the viewport lights', () => {
    const result = snapshotLoad3dState(makeNode(), makeLoad3d())
    expect(result.light_info).toEqual(viewportLights)
  })

  it('writes the camera state into properties["Camera Config"]', () => {
    const node = makeNode()
    snapshotLoad3dState(node, makeLoad3d({ fov: 42 }))
    const cfg = node.properties['Camera Config'] as Record<string, unknown>
    expect(cfg).toMatchObject({
      cameraType: 'perspective',
      fov: 42,
      state: baseCameraState,
    })
  })

  it('preserves an existing Camera Config object instead of replacing it', () => {
    const existing = { cameraType: 'orthographic', fov: 99 }
    const node = makeNode({ 'Camera Config': existing })
    snapshotLoad3dState(node, makeLoad3d())
    // Same object reference (mutated in place), with state attached.
    expect(node.properties['Camera Config']).toBe(existing)
    expect(
      (node.properties['Camera Config'] as Record<string, unknown>).state,
    ).toBe(baseCameraState)
  })

  it('stops in-progress recording as a side effect', () => {
    const load3d = makeLoad3d()
    snapshotLoad3dState(makeNode(), load3d)
    expect(load3d.stopRecording).toHaveBeenCalledOnce()
  })

  it('returns model_3d_info as a single-element list when a model is loaded', () => {
    const info = { transform: { position: [1, 2, 3] } }
    const result = snapshotLoad3dState(
      makeNode(),
      makeLoad3d({ modelInfo: info }),
    )
    expect(result.model_3d_info).toEqual([info])
  })

  it('attaches the applied animation frame to the model entry', () => {
    const info = { transform: { position: [1, 2, 3] } }
    const result = snapshotLoad3dState(
      makeNode(),
      makeLoad3d({ modelInfo: info, animation: { clip: 2, time: 0.75 } }),
    )
    expect(result.model_3d_info).toEqual([
      { ...info, animation: { clip: 2, time: 0.75 } },
    ])
  })

  it('returns an empty model_3d_info list when no model is loaded', () => {
    const result = snapshotLoad3dState(
      makeNode(),
      makeLoad3d({ modelInfo: null }),
    )
    expect(result.model_3d_info).toEqual([])
  })

  describe('with reactive node.properties (node data store proxy)', () => {
    it('records the camera state without notifying Camera Config watchers', async () => {
      const props = reactive<Record<string, unknown>>({
        'Camera Config': { cameraType: 'perspective', fov: 75, state: null },
      })
      const node = { properties: props } as unknown as LGraphNode
      let triggers = 0
      watch(
        () => props['Camera Config'],
        () => {
          triggers++
        },
        { deep: true },
      )

      const result = snapshotLoad3dState(node, makeLoad3d())
      await nextTick()

      expect(triggers).toBe(0)
      expect(result.camera_info).toBe(baseCameraState)
      expect(
        (toRaw(props)['Camera Config'] as Record<string, unknown>).state,
      ).toBe(baseCameraState)
    })

    it('creates Camera Config without notifying watchers when it is absent', async () => {
      const props = reactive<Record<string, unknown>>({})
      const node = { properties: props } as unknown as LGraphNode
      let triggers = 0
      watch(
        () => props['Camera Config'],
        () => {
          triggers++
        },
        { deep: true },
      )

      snapshotLoad3dState(node, makeLoad3d({ fov: 42 }))
      await nextTick()

      expect(triggers).toBe(0)
      expect(toRaw(props)['Camera Config']).toMatchObject({
        cameraType: 'perspective',
        fov: 42,
        state: baseCameraState,
      })
    })
  })
})
