import { until } from '@vueuse/core'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import { createBridge } from './createBridge'

let instance: ReturnType<typeof createBridge> | undefined

export const bridge = () => instance

/** Gives the page around ComfyUI its bridge, once ComfyUI has loaded. */
export async function startBridge(): Promise<void> {
  await until(() => useCanvasStore().canvas).toBeTruthy()
  await until(() => useWorkflowStore().activeWorkflow).toBeTruthy()
  instance = createBridge()
  window.des1417Bridge = instance
}
