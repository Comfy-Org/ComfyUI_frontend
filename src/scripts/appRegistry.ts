import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { ComfyApp } from '@/types/comfy'

interface InternalComfyApp extends ComfyApp {
  setup(canvasEl: HTMLCanvasElement, signal?: AbortSignal): Promise<void>
  hasPendingCamera(graph: LGraph): boolean
  frameNodesArrivingInEmptyWorkflow(graph: LGraph): void
  disposeCanvasResize(canvas: HTMLCanvasElement): void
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
