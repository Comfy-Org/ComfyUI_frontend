import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'

export function useFullPageSidebarVisible(): ComputedRef<boolean> {
  const sidebarTabStore = useSidebarTabStore()
  const settingStore = useSettingStore()
  const workspaceStore = useWorkspaceStore()
  const canvasStore = useCanvasStore()
  const { isBuilderMode } = useAppMode()

  return computed(
    () =>
      Boolean(sidebarTabStore.activeSidebarTab?.fullPage) &&
      settingStore.get('Comfy.UseNewMenu') !== 'Disabled' &&
      !isBuilderMode.value &&
      !workspaceStore.focusMode &&
      !canvasStore.isPickingNodes
  )
}
