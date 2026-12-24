import type { ProjectUpgradeSurface } from '@comfyorg/telemetry/types'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { useProjectPlans } from '@/platform/workspace/ports/projectPlans'
import {
  PROJECT_CREATE_BLOCKED_DIALOG_KEY,
  PROJECT_FORM_DIALOG_KEY,
} from '@/platform/workspace/projects/projectDialogKeys'
import { trackUpgradeClicked } from '@/platform/workspace/projects/projectsTelemetry'
import { useDialogStore } from '@/stores/dialogStore'

export function useProjectUpgrade() {
  const dialogStore = useDialogStore()
  const toast = useToast()
  const { showPricingTable } = useProjectPlans()

  async function openPlans(surface: ProjectUpgradeSurface) {
    const initiating = [
      PROJECT_FORM_DIALOG_KEY,
      PROJECT_CREATE_BLOCKED_DIALOG_KEY,
    ].flatMap((key) => dialogStore.dialogStack.find((d) => d.key === key) ?? [])
    const opened = await showPricingTable()
    trackUpgradeClicked(surface, opened ? 'opened' : 'unavailable')
    if (!opened) {
      toast.error(t('projects.errors.plansUnavailable'))
      return
    }
    for (const dialog of initiating) {
      if (dialogStore.dialogStack.includes(dialog)) {
        dialogStore.closeDialog({ key: dialog.key })
      }
    }
  }

  return { openPlans }
}
