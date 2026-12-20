import { computed, unref } from 'vue'
import type { ComputedRef } from 'vue'

import { useImportFailedNodeDialog } from '@/platform/customNodes/manager/composables/dialogs/useImportFailedNodeDialog'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'
import type {
  ConflictDetail,
  ConflictDetectionResult,
} from '@/platform/customNodes/manager/types/conflictDetectionTypes'

function extractImportFailedConflicts(conflicts?: ConflictDetail[] | null) {
  if (!conflicts) return null

  const importFailedConflicts = conflicts.filter(
    (item): item is ConflictDetail => item.type === 'import_failed',
  )

  return importFailedConflicts.length > 0 ? importFailedConflicts : null
}

function createImportFailedDialog() {
  const { show } = useImportFailedNodeDialog()

  return (
    conflictedPackages: ConflictDetectionResult[] | null,
    onClose?: () => void,
  ) => {
    if (conflictedPackages && conflictedPackages.length > 0) {
      show({
        conflictedPackages,
        dialogComponentProps: {
          onClose,
        },
      })
    }
  }
}

export function useImportFailedDetection(
  packageId?: string | ComputedRef<string> | null,
) {
  const { isPackInstalled } = useComfyManagerStore()
  const { getConflictsForPackageByID } = useConflictDetectionStore()

  const isInstalled = computed(() =>
    packageId ? isPackInstalled(unref(packageId)) : false,
  )

  const conflicts = computed(() => {
    const currentPackageId = unref(packageId)
    if (!currentPackageId || !isInstalled.value) return null
    return getConflictsForPackageByID(currentPackageId) || null
  })

  const importFailedInfo = computed(() => {
    return extractImportFailedConflicts(conflicts.value?.conflicts)
  })

  const importFailed = computed(() => {
    return importFailedInfo.value !== null
  })

  const openDialog = createImportFailedDialog()

  return {
    importFailedInfo,
    importFailed,
    showImportFailedDialog: (onClose?: () => void) => {
      if (conflicts.value) {
        openDialog([conflicts.value], onClose)
      }
    },
    isInstalled,
  }
}
