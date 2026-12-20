import { computed } from 'vue'
import type { Ref } from 'vue'

import type { components } from '@/types/comfyRegistryTypes'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'

type NodePack = components['schemas']['Node']
type NodeStatus = components['schemas']['NodeStatus']
type NodeVersionStatus = components['schemas']['NodeVersionStatus']

const STATUS_PRIORITY = [
  'NodeStatusBanned',
  'NodeVersionStatusBanned',
  'NodeStatusDeleted',
  'NodeVersionStatusDeleted',
  'NodeVersionStatusFlagged',
  'NodeVersionStatusPending',
  'NodeStatusActive',
  'NodeVersionStatusActive',
] as const

export function usePacksStatus(nodePacks: Ref<NodePack[]>) {
  const conflictDetectionStore = useConflictDetectionStore()

  const hasImportFailed = computed(() => {
    return nodePacks.value.some((pack) => {
      if (!pack.id) return false
      const conflicts = conflictDetectionStore.getConflictsForPackageByID(
        pack.id,
      )
      return (
        conflicts?.conflicts.some((c) => c.type === 'import_failed') || false
      )
    })
  })

  const overallStatus = computed<NodeStatus | NodeVersionStatus>(() => {
    if (hasImportFailed.value) {
      return 'NodeVersionStatusActive'
    }

    for (const priorityStatus of STATUS_PRIORITY) {
      if (nodePacks.value.some((pack) => pack.status === priorityStatus)) {
        return priorityStatus
      }
    }

    return 'NodeVersionStatusActive'
  })

  return {
    hasImportFailed,
    overallStatus,
  }
}
