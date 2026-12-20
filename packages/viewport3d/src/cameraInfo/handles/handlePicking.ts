import * as THREE from 'three'

const PICK_PIXEL_RADIUS = 14

interface CanvasSize {
  clientWidth: number
  clientHeight: number
}

function readHandleType(object: THREE.Object3D): string | null {
  const { handleType } = object.userData
  return typeof handleType === 'string' ? handleType : null
}

function toScreenPx(
  ndcX: number,
  ndcY: number,
  canvas: CanvasSize,
): THREE.Vector2 {
  return new THREE.Vector2(
    (ndcX + 1) * 0.5 * canvas.clientWidth,
    (1 - (ndcY + 1) * 0.5) * canvas.clientHeight,
  )
}

export function pickHandleAtPointer(
  raycaster: THREE.Raycaster,
  pointerNdc: THREE.Vector2,
  camera: THREE.Camera,
  targets: THREE.Object3D[],
  canvas: CanvasSize,
): string | null {
  if (targets.length === 0) return null

  raycaster.setFromCamera(pointerNdc, camera)
  const hits = raycaster.intersectObjects(targets, false)
  if (hits.length > 0) return readHandleType(hits[0].object)

  const pointerPx = toScreenPx(pointerNdc.x, pointerNdc.y, canvas)
  const world = new THREE.Vector3()
  let best: string | null = null
  let bestDistance = PICK_PIXEL_RADIUS
  for (const target of targets) {
    target.getWorldPosition(world)
    const view = world.clone().applyMatrix4(camera.matrixWorldInverse)
    const isBehindCamera = view.z >= 0
    if (isBehindCamera) continue
    const ndc = world.project(camera)
    const px = toScreenPx(ndc.x, ndc.y, canvas)
    const distance = px.distanceTo(pointerPx)
    if (distance < bestDistance) {
      bestDistance = distance
      best = readHandleType(target)
    }
  }
  return best
}
