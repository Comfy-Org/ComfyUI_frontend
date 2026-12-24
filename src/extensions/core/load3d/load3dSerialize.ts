import type { LightInfoSet } from '@comfyorg/viewport3d/lightInfo/types'
import type {
  CameraConfig,
  CameraState,
  CameraType,
  Model3DTransform,
  Model3DInfo,
  ModelAnimationState,
} from '@comfyorg/viewport3d/load3d/interfaces'
import { toRaw } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

type Load3dSerializedBase = {
  camera_info: CameraState | null
  model_3d_info: Model3DInfo
  light_info: LightInfoSet
}

interface Load3dStateSource {
  cameraManager: { perspectiveCamera: { fov: number } }
  getCameraState(): CameraState
  getCurrentCameraType(): CameraType
  getModelInfo(): Model3DTransform | null
  getAppliedAnimation(): ModelAnimationState | null
  getLightInfo(): LightInfoSet
  stopRecording(): void
}

export function snapshotLoad3dState(
  node: Pick<LGraphNode, 'properties'>,
  load3d: Load3dStateSource,
): Load3dSerializedBase {
  const properties = toRaw(node.properties)
  const cameraConfig: CameraConfig = (properties['Camera Config'] as
    | CameraConfig
    | undefined) || {
    cameraType: load3d.getCurrentCameraType(),
    fov: load3d.cameraManager.perspectiveCamera.fov,
  }
  cameraConfig.state = load3d.getCameraState()
  properties['Camera Config'] = cameraConfig

  load3d.stopRecording()

  const modelInfo = load3d.getModelInfo()
  const animation = load3d.getAppliedAnimation()
  const model_3d_info: Model3DInfo = modelInfo
    ? [animation ? { ...modelInfo, animation } : modelInfo]
    : []

  return {
    camera_info: cameraConfig.state ?? null,
    model_3d_info,
    light_info: load3d.getLightInfo(),
  }
}
