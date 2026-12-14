import { defineStore } from 'pinia'
import { shallowReactive } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogService } from '@/services/dialogService'
import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

/** Which root graphs have an open error overlay; it shows only while its root is on screen. Callers open it only for the root on screen. */
export const useErrorOverlayStore = defineStore('errorOverlay', () => {
  const openRootGraphIds = shallowReactive(new Set<RootGraphId>())

  function showsErrorsTab(): boolean {
    return useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')
  }

  function isErrorOverlayOpenFor(rootGraphId: RootGraphId | undefined) {
    return rootGraphId !== undefined && openRootGraphIds.has(rootGraphId)
  }

  function showErrorOverlay(rootGraphId: RootGraphId) {
    openRootGraphIds.add(rootGraphId)
  }

  function dismissErrorOverlay(rootGraphId: RootGraphId | undefined) {
    if (rootGraphId !== undefined) openRootGraphIds.delete(rootGraphId)
  }

  function showErrorOverlayIfErrorsTabShown(rootGraphId: RootGraphId) {
    if (showsErrorsTab()) showErrorOverlay(rootGraphId)
  }

  function showExecutionError(
    rootGraphId: RootGraphId,
    detail: ExecutionErrorWsMessage
  ) {
    if (showsErrorsTab()) {
      showErrorOverlay(rootGraphId)
    } else {
      useDialogService().showExecutionErrorDialog(detail)
    }
  }

  return {
    isErrorOverlayOpenFor,
    showErrorOverlay,
    showErrorOverlayIfErrorsTabShown,
    showExecutionError,
    dismissErrorOverlay
  }
})
