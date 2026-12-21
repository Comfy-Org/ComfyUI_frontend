import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GizmoManager } from './GizmoManager'

const {
  mockSetMode,
  mockAttach,
  mockDetach,
  mockGetHelper,
  mockDispose,
  transformControlsInstances,
  omitGetPointer,
} = vi.hoisted(() => ({
  mockSetMode: vi.fn(),
  mockAttach: vi.fn(),
  mockDetach: vi.fn(),
  mockGetHelper: vi.fn(),
  mockDispose: vi.fn(),
  transformControlsInstances: [] as unknown[],
  omitGetPointer: { value: false },
}))

vi.mock(import('three/examples/jsm/controls/TransformControls'), () => {
  class TransformControls {
    enabled = true
    dragging = false
    axis: string | null = null
    camera: THREE.Camera
    _getPointer?: (event: PointerEvent) => {
      x: number
      y: number
      button: number
    }
    private listeners = new Map<string, ((e: unknown) => void)[]>()

    constructor(camera: THREE.Camera) {
      this.camera = camera
      if (!omitGetPointer.value) {
        this._getPointer = (event) => ({ x: 0, y: 0, button: event.button })
      }
      transformControlsInstances.push(this)
    }

    addEventListener(event: string, cb: (e: unknown) => void) {
      if (!this.listeners.has(event)) this.listeners.set(event, [])
      this.listeners.get(event)!.push(cb)
    }

    setMode = mockSetMode
    attach = mockAttach
    detach = mockDetach
    getHelper = mockGetHelper
    dispose = mockDispose

    emit(event: string, data: unknown) {
      for (const cb of this.listeners.get(event) ?? []) cb(data)
    }
  }
  return { TransformControls: fromAny(TransformControls) }
})

vi.mock(import('three/examples/jsm/controls/OrbitControls'), () => {
  class OrbitControls {
    enabled = true
  }
  return { OrbitControls: fromAny(OrbitControls) }
})

function makeMockOrbitControls() {
  return fromPartial<OrbitControls>({ enabled: true })
}

describe('GizmoManager', () => {
  let scene: THREE.Scene
  let interactionElement: HTMLElement
  let camera: THREE.PerspectiveCamera
  let orbitControls: ReturnType<typeof makeMockOrbitControls>
  let manager: GizmoManager
  let onTransformChange: () => void
  let mockHelper: THREE.Object3D

  beforeEach(() => {
    transformControlsInstances.length = 0
    omitGetPointer.value = false

    scene = new THREE.Scene()
    interactionElement = document.createElement('div')
    camera = new THREE.PerspectiveCamera()
    orbitControls = makeMockOrbitControls()
    onTransformChange = vi.fn()

    mockHelper = new THREE.Object3D()
    mockHelper.name = ''
    mockHelper.renderOrder = 0
    mockGetHelper.mockReturnValue(mockHelper)

    manager = new GizmoManager(
      scene,
      interactionElement,
      orbitControls,
      () => camera,
      onTransformChange,
    )
  })

  describe('setPointerNdcSource', () => {
    type PointerNdc = { x: number; y: number; button: number }
    function lastControls() {
      return transformControlsInstances.at(-1) as {
        dragging: boolean
        _getPointer?: (event: PointerEvent) => PointerNdc
      }
    }
    function getPointerOverride() {
      return lastControls()._getPointer
    }

    it('routes TransformControls pointer NDC through the injected source', () => {
      manager.init()
      manager.setPointerNdcSource((clientX, clientY) => ({
        x: clientX / 100,
        y: clientY / 100,
        inside: true,
      }))

      const pointer = getPointerOverride()!({
        clientX: 50,
        clientY: -25,
        button: 2,
      } as PointerEvent)

      expect(pointer).toEqual({ x: 0.5, y: -0.25, button: 2 })
    })

    it('maps unmappable points to an off-screen pointer', () => {
      manager.init()
      manager.setPointerNdcSource(() => null)

      const pointer = getPointerOverride()!({
        clientX: 0,
        clientY: 0,
        button: 0,
      } as PointerEvent)

      expect(pointer).toEqual({ x: 10, y: 10, button: 0 })
    })

    it('maps points outside the viewport to an off-screen pointer while not dragging', () => {
      manager.init()
      manager.setPointerNdcSource(() => ({ x: -1.2, y: 0.4, inside: false }))

      const pointer = getPointerOverride()!({
        clientX: 0,
        clientY: 0,
        button: 0,
      } as PointerEvent)

      expect(pointer).toEqual({ x: 10, y: 10, button: 0 })
    })

    it('keeps the unclamped NDC for points outside the viewport mid-drag', () => {
      manager.init()
      manager.setPointerNdcSource(() => ({ x: -1.2, y: 0.4, inside: false }))
      lastControls().dragging = true

      const pointer = getPointerOverride()!({
        clientX: 0,
        clientY: 0,
        button: -1,
      } as PointerEvent)

      expect(pointer).toEqual({ x: -1.2, y: 0.4, button: -1 })
    })

    it('applies a source registered before init once init runs', () => {
      manager.setPointerNdcSource(() => ({ x: 0.5, y: 0.5, inside: true }))
      manager.init()

      const pointer = getPointerOverride()!({
        clientX: 0,
        clientY: 0,
        button: 1,
      } as PointerEvent)

      expect(pointer).toEqual({ x: 0.5, y: 0.5, button: 1 })
    })

    it('delegates to the stock mapping until a source is registered', () => {
      manager.init()

      const stock = getPointerOverride()!({
        clientX: 40,
        clientY: 60,
        button: 2,
      } as PointerEvent)
      expect(stock).toEqual({ x: 0, y: 0, button: 2 })

      manager.setPointerNdcSource(() => ({ x: 0.5, y: -0.25, inside: true }))

      const mapped = getPointerOverride()!({
        clientX: 40,
        clientY: 60,
        button: 2,
      } as PointerEvent)
      expect(mapped).toEqual({ x: 0.5, y: -0.25, button: 2 })
    })

    it('warns and skips the override when _getPointer is missing at init', () => {
      omitGetPointer.value = true
      manager.setPointerNdcSource(() => ({ x: 0.5, y: 0.5, inside: true }))

      manager.init()

      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('_getPointer'),
      )
      expect(lastControls()._getPointer).toBeUndefined()
    })
  })

  describe('scale drag', () => {
    type DragControls = {
      dragging: boolean
      axis: string | null
      _getPointer: (event: PointerEvent) => unknown
      emit: (event: string, data: unknown) => void
    }

    function startDrag(mode: 'scale' | 'translate', axis: string) {
      manager.init()
      manager.setPointerNdcSource((clientX, clientY) => ({
        x: clientX,
        y: clientY,
        inside: true,
      }))
      const model = new THREE.Object3D()
      model.scale.set(2, 2, 2)
      manager.setupForModel(model)
      manager.setEnabled(true)
      manager.setMode(mode)
      const controls = transformControlsInstances.at(-1) as DragControls
      controls.axis = axis
      controls._getPointer(
        fromPartial<PointerEvent>({ clientX: 100, clientY: 100, button: 0 }),
      )
      controls.dragging = true
      controls.emit('mouseDown', { mode })

      function move(clientX: number, clientY: number, shiftKey = false) {
        return controls._getPointer(
          fromPartial<PointerEvent>({ clientX, clientY, shiftKey, button: -1 }),
        )
      }
      function objectChange() {
        controls.emit('objectChange', {})
      }
      return { model, move, objectChange }
    }

    it.for([
      { name: 'right grows', to: [220, 100], factor: Math.E },
      { name: 'down shrinks', to: [100, 220], factor: 1 / Math.E },
      {
        name: 'far left stays positive',
        to: [-2300, 100],
        factor: Math.exp(-20),
      },
    ])('uniform handle: $name', ({ to, factor }) => {
      const { model, move, objectChange } = startDrag('scale', 'XYZ')
      move(to[0], to[1])
      model.scale.set(-50, -50, -50)
      objectChange()

      expect(model.scale.x).toBeCloseTo(2 * factor, 10)
      expect(model.scale.y).toBeCloseTo(2 * factor, 10)
      expect(model.scale.z).toBeCloseTo(2 * factor, 10)
      expect(model.scale.x).toBeGreaterThan(0)
    })

    it('keeps the start sign when an axis drag crosses the origin', () => {
      const { model, move, objectChange } = startDrag('scale', 'X')
      move(40, 100)
      model.scale.set(-3, 2, 2)
      objectChange()

      expect(model.scale.toArray()).toEqual([0.001, 2, 2])
    })

    it('moves the virtual pointer at a tenth of the speed while Shift is held', () => {
      const { model, move, objectChange } = startDrag('scale', 'XYZ')
      move(160, 100)
      const pointer = move(220, 100, true)
      objectChange()

      expect(pointer).toEqual({ x: 166, y: 100, button: -1 })
      expect(model.scale.x).toBeCloseTo(2 * Math.exp(66 / 120), 10)
    })

    it('leaves translate drags to TransformControls', () => {
      const { model, move, objectChange } = startDrag('translate', 'X')
      const pointer = move(220, 100, true)
      model.scale.set(-3, 2, 2)
      objectChange()

      expect(pointer).toEqual({ x: 220, y: 100, button: -1 })
      expect(model.scale.toArray()).toEqual([-3, 2, 2])
    })
  })

  describe('init', () => {
    it('adds helper to scene with correct name and render order', () => {
      manager.init()

      expect(mockGetHelper).toHaveBeenCalled()
      expect(mockHelper.name).toBe('GizmoTransformControls')
      expect(mockHelper.renderOrder).toBe(999)
      expect(scene.children).toContain(mockHelper)
    })
  })

  describe('setupForModel', () => {
    it('attaches to model and stores initial transform when enabled', () => {
      manager.init()
      manager.setEnabled(true)

      const model = new THREE.Object3D()
      model.position.set(1, 2, 3)
      model.rotation.set(0.1, 0.2, 0.3)

      manager.setupForModel(model)

      expect(mockDetach).toHaveBeenCalled()
      expect(mockAttach).toHaveBeenCalledWith(model)
      expect(mockSetMode).toHaveBeenCalledWith('translate')
    })

    it('does not attach when disabled', () => {
      manager.init()

      const model = new THREE.Object3D()
      manager.setupForModel(model)

      expect(mockAttach).not.toHaveBeenCalled()
    })

    it('does nothing before init', () => {
      const model = new THREE.Object3D()
      manager.setupForModel(model)

      expect(mockDetach).not.toHaveBeenCalled()
    })
  })

  describe('setEnabled', () => {
    it('attaches to target when enabled with a target', () => {
      manager.init()
      const model = new THREE.Object3D()
      manager.setupForModel(model)

      vi.mocked(mockAttach).mockClear()
      manager.setEnabled(true)

      expect(mockAttach).toHaveBeenCalledWith(model)
      expect(manager.isEnabled()).toBe(true)
    })

    it('detaches when disabled', () => {
      manager.init()
      const model = new THREE.Object3D()
      manager.setupForModel(model)
      manager.setEnabled(true)

      vi.mocked(mockDetach).mockClear()
      manager.setEnabled(false)

      expect(mockDetach).toHaveBeenCalled()
      expect(manager.isEnabled()).toBe(false)
    })

    it('does nothing before init', () => {
      manager.setEnabled(true)
      expect(mockAttach).not.toHaveBeenCalled()
    })
  })

  describe('detach', () => {
    it('detaches and clears target', () => {
      manager.init()
      const model = new THREE.Object3D()
      manager.setupForModel(model)
      manager.setEnabled(true)

      vi.mocked(mockDetach).mockClear()
      manager.detach()

      expect(mockDetach).toHaveBeenCalled()
      expect(manager.isEnabled()).toBe(false)
    })
  })

  describe('setMode / getMode', () => {
    it('defaults to translate', () => {
      expect(manager.getMode()).toBe('translate')
    })

    it('switches to rotate', () => {
      manager.init()
      manager.setMode('rotate')

      expect(manager.getMode()).toBe('rotate')
      expect(mockSetMode).toHaveBeenCalledWith('rotate')
    })

    it('stores mode before init', () => {
      manager.setMode('rotate')
      expect(manager.getMode()).toBe('rotate')
    })
  })

  describe('reset', () => {
    it('restores initial position, rotation, and scale', () => {
      manager.init()
      const model = new THREE.Object3D()
      model.position.set(1, 2, 3)
      model.rotation.set(0.1, 0.2, 0.3)
      model.scale.set(2, 2, 2)

      manager.setupForModel(model)

      model.position.set(10, 20, 30)
      model.rotation.set(1, 2, 3)
      model.scale.set(5, 5, 5)

      manager.reset()

      expect(model.position.x).toBeCloseTo(1)
      expect(model.position.y).toBeCloseTo(2)
      expect(model.position.z).toBeCloseTo(3)
      expect(model.rotation.x).toBeCloseTo(0.1)
      expect(model.rotation.y).toBeCloseTo(0.2)
      expect(model.rotation.z).toBeCloseTo(0.3)
      expect(model.scale.x).toBeCloseTo(2)
      expect(model.scale.y).toBeCloseTo(2)
      expect(model.scale.z).toBeCloseTo(2)
    })

    it('does nothing without a target', () => {
      manager.init()
      expect(() => manager.reset()).not.toThrow()
    })

    it('invokes onTransformChange after resetting', () => {
      manager.init()
      const model = new THREE.Object3D()
      model.position.set(1, 2, 3)
      manager.setupForModel(model)

      expect(onTransformChange).not.toHaveBeenCalled()

      manager.reset()

      expect(onTransformChange).toHaveBeenCalledOnce()
    })
  })

  describe('applyTransform', () => {
    it('sets position and rotation on target', () => {
      manager.init()
      const model = new THREE.Object3D()
      manager.setupForModel(model)

      manager.applyTransform({ x: 5, y: 6, z: 7 }, { x: 0.5, y: 0.6, z: 0.7 })

      expect(model.position.x).toBeCloseTo(5)
      expect(model.position.y).toBeCloseTo(6)
      expect(model.position.z).toBeCloseTo(7)
      expect(model.rotation.x).toBeCloseTo(0.5)
      expect(model.rotation.y).toBeCloseTo(0.6)
      expect(model.rotation.z).toBeCloseTo(0.7)
    })

    it('applies scale when provided', () => {
      manager.init()
      const model = new THREE.Object3D()
      manager.setupForModel(model)

      manager.applyTransform(
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 0 },
        { x: 2, y: 3, z: 4 },
      )

      expect(model.scale.x).toBeCloseTo(2)
      expect(model.scale.y).toBeCloseTo(3)
      expect(model.scale.z).toBeCloseTo(4)
    })

    it('does nothing without a target', () => {
      manager.init()
      expect(() =>
        manager.applyTransform({ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0 }),
      ).not.toThrow()
    })
  })

  describe('applyModelTransform', () => {
    it('sets position, quaternion, and scale on target and notifies', () => {
      manager.init()
      const model = new THREE.Object3D()
      manager.setupForModel(model)

      manager.applyModelTransform({
        position: { x: 1, y: 2, z: 3 },
        quaternion: { x: 0.1, y: 0.2, z: 0.3, w: 0.92 },
        scale: { x: 2, y: 2, z: 2 },
      })

      expect(model.position.x).toBeCloseTo(1)
      expect(model.position.y).toBeCloseTo(2)
      expect(model.position.z).toBeCloseTo(3)
      expect(model.quaternion.x).toBeCloseTo(0.1)
      expect(model.quaternion.y).toBeCloseTo(0.2)
      expect(model.quaternion.z).toBeCloseTo(0.3)
      expect(model.quaternion.w).toBeCloseTo(0.92)
      expect(model.scale.x).toBeCloseTo(2)
      expect(onTransformChange).toHaveBeenCalledOnce()
    })

    it('does nothing without a target', () => {
      manager.init()
      expect(() =>
        manager.applyModelTransform({
          position: { x: 0, y: 0, z: 0 },
          quaternion: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
        }),
      ).not.toThrow()
    })
  })

  describe('getTransform', () => {
    it('returns current target transform', () => {
      manager.init()
      const model = new THREE.Object3D()
      model.position.set(1, 2, 3)
      model.rotation.set(0.1, 0.2, 0.3)
      model.scale.set(4, 5, 6)
      manager.setupForModel(model)

      const transform = manager.getTransform()

      expect(transform.position).toEqual({ x: 1, y: 2, z: 3 })
      expect(transform.rotation.x).toBeCloseTo(0.1)
      expect(transform.rotation.y).toBeCloseTo(0.2)
      expect(transform.rotation.z).toBeCloseTo(0.3)
      expect(transform.scale).toEqual({ x: 4, y: 5, z: 6 })
    })

    it('returns zero/identity when no target', () => {
      const transform = manager.getTransform()

      expect(transform.position).toEqual({ x: 0, y: 0, z: 0 })
      expect(transform.rotation).toEqual({ x: 0, y: 0, z: 0 })
      expect(transform.scale).toEqual({ x: 1, y: 1, z: 1 })
    })
  })

  describe('getModelInfo', () => {
    it('returns the full transform payload for the target object', () => {
      manager.init()
      const model = new THREE.Object3D()
      model.name = 'my-model'
      model.position.set(1, 2, 3)
      model.rotation.set(0.1, 0.2, 0.3)
      model.scale.set(4, 5, 6)
      manager.setupForModel(model)

      const info = manager.getModelInfo()

      expect(info).not.toBeNull()
      expect(info!.position).toEqual({ x: 1, y: 2, z: 3 })
      expect(info!.quaternion.w).toBeCloseTo(model.quaternion.w)
      expect(info!.scale).toEqual({ x: 4, y: 5, z: 6 })
    })

    it('returns null when there is no target', () => {
      manager.init()
      expect(manager.getModelInfo()).toBeNull()
    })
  })

  describe('removeFromScene / ensureHelperInScene', () => {
    it('removes helper from scene', () => {
      manager.init()
      expect(scene.children).toContain(mockHelper)

      manager.removeFromScene()

      expect(scene.children).not.toContain(mockHelper)
    })

    it('restores helper to scene', () => {
      manager.init()
      manager.removeFromScene()

      manager.ensureHelperInScene()

      expect(scene.children).toContain(mockHelper)
    })
  })

  describe('dispose', () => {
    it('removes helper, detaches, and disposes controls', () => {
      manager.init()
      scene.add(mockHelper)

      manager.dispose()

      expect(mockDetach).toHaveBeenCalled()
      expect(mockDispose).toHaveBeenCalled()
    })

    it('is safe to call before init', () => {
      expect(() => manager.dispose()).not.toThrow()
    })
  })

  describe('ensureHelperInScene', () => {
    it('re-adds helper if it was removed from its parent', () => {
      manager.init()
      // Simulate helper being removed from scene
      scene.remove(mockHelper)
      expect(scene.children).not.toContain(mockHelper)

      // setEnabled triggers ensureHelperInScene internally
      const model = new THREE.Object3D()
      manager.setupForModel(model)
      manager.setEnabled(true)

      expect(scene.children).toContain(mockHelper)
    })
  })
})
