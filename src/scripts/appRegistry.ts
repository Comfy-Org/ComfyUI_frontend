import { assert } from '@comfyorg/shared-frontend-utils/assert'
import type { LGraph } from '@comfyorg/litegraph/LGraph'
import type { ComfyApp } from '@/types/comfy'

interface InternalComfyApp extends ComfyApp {
  hasPendingCamera(graph: LGraph): boolean
  frameNodesArrivingInEmptyWorkflow(graph: LGraph): void
}

let instance: InternalComfyApp | undefined

export function registerApp(app: InternalComfyApp) {
  instance = app
}

export function useApp(): InternalComfyApp {
  assert(instance, 'ComfyApp accessed before registerApp')
  return instance
}
