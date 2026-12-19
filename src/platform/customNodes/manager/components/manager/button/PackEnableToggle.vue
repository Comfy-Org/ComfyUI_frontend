<template>
  <div class="flex items-center gap-2">
    <Button
      v-if="packageConflict?.has_conflict"
      :tooltip="$t('manager.conflicts.warningTooltip')"
      variant="muted-textonly"
      size="icon-sm"
      class="size-6"
      :aria-label="$t('manager.conflicts.warningTooltip')"
      @click="showConflictModal(true)"
    >
      <i class="icon-[lucide--triangle-alert] size-6 text-warning" />
    </Button>
    <Switch
      v-if="!canToggleDirectly"
      :model-value="isEnabled"
      :disabled="isLoading || isReserved"
      :readonly="!canToggleDirectly"
      :aria-label="$t('g.enableOrDisablePack')"
      @focus="handleToggleInteraction"
    />
    <Switch
      v-else
      :model-value="isEnabled"
      :disabled="isLoading || isReserved"
      :aria-label="$t('g.enableOrDisablePack')"
      @update:model-value="onToggle"
    />
  </div>
</template>
<script setup lang="ts">
import { debounce } from 'es-toolkit/compat'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Switch from '@comfyorg/design-system/switch/Switch'
import type { components } from '@/types/comfyRegistryTypes'
import { useConflictAcknowledgment } from '@/platform/customNodes/manager/composables/useConflictAcknowledgment'
import { useImportFailedDetection } from '@/platform/customNodes/manager/composables/useImportFailedDetection'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useNodeConflictDialog } from '@/platform/customNodes/manager/composables/dialogs/useNodeConflictDialog'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'
import type { components as ManagerComponents } from '@comfyorg/api-client/generatedManagerTypes'

const TOGGLE_DEBOUNCE_MS = 256

const { nodePack } = defineProps<{
  nodePack: components['schemas']['Node']
}>()

const { t } = useI18n()
const {
  isPackEnabled,
  enablePack,
  disablePack,
  installedPacks,
  getReservedAction
} = useComfyManagerStore()
const { getConflictsForPackageByID } = useConflictDetectionStore()
const { show: showNodeConflictDialog } = useNodeConflictDialog()
const { acknowledgmentState, markConflictsAsSeen } = useConflictAcknowledgment()
const { showImportFailedDialog } = useImportFailedDetection(nodePack.id || '')

const isLoading = ref(false)

const isEnabled = computed(() => isPackEnabled(nodePack.id))
const isReserved = computed(() => !!getReservedAction(nodePack.id))
const version = computed(() => {
  const id = nodePack.id
  if (!id) return 'nightly' as ManagerComponents['schemas']['SelectedVersion']
  return (
    installedPacks[id]?.ver ??
    nodePack.latest_version?.version ??
    ('nightly' as ManagerComponents['schemas']['SelectedVersion'])
  )
})

const packageConflict = computed(() => {
  if (!nodePack.id) return undefined
  return getConflictsForPackageByID(nodePack.id)
})
const canToggleDirectly = computed(() => {
  return !(
    packageConflict.value?.has_conflict &&
    !acknowledgmentState.value.modal_dismissed
  )
})

const showConflictModal = (skipModalDismissed: boolean) => {
  let modal_dismissed = acknowledgmentState.value.modal_dismissed
  if (skipModalDismissed) modal_dismissed = false

  if (packageConflict.value && !modal_dismissed) {
    // Check if there's an import failed conflict first
    const hasImportFailed = packageConflict.value.conflicts.some(
      (conflict) => conflict.type === 'import_failed'
    )
    if (hasImportFailed) {
      // Show import failed dialog instead of general conflict dialog
      showImportFailedDialog(() => {
        markConflictsAsSeen()
      })
    } else {
      // Show general conflict dialog for other types of conflicts
      showNodeConflictDialog({
        conflictedPackages: [packageConflict.value],
        buttonText: !isEnabled.value
          ? t('manager.conflicts.enableAnyway')
          : t('manager.conflicts.understood'),
        onButtonClick: async () => {
          if (!isEnabled.value) {
            await handleEnable()
          }
        },
        dialogComponentProps: {
          onClose: () => {
            markConflictsAsSeen()
          }
        }
      })
    }
  }
}

const handleEnable = () => {
  if (!nodePack.id) {
    console.error('Node ID is required for enabling')
    return
  }
  return enablePack({
    id: nodePack.id,
    version:
      version.value ??
      ('latest' as ManagerComponents['schemas']['SelectedVersion'])
  })
}

const handleDisable = () => {
  if (!nodePack.id) {
    console.error('Node ID is required for disabling')
    return
  }
  return disablePack({
    id: nodePack.id,
    version:
      version.value ??
      ('latest' as ManagerComponents['schemas']['SelectedVersion'])
  })
}

const handleToggle = async (enable: boolean) => {
  if (isLoading.value) return

  isLoading.value = true
  if (enable) {
    await handleEnable()
  } else {
    await handleDisable()
  }
  isLoading.value = false
}

const onToggle = debounce(
  (enable: boolean) => {
    void handleToggle(enable)
  },
  TOGGLE_DEBOUNCE_MS,
  { trailing: true }
)
const handleToggleInteraction = async (event: Event) => {
  if (!canToggleDirectly.value) {
    event.preventDefault()
    showConflictModal(false)
  }
}
</script>
