import { toRaw } from 'vue'

import type Load3d from '@comfyorg/viewport3d/load3d/Load3d'
import type {
  CameraConfig,
  CameraState,
  Model3DInfo
} from '@comfyorg/viewport3d/load3d/interfaces'
import type { LightInfoLight } from '@comfyorg/viewport3d/lightInfo/types'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

type Load3dSerializedBase = {
  camera_info: CameraState | null
  model_3d_info: Model3DInfo
  light_info: LightInfoLight[]
}

export function snapshotLoad3dState(
  node: LGraphNode,
  load3d: Load3d
): Load3dSerializedBase {
  const properties = toRaw(node.properties)
  const cameraConfig: CameraConfig = (properties['Camera Config'] as
    | CameraConfig
    | undefined) || {
    cameraType: load3d.getCurrentCameraType(),
    fov: load3d.cameraManager.perspectiveCamera.fov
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
    light_info: load3d.getLightInfo()
  }
}
