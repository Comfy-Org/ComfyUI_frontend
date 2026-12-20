import { computed, onUnmounted, watch } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { api } from '@/scripts/api'

export function useWorkflowAutoSave() {
  const workflowStore = useWorkflowStore()
  const settingStore = useSettingStore()
  const workflowService = useWorkflowService()
  const { canWriteWorkflow } = useProjectPermissions()

  const autoSaveSetting = computed(() =>
    settingStore.get('Comfy.Workflow.AutoSave'),
  )
  const autoSaveDelay = computed(() =>
    settingStore.get('Comfy.Workflow.AutoSaveDelay'),
  )

  let autoSaveTimeout: NodeJS.Timeout | null = null
  let isSaving = false
  let needsAutoSave = false

  function scheduleAutoSave() {
    if (autoSaveTimeout) {
      clearTimeout(autoSaveTimeout)
      autoSaveTimeout = null
    }

    if (autoSaveSetting.value === 'after delay') {
      if (isSaving) {
        needsAutoSave = true
        return
      }
      const delay = autoSaveDelay.value
      autoSaveTimeout = setTimeout(async () => {
        const activeWorkflow = workflowStore.activeWorkflow
        if (
          activeWorkflow?.isModified &&
          activeWorkflow.isPersisted &&
          canWriteWorkflow(activeWorkflow)
        ) {
          if (activeWorkflow.changeTracker.hasPreview) {
            scheduleAutoSave()
            return
          }
          try {
            isSaving = true
            await workflowService.saveWorkflow(activeWorkflow)
          } catch (err) {
            console.error('Auto save failed:', err)
          } finally {
            isSaving = false
            if (needsAutoSave) {
              needsAutoSave = false
              scheduleAutoSave()
            }
          }
        }
      }, delay)
    }
  }

  watch(
    autoSaveSetting,
    (newSetting) => {
      if (autoSaveTimeout) {
        clearTimeout(autoSaveTimeout)
        autoSaveTimeout = null
      }

      if (
        newSetting === 'after delay' &&
        workflowStore.activeWorkflow?.isModified
      ) {
        scheduleAutoSave()
      }
    },
    { immediate: true },
  )

  const onGraphChanged = () => {
    scheduleAutoSave()
  }

  api.addEventListener('graphChanged', onGraphChanged)

  onUnmounted(() => {
    if (autoSaveTimeout) {
      clearTimeout(autoSaveTimeout)
      autoSaveTimeout = null
    }
    api.removeEventListener('graphChanged', onGraphChanged)
  })
}
