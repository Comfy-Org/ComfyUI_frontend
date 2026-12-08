import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'

function isFullPageVisible(
  hasFullPageTab: boolean,
  useNewMenu: string | undefined,
  isBuilderMode: boolean,
  focusMode: boolean,
  isPickingNodes: boolean
): boolean {
  return (
    hasFullPageTab &&
    useNewMenu !== 'Disabled' &&
    !isBuilderMode &&
    !focusMode &&
    !isPickingNodes
  )
}

export function isGraphEditingBlockedByFullPage(): boolean {
  const sidebarTabStore = useSidebarTabStore()
  if (!sidebarTabStore.activeSidebarTab?.fullPage) return false
  const settingStore = useSettingStore()
  const workspaceStore = useWorkspaceStore()
  const canvasStore = useCanvasStore()
  const { isBuilderMode } = useAppMode()

  return isFullPageVisible(
    true,
    settingStore.get('Comfy.UseNewMenu'),
    isBuilderMode.value,
    workspaceStore.focusMode,
    canvasStore.isPickingNodes
  )
}

export function useFullPageSidebarVisible(): ComputedRef<boolean> {
  const sidebarTabStore = useSidebarTabStore()
  const settingStore = useSettingStore()
  const workspaceStore = useWorkspaceStore()
  const canvasStore = useCanvasStore()
  const { isBuilderMode } = useAppMode()

  return computed(() =>
    isFullPageVisible(
      Boolean(sidebarTabStore.activeSidebarTab?.fullPage),
      settingStore.get('Comfy.UseNewMenu'),
      isBuilderMode.value,
      workspaceStore.focusMode,
      canvasStore.isPickingNodes
    )
  )
}
