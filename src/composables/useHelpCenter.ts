import { storeToRefs } from 'pinia'
import { computed, onMounted } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useTelemetry } from '@comfyorg/telemetry'
import { useReleaseStore } from '@/platform/updates/common/releaseStore'
import { useHelpCenterStore } from '@/stores/helpCenterStore'
import { useConflictAcknowledgment } from '@/platform/customNodes/manager/composables/useConflictAcknowledgment'
import { useConflictDetection } from '@/platform/customNodes/manager/composables/useConflictDetection'
import { useNodeConflictDialog } from '@/platform/customNodes/manager/composables/dialogs/useNodeConflictDialog'

export function useHelpCenter() {
  const settingStore = useSettingStore()
  const releaseStore = useReleaseStore()
  const helpCenterStore = useHelpCenterStore()
  const { isVisible: isHelpCenterVisible } = storeToRefs(helpCenterStore)
  const { shouldShowRedDot: showReleaseRedDot } = storeToRefs(releaseStore)

  const conflictDetection = useConflictDetection()
  const { show: showNodeConflictDialog } = useNodeConflictDialog()

  // Use conflict acknowledgment state from composable - call only once
  const { shouldShowRedDot: shouldShowConflictRedDot, markConflictsAsSeen } =
    useConflictAcknowledgment()

  // Use either release red dot or conflict red dot
  const shouldShowRedDot = computed((): boolean => {
    const releaseRedDot = showReleaseRedDot.value
    return releaseRedDot || shouldShowConflictRedDot.value
  })

  const sidebarLocation = computed(() =>
    settingStore.get('Comfy.Sidebar.Location'),
  )

  /**
   * Toggle Help Center and track UI button click.
   */
  const toggleHelpCenter = () => {
    useTelemetry()?.trackUiButtonClicked({
      button_id: 'sidebar_help_center_toggled',
      element_group: 'sidebar',
    })
    helpCenterStore.toggle()
  }

  const closeHelpCenter = () => {
    helpCenterStore.hide()
  }

  /**
   * Handle What's New popup dismissal
   * Check if conflict modal should be shown after ComfyUI update
   */
  const handleWhatsNewDismissed = async () => {
    try {
      // Check if conflict modal should be shown after update
      const shouldShow =
        await conflictDetection.shouldShowConflictModalAfterUpdate()
      if (shouldShow) {
        showConflictModal()
      }
    } catch (error) {
      console.error('[HelpCenter] Error checking conflict modal:', error)
    }
  }

  /**
   * Show the node conflict dialog with current conflict data
   */
  const showConflictModal = () => {
    showNodeConflictDialog({
      showAfterWhatsNew: true,
      dialogComponentProps: {
        onClose: () => {
          markConflictsAsSeen()
        },
      },
    })
  }

  // Initialize release store on mount
  onMounted(async () => {
    // Initialize release store to fetch releases for toast and popup
    await releaseStore.initialize()
  })

  return {
    isHelpCenterVisible,
    shouldShowRedDot,
    sidebarLocation,
    toggleHelpCenter,
    closeHelpCenter,
    handleWhatsNewDismissed,
  }
}
