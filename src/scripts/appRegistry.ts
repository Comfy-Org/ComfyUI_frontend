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
  // oxlint-disable-next-line comfy/no-new-error-throw
  if (!instance) throw new Error('ComfyApp accessed before registerApp')
  return instance
}
