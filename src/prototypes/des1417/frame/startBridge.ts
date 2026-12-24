import { until } from '@vueuse/core'

import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'

import { createBridge } from './createBridge'

let instance: ReturnType<typeof createBridge> | undefined

export const bridge = () => instance

/** Opens the story's two tabs, with a failed run in the first one. */
export async function startBridge(): Promise<void> {
  const workflowStore = useWorkflowStore()
  const service = useWorkflowService()
  await until(() => useCanvasStore().canvas).toBeTruthy()
  await until(() => workflowStore.activeWorkflow).toBeTruthy()
  const blank = workflowStore.activeWorkflow

  instance = createBridge()
  await instance.openWorkflow('Product shot')
  await instance.openWorkflow('Upscale 4x')
  await instance.openWorkflow('Product shot')
  if (blank) await service.closeWorkflow(blank, { warnIfUnsaved: false })
  await useApp().queuePrompt(0)
  window.des1417Bridge = instance
}
