import { ref } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'

import { createGraphThumbnail } from './graphThumbnailRenderer'

const workflowThumbnails = ref<Map<string, string>>(new Map())

export const useWorkflowThumbnail = () => {
  const createMinimapPreview = (
    graph: LGraph | null | undefined,
  ): Promise<string | null> => {
    try {
      const thumbnailDataUrl = createGraphThumbnail(graph)
      return Promise.resolve(thumbnailDataUrl)
    } catch (error) {
      console.error('Failed to capture canvas thumbnail:', error)
      return Promise.resolve(null)
    }
  }

  const storeThumbnail = async (
    workflow: ComfyWorkflow,
    graph: LGraph | null | undefined,
  ) => {
    const thumbnail = await createMinimapPreview(graph)
    if (thumbnail) {
      const existingThumbnail = workflowThumbnails.value.get(workflow.key)
      if (existingThumbnail) {
        URL.revokeObjectURL(existingThumbnail)
      }
      workflowThumbnails.value.set(workflow.key, thumbnail)
    }
  }

  const getThumbnail = (workflowKey: string): string | undefined => {
    return workflowThumbnails.value.get(workflowKey)
  }

  const clearThumbnail = (workflowKey: string) => {
    const thumbnail = workflowThumbnails.value.get(workflowKey)
    if (thumbnail) {
      URL.revokeObjectURL(thumbnail)
    }
    workflowThumbnails.value.delete(workflowKey)
  }

  const clearAllThumbnails = () => {
    for (const thumbnail of workflowThumbnails.value.values()) {
      URL.revokeObjectURL(thumbnail)
    }
    workflowThumbnails.value.clear()
  }

  const moveWorkflowThumbnail = (oldKey: string, newKey: string) => {
    if (oldKey === newKey) return

    const thumbnail = workflowThumbnails.value.get(oldKey)
    if (thumbnail) {
      workflowThumbnails.value.set(newKey, thumbnail)
      workflowThumbnails.value.delete(oldKey)
    }
  }

  return {
    createMinimapPreview,
    storeThumbnail,
    getThumbnail,
    clearThumbnail,
    clearAllThumbnails,
    moveWorkflowThumbnail,
    workflowThumbnails,
  }
}
