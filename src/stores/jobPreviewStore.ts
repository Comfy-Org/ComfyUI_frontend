import { defineStore } from 'pinia'
import { computed, onScopeDispose, readonly, ref, watch } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { currentQueueScope } from '@/platform/queue/services/queueScope'
import type { JobId } from '@comfyorg/api-client/executionTypes'
import {
  releaseSharedObjectUrl,
  retainSharedObjectUrl
} from '@/utils/objectUrlUtil'

type PromptPreviewMap = Record<JobId, string>
interface NodePromptPreview {
  url: string
  nodeId?: string
}

export const useJobPreviewStore = defineStore('jobPreview', () => {
  const settingStore = useSettingStore()
  const nodePreviewsByPromptId = ref<Record<JobId, NodePromptPreview>>({})
  const scopeByPromptId = new Map<JobId, string>()

  function previewScope(promptId: JobId) {
    return scopeByPromptId.get(promptId)
  }

  const previewMethod = computed(() =>
    settingStore.get('Comfy.Execution.PreviewMethod')
  )
  const isPreviewEnabled = computed(() => previewMethod.value !== 'none')

  const previewsByPromptId = computed(() => {
    const result: PromptPreviewMap = {}
    for (const [k, v] of Object.entries(nodePreviewsByPromptId.value)) {
      result[k] = v.url
    }
    return result
  })

  function setPreviewUrl(
    promptId: JobId | undefined,
    url: string,
    nodeId?: string
  ) {
    if (!promptId || !isPreviewEnabled.value) return
    scopeByPromptId.set(promptId, currentQueueScope())
    const current = nodePreviewsByPromptId.value[promptId]
    if (promptId in nodePreviewsByPromptId.value) {
      if (current.url === url) return
      releaseSharedObjectUrl(current.url)
    }
    retainSharedObjectUrl(url)
    nodePreviewsByPromptId.value = {
      ...nodePreviewsByPromptId.value,
      [promptId]: { url, nodeId }
    }
  }

  function clearPreview(promptId: JobId | undefined) {
    if (!promptId) return
    if (!(promptId in nodePreviewsByPromptId.value)) return
    scopeByPromptId.delete(promptId)
    const current = nodePreviewsByPromptId.value[promptId]
    releaseSharedObjectUrl(current.url)
    const next = { ...nodePreviewsByPromptId.value }
    delete next[promptId]
    nodePreviewsByPromptId.value = next
  }

  function clearAllPreviews() {
    for (const { url } of Object.values(nodePreviewsByPromptId.value)) {
      releaseSharedObjectUrl(url)
    }
    nodePreviewsByPromptId.value = {}
    scopeByPromptId.clear()
  }

  watch(isPreviewEnabled, (enabled) => {
    if (!enabled) clearAllPreviews()
  })
  onScopeDispose(clearAllPreviews)

  return {
    nodePreviewsByPromptId: readonly(nodePreviewsByPromptId),
    previewsByPromptId,
    isPreviewEnabled,
    setPreviewUrl,
    previewScope,
    clearPreview,
    clearAllPreviews
  }
})
