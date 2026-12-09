<template>
  <div
    v-if="nodePacks?.length"
    class="flex scrollbar-custom h-full flex-col overflow-y-auto"
  >
    <PropertiesAccordionItem variant="card">
      <template #label>
        {{ t('manager.actions') }}
      </template>
      <div class="flex flex-col gap-1 px-4">
        <PackReservedAction :node-packs="reservedPacks" summarize size="md" />
        <div
          v-if="unreservedSelection === 'mixed'"
          class="text-sm text-muted-foreground"
        >
          {{ $t('manager.mixedSelectionMessage') }}
        </div>
        <template v-else-if="unreservedSelection === 'all-installed'">
          <Button
            v-if="hasNightlyPacks"
            :tooltip="$t('manager.tryUpdateTooltip')"
            variant="textonly"
            size="md"
            :disabled="isUpdatingSelected"
            @click="updateSelectedNightlyPacks"
          >
            <DotSpinner v-if="isUpdatingSelected" duration="1s" :size="16" />
            <span>{{ updateSelectedLabel }}</span>
          </Button>
          <PackUninstallButton size="md" :node-packs="installedPacks" />
        </template>
        <PackInstallButton
          v-else-if="unreservedSelection === 'none-installed'"
          size="md"
          :node-packs="notInstalledPacks"
          :has-conflict="hasConflicts"
          :conflict-info="conflictInfo"
        />
      </div>
    </PropertiesAccordionItem>

    <PropertiesAccordionItem variant="card">
      <template #label>
        {{ t('manager.basicInfo') }}
      </template>
      <ModelInfoField :label="t('manager.selected')">
        <span>
          <span class="font-bold text-blue-500">{{ nodePacks.length }}</span>
          {{ t('manager.packsSelected') }}
        </span>
      </ModelInfoField>
      <ModelInfoField :label="t('g.status')">
        <PackStatusMessage
          :has-import-failed="hasImportFailed"
          :status-type="overallStatus"
          :has-compatibility-issues="hasConflicts"
        />
      </ModelInfoField>
      <ModelInfoField :label="t('manager.totalNodes')">
        <span class="text-muted-foreground">{{ totalNodesCount }}</span>
      </ModelInfoField>
    </PropertiesAccordionItem>
  </div>
  <div v-else class="mx-8 mt-4 flex-1 overflow-hidden text-sm">
    {{ $t('manager.infoPanelEmpty') }}
  </div>
</template>

<script setup lang="ts">
import { useAsyncState } from '@vueuse/core'
import { computed, onUnmounted, ref, toRef } from 'vue'
import { useI18n } from 'vue-i18n'

import DotSpinner from '@comfyorg/design-system/common/DotSpinner'
import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import Button from '@comfyorg/design-system/button/Button'
import ModelInfoField from '@comfyorg/design-system/field/ModelInfoField'
import { useComfyRegistryStore } from '@/stores/comfyRegistryStore'
import type { components } from '@/types/comfyRegistryTypes'
import PackReservedAction from '@/platform/customNodes/manager/components/manager/PackReservedAction.vue'
import PackStatusMessage from '@/platform/customNodes/manager/components/manager/PackStatusMessage.vue'
import PackInstallButton from '@/platform/customNodes/manager/components/manager/button/PackInstallButton.vue'
import PackUninstallButton from '@/platform/customNodes/manager/components/manager/button/PackUninstallButton.vue'
import { usePacksSelection } from '@/platform/customNodes/manager/composables/nodePack/usePacksSelection'
import { usePacksStatus } from '@/platform/customNodes/manager/composables/nodePack/usePacksStatus'
import { useConflictDetection } from '@/platform/customNodes/manager/composables/useConflictDetection'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import type { ConflictDetail } from '@/platform/customNodes/manager/types/conflictDetectionTypes'

const { nodePacks } = defineProps<{
  nodePacks: components['schemas']['Node'][]
}>()

const { t } = useI18n()

const managerStore = useComfyManagerStore()
const nodePacksRef = toRef(() => nodePacks)
const unreservedPacks = computed(() =>
  nodePacks.filter((pack) => !managerStore.getReservedAction(pack.id))
)
const reservedPacks = computed(() =>
  nodePacks.filter((pack) => managerStore.getReservedAction(pack.id))
)

const {
  installedPacks,
  notInstalledPacks,
  selectionState,
  nightlyPacks,
  hasNightlyPacks
} = usePacksSelection(unreservedPacks)
const unreservedSelection = computed(() =>
  unreservedPacks.value.length ? selectionState.value : undefined
)

const { hasImportFailed, overallStatus } = usePacksStatus(nodePacksRef)

// Batch update state for nightly packs
const isUpdatingSelected = ref(false)

async function updateSelectedNightlyPacks() {
  if (nightlyPacks.value.length === 0) return

  isUpdatingSelected.value = true
  try {
    for (const pack of nightlyPacks.value) {
      if (!pack.id) continue
      await managerStore.updatePack.call({
        id: pack.id,
        version: 'nightly'
      })
    }
    managerStore.updatePack.clear()
  } catch (error) {
    console.error('Batch nightly update failed:', error)
  } finally {
    isUpdatingSelected.value = false
  }
}

const updateSelectedLabel = computed(() =>
  isUpdatingSelected.value ? t('g.updating') : t('manager.updateSelected')
)

const { checkNodeCompatibility } = useConflictDetection()
const { getNodeDefs } = useComfyRegistryStore()

// Check for conflicts in not-installed packages - keep original logic but simplified
const packageConflicts = computed(() => {
  const conflictsByPackage = new Map<string, ConflictDetail[]>()

  for (const pack of notInstalledPacks.value) {
    const compatibilityCheck = checkNodeCompatibility(pack)
    if (compatibilityCheck.hasConflict && pack.id) {
      conflictsByPackage.set(pack.id, compatibilityCheck.conflicts)
    }
  }

  return conflictsByPackage
})

// Aggregate all unique conflicts for display
const conflictInfo = computed<ConflictDetail[]>(() => {
  const conflictMap = new Map<string, ConflictDetail>()

  packageConflicts.value.forEach((conflicts) => {
    conflicts.forEach((conflict) => {
      const key = `${conflict.type}-${conflict.current_value}-${conflict.required_value}`
      if (!conflictMap.has(key)) {
        conflictMap.set(key, conflict)
      }
    })
  })

  return Array.from(conflictMap.values())
})

const hasConflicts = computed(() => conflictInfo.value.length > 0)

const getPackNodes = async (pack: components['schemas']['Node']) => {
  if (!pack.latest_version?.version) return []
  const nodeDefs = await getNodeDefs.call({
    packId: pack.id,
    version: pack.latest_version?.version,
    // Fetch all nodes.
    // TODO: Render all nodes previews and handle pagination.
    // For determining length, use the `totalNumberOfPages` field of response
    limit: 8192
  })
  return nodeDefs?.comfy_nodes ?? []
}

const { state: allNodeDefs } = useAsyncState(
  () => Promise.all(nodePacks.map(getPackNodes)),
  [],
  {
    immediate: true
  }
)

const totalNodesCount = computed(() =>
  allNodeDefs.value.reduce(
    (total, nodeDefs) => total + (nodeDefs?.length || 0),
    0
  )
)

onUnmounted(() => {
  getNodeDefs.cancel()
})
</script>
