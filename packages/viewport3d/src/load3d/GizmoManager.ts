import type { Point2D, Vector3 } from '@comfyorg/shared-frontend-utils/geometry'
import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls'

import {
  advanceVirtualPointer,
  clampScaleToStart,
  uniformScaleFactor,
} from './gizmoScale'
import type { GizmoMode, Model3DTransform } from './interfaces'
import type { PointerNdcSource } from './load3dViewport'

const OFF_SCREEN_POINTER_NDC = { x: 10, y: 10 }

interface ScaleDrag {
  axis: string
  startScale: THREE.Vector3
  pressPx: Point2D
  virtualPx: Point2D
}

export class GizmoManager {
  private transformControls: TransformControls | null = null
  private targetObject: THREE.Object3D | null = null
  private initialPosition: THREE.Vector3 = new THREE.Vector3()
  private initialRotation: THREE.Euler = new THREE.Euler()
  private initialScale: THREE.Vector3 = new THREE.Vector3(1, 1, 1)
  private enabled: boolean = false
  private activeCamera: THREE.Camera
  private mode: GizmoMode = 'translate'
  private scene: THREE.Scene
  private interactionElement: HTMLElement
  private orbitControls: OrbitControls
  private onTransformChange?: () => void
  private getPointerNdc?: PointerNdcSource
  private lastPointerPx: Point2D | null = null
  private scaleDrag: ScaleDrag | null = null

  constructor(
    scene: THREE.Scene,
    interactionElement: HTMLElement,
    orbitControls: OrbitControls,
    getActiveCamera: () => THREE.Camera,
    onTransformChange?: () => void,
  ) {
    this.scene = scene
    this.interactionElement = interactionElement
    this.orbitControls = orbitControls
    this.activeCamera = getActiveCamera()
    this.onTransformChange = onTransformChange
  }

  init(): void {
    this.transformControls = new TransformControls(
      this.activeCamera,
      this.interactionElement,
    )

    this.transformControls.addEventListener('dragging-changed', (event) => {
      this.orbitControls.enabled = !event.value
      if (!event.value && this.onTransformChange) {
        this.onTransformChange()
      }
    })

    this.transformControls.addEventListener('mouseDown', (event) => {
      this.scaleDrag = event.mode === 'scale' ? this.beginScaleDrag() : null
    })
    this.transformControls.addEventListener('objectChange', () => {
      this.applyScaleDrag()
    })
    this.transformControls.addEventListener('mouseUp', () => {
      this.scaleDrag = null
    })

    this.installPointerNdcOverride()

    const helper = this.transformControls.getHelper()
    helper.name = 'GizmoTransformControls'
    helper.renderOrder = 999
    this.scene.add(helper)
  }

  setPointerNdcSource(getPointerNdc: PointerNdcSource): void {
    this.getPointerNdc = getPointerNdc
  }

  private installPointerNdcOverride(): void {
    if (!this.transformControls) return
    const transformControls = this.transformControls
    const controls = transformControls as unknown as {
      _getPointer?: (event: PointerEvent) => Point2D & {
        button: number
      }
    }
    const original = controls._getPointer
    if (typeof original !== 'function') {
      console.warn(
        'TransformControls no longer exposes _getPointer; letterbox-aware gizmo pointer mapping is disabled.',
      )
      return
    }
    controls._getPointer = (event: PointerEvent) => {
      const pointerPx = this.trackPointer(event)
      if (!this.getPointerNdc) return original.call(transformControls, event)
      const ndc = this.getPointerNdc(pointerPx.x, pointerPx.y)
      if (!ndc || (!ndc.inside && !transformControls.dragging)) {
        return { ...OFF_SCREEN_POINTER_NDC, button: event.button }
      }
      return { x: ndc.x, y: ndc.y, button: event.button }
    }
  }

  private trackPointer(event: PointerEvent): Point2D {
    const raw = { x: event.clientX, y: event.clientY }
    const previous = this.lastPointerPx
    this.lastPointerPx = raw
    if (!this.transformControls?.dragging) this.scaleDrag = null
    if (!this.scaleDrag || !previous) return raw
    this.scaleDrag = {
      ...this.scaleDrag,
      virtualPx: advanceVirtualPointer(
        this.scaleDrag.virtualPx,
        { x: raw.x - previous.x, y: raw.y - previous.y },
        Boolean(this.getPointerNdc) && event.shiftKey,
      ),
    }
    return this.scaleDrag.virtualPx
  }

  private beginScaleDrag(): ScaleDrag | null {
    const axis = this.transformControls?.axis
    if (!axis || !this.targetObject || !this.lastPointerPx) return null
    return {
      axis,
      startScale: this.targetObject.scale.clone(),
      pressPx: this.lastPointerPx,
      virtualPx: this.lastPointerPx,
    }
  }

  private applyScaleDrag(): void {
    const drag = this.scaleDrag
    const object = this.targetObject
    if (!drag || !object || !this.transformControls?.dragging) return
    if (drag.axis === 'XYZ') {
      const factor = uniformScaleFactor({
        x: drag.virtualPx.x - drag.pressPx.x,
        y: drag.virtualPx.y - drag.pressPx.y,
      })
      object.scale.copy(drag.startScale).multiplyScalar(factor)
      return
    }
    const clamped = clampScaleToStart(object.scale, drag.startScale, drag.axis)
    object.scale.set(clamped.x, clamped.y, clamped.z)
  }

  setupForModel(model: THREE.Object3D): void {
    if (!this.transformControls) return

    this.ensureHelperInScene()

    this.transformControls.detach()
    this.transformControls.enabled = false

    this.targetObject = model
    this.initialPosition.copy(model.position)
    this.initialRotation.copy(model.rotation)
    this.initialScale.copy(model.scale)

    if (this.enabled) {
      this.transformControls.attach(model)
      this.transformControls.setMode(this.mode)
      this.transformControls.enabled = true
    }
  }

  detach(): void {
    this.enabled = false
    if (this.transformControls) {
      this.transformControls.detach()
      this.transformControls.enabled = false
    }
    this.targetObject = null
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled

    if (!this.transformControls) return

    this.ensureHelperInScene()

    if (enabled && this.targetObject) {
      this.transformControls.attach(this.targetObject)
      this.transformControls.setMode(this.mode)
      this.transformControls.enabled = true
    } else {
      this.transformControls.detach()
      this.transformControls.enabled = false
    }
  }

  ensureHelperInScene(): void {
    if (!this.transformControls) return
    const helper = this.transformControls.getHelper()
    if (!helper.parent) {
      this.scene.add(helper)
    }
  }

  removeFromScene(): void {
    if (!this.transformControls) return
    const helper = this.transformControls.getHelper()
    if (helper.parent) {
      helper.parent.remove(helper)
    }
  }

  isEnabled(): boolean {
    return this.enabled
  }

  updateCamera(camera: THREE.Camera): void {
    this.activeCamera = camera
    if (this.transformControls) {
      this.transformControls.camera = camera
    }
  }

  setMode(mode: GizmoMode): void {
    this.mode = mode

    if (this.transformControls) {
      this.transformControls.setMode(mode)
    }
  }

  getMode(): GizmoMode {
    return this.mode
  }

  reset(): void {
    if (!this.targetObject) return

    this.targetObject.position.copy(this.initialPosition)
    this.targetObject.rotation.copy(this.initialRotation)
    this.targetObject.scale.copy(this.initialScale)
    this.onTransformChange?.()
  }

  applyTransform(position: Vector3, rotation: Vector3, scale?: Vector3): void {
    if (!this.targetObject) return
    this.targetObject.position.set(position.x, position.y, position.z)
    this.targetObject.rotation.set(rotation.x, rotation.y, rotation.z)
    if (scale) {
      this.targetObject.scale.set(scale.x, scale.y, scale.z)
    }
  }

  applyModelTransform(transform: Model3DTransform): void {
    if (!this.targetObject) return
    this.targetObject.position.set(
      transform.position.x,
      transform.position.y,
      transform.position.z,
    )
    this.targetObject.quaternion.set(
      transform.quaternion.x,
      transform.quaternion.y,
      transform.quaternion.z,
      transform.quaternion.w,
    )
    this.targetObject.scale.set(
      transform.scale.x,
      transform.scale.y,
      transform.scale.z,
    )
    this.onTransformChange?.()
  }

  getInitialTransform(): {
    position: Vector3
    rotation: Vector3
    scale: Vector3
  } {
    return {
      position: {
        x: this.initialPosition.x,
        y: this.initialPosition.y,
        z: this.initialPosition.z,
      },
      rotation: {
        x: this.initialRotation.x,
        y: this.initialRotation.y,
        z: this.initialRotation.z,
      },
      scale: {
        x: this.initialScale.x,
        y: this.initialScale.y,
        z: this.initialScale.z,
      },
    }
  }

  getTransform(): {
    position: Vector3
    rotation: Vector3
    scale: Vector3
  } {
    if (!this.targetObject) {
      return {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      }
    }

    return {
      position: {
        x: this.targetObject.position.x,
        y: this.targetObject.position.y,
        z: this.targetObject.position.z,
      },
      rotation: {
        x: this.targetObject.rotation.x,
        y: this.targetObject.rotation.y,
        z: this.targetObject.rotation.z,
      },
      scale: {
        x: this.targetObject.scale.x,
        y: this.targetObject.scale.y,
        z: this.targetObject.scale.z,
      },
    }
  }

  getModelInfo(): Model3DTransform | null {
    const object = this.targetObject
    if (!object) return null

    return {
      position: {
        x: object.position.x,
        y: object.position.y,
        z: object.position.z,
      },
      quaternion: {
        x: object.quaternion.x,
        y: object.quaternion.y,
        z: object.quaternion.z,
        w: object.quaternion.w,
      },
      scale: {
        x: object.scale.x,
        y: object.scale.y,
        z: object.scale.z,
      },
    }
  }

  dispose(): void {
    if (this.transformControls) {
      const helper = this.transformControls.getHelper()
      this.scene.remove(helper)
      this.transformControls.detach()
      this.transformControls.dispose()
      this.transformControls = null
    }

    this.targetObject = null
  }
}
