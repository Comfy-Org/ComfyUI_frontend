<template>
  <template v-if="nodePack">
    <div
      ref="scrollContainer"
      class="flex scrollbar-custom h-full flex-col overflow-y-auto"
    >
      <PropertiesAccordionItem v-if="!importFailed" variant="card">
        <template #label>
          {{ t('manager.actions') }}
        </template>
        <div class="flex flex-col gap-1 px-4">
          <template v-if="canTryNightlyUpdate">
            <PackTryUpdateButton :node-pack="nodePack" size="md" />
            <PackUninstallButton :node-packs="[nodePack]" size="md" />
          </template>
          <template v-else-if="isAllInstalled && !isNightlyPack">
            <PackUpdateButton :node-packs="[nodePack]" size="md" />
            <PackUninstallButton :node-packs="[nodePack]" size="md" />
          </template>
          <template v-else-if="isAllInstalled">
            <PackUninstallButton :node-packs="[nodePack]" size="md" />
          </template>
          <template v-else>
            <PackInstallButton
              :node-packs="[nodePack]"
              size="md"
              :has-conflict="hasCompatibilityIssues || hasConflictInfo"
              :conflict-info="conflictInfo"
            />
          </template>
        </div>
      </PropertiesAccordionItem>

      <PropertiesAccordionItem variant="card">
        <template #label>
          {{ t('manager.basicInfo') }}
        </template>
        <ModelInfoField :label="t('g.name')">
          <span class="text-muted-foreground">{{ nodePack.name }}</span>
        </ModelInfoField>
        <ModelInfoField
          v-if="!importFailed && isPackInstalled(nodePack.id)"
          :label="t('manager.filter.enabled')"
        >
          <PackEnableToggle
            :node-pack="nodePack"
            :has-conflict="hasCompatibilityIssues"
          />
        </ModelInfoField>
        <ModelInfoField
          v-for="item in infoItems"
          v-show="item.value !== undefined && item.value !== null"
          :key="item.key"
          :label="item.label"
        >
          <span class="text-muted-foreground">{{ item.value }}</span>
        </ModelInfoField>
        <ModelInfoField :label="t('g.status')">
          <div class="flex items-center gap-2">
            <PackStatusMessage
              :has-import-failed="importFailed"
              :status-type="
                nodePack.status as components['schemas']['NodeVersionStatus']
              "
              :has-compatibility-issues="hasCompatibilityIssues"
            />
            <Tooltip v-if="isShownVersionVerified">
              <TooltipTrigger as-child>
                <VerifiedIcon
                  role="img"
                  :aria-label="t('manager.status.verified')"
                />
              </TooltipTrigger>
              <TooltipContent>{{
                t('manager.status.verifiedTooltip')
              }}</TooltipContent>
            </Tooltip>
          </div>
        </ModelInfoField>
        <ModelInfoField :label="t('manager.version')">
          <PackVersionBadge :node-pack="nodePack" :is-selected="true" />
        </ModelInfoField>
      </PropertiesAccordionItem>

      <PropertiesAccordionItem variant="card">
        <template #label>
          {{ t('g.description') }}
        </template>
        <DescriptionTabPanel :node-pack="nodePack" />
      </PropertiesAccordionItem>

      <PropertiesAccordionItem v-if="hasCompatibilityIssues" variant="card">
        <template #label>
          ⚠️ {{ importFailed ? t('g.error') : t('g.warning') }}
        </template>
        <div class="px-4 py-2">
          <WarningTabPanel :conflict-result="conflictResult" />
        </div>
      </PropertiesAccordionItem>

      <PropertiesAccordionItem variant="card">
        <template #label>
          {{ t('g.nodes') }}
        </template>
        <div class="px-4 py-2">
          <NodesTabPanel :node-pack="nodePack" :node-names="nodeNames" />
        </div>
      </PropertiesAccordionItem>
    </div>
  </template>
  <template v-else>
    <div class="flex-1 overflow-hidden px-8 pt-4 text-sm">
      {{ $t('manager.infoPanelEmpty') }}
    </div>
  </template>
</template>

<script setup lang="ts">
import { computedAsync, whenever } from '@vueuse/core'
import { computed, provide, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import ModelInfoField from '@comfyorg/design-system/field/ModelInfoField'
import VerifiedIcon from '@comfyorg/design-system/icon/VerifiedIcon'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import { useComfyRegistryService } from '@/services/comfyRegistryService'
import type { components } from '@/types/comfyRegistryTypes'
import PackStatusMessage from '@/platform/customNodes/manager/components/manager/PackStatusMessage.vue'
import PackVersionBadge from '@/platform/customNodes/manager/components/manager/PackVersionBadge.vue'
import PackEnableToggle from '@/platform/customNodes/manager/components/manager/button/PackEnableToggle.vue'
import PackInstallButton from '@/platform/customNodes/manager/components/manager/button/PackInstallButton.vue'
import PackTryUpdateButton from '@/platform/customNodes/manager/components/manager/button/PackTryUpdateButton.vue'
import PackUninstallButton from '@/platform/customNodes/manager/components/manager/button/PackUninstallButton.vue'
import PackUpdateButton from '@/platform/customNodes/manager/components/manager/button/PackUpdateButton.vue'
import DescriptionTabPanel from '@/platform/customNodes/manager/components/manager/infoPanel/tabs/DescriptionTabPanel.vue'
import NodesTabPanel from '@/platform/customNodes/manager/components/manager/infoPanel/tabs/NodesTabPanel.vue'
import WarningTabPanel from '@/platform/customNodes/manager/components/manager/infoPanel/tabs/WarningTabPanel.vue'
import { usePackUpdateStatus } from '@/platform/customNodes/manager/composables/nodePack/usePackUpdateStatus'
import { useConflictDetection } from '@/platform/customNodes/manager/composables/useConflictDetection'
import { useImportFailedDetection } from '@/platform/customNodes/manager/composables/useImportFailedDetection'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'
import {
  IsInstallingKey,
  isMergedNodePack
} from '@/platform/customNodes/manager/types/comfyManagerTypes'
import type {
  ConflictDetail,
  ConflictDetectionResult
} from '@/platform/customNodes/manager/types/conflictDetectionTypes'
import { ImportFailedKey } from '@/platform/customNodes/manager/types/importFailedTypes'
import { isVerifiedVersion } from '@/platform/customNodes/manager/utils/packStatusPresentation'

interface InfoItem {
  key: string
  label: string
  value: string | number | undefined
}

const { nodePack } = defineProps<{
  nodePack: components['schemas']['Node']
}>()

const scrollContainer = ref<HTMLElement | null>(null)

const managerStore = useComfyManagerStore()
const { isPackInstalled } = managerStore
const isInstalled = computed(() => isPackInstalled(nodePack.id))
const isInstalling = ref(false)
provide(IsInstallingKey, isInstalling)
whenever(isInstalled, () => {
  isInstalling.value = false
})

const { canTryNightlyUpdate, isNightlyPack } = usePackUpdateStatus(
  () => nodePack
)

const isAllInstalled = computed(() => isPackInstalled(nodePack.id))

const { checkNodeCompatibility } = useConflictDetection()

const conflictInfo = computed<ConflictDetail[]>(() => {
  const compatibility = checkNodeCompatibility(nodePack)
  return compatibility.conflicts ?? []
})

const hasConflictInfo = computed(() => conflictInfo.value.length > 0)
const { getConflictsForPackageByID } = useConflictDetectionStore()

const { t, d, n } = useI18n()

// Check compatibility once and pass to children
const conflictResult = computed((): ConflictDetectionResult | null => {
  // For installed packages, use stored conflict data
  if (isInstalled.value && nodePack.id) {
    return getConflictsForPackageByID(nodePack.id) || null
  }

  // For non-installed packages, perform compatibility check
  const compatibility = checkNodeCompatibility(nodePack)

  if (compatibility.hasConflict) {
    return {
      package_id: nodePack.id || '',
      package_name: nodePack.name || '',
      has_conflict: true,
      conflicts: compatibility.conflicts,
      is_compatible: false
    }
  }

  return null
})

const hasCompatibilityIssues = computed(() => {
  return conflictResult.value?.has_conflict
})

const registryService = useComfyRegistryService()

const shownVersion = computed(() =>
  nodePack.id
    ? (managerStore.getInstalledPackVersion(nodePack.id) ??
      nodePack.latest_version?.version)
    : undefined
)

const shownVersionStatus = computedAsync(async (onCancel) => {
  const packId = nodePack.id
  const version = shownVersion.value
  if (!packId || !version) return undefined

  const latest = nodePack.latest_version
  if (version === latest?.version && latest.status) {
    return { packId, version, status: latest.status }
  }

  const controller = new AbortController()
  onCancel(() => controller.abort())
  const fetched = await registryService.getPackByVersion(
    packId,
    version,
    controller.signal
  )
  return { packId, version, status: fetched?.status }
})

const isShownVersionVerified = computed(() => {
  const shown = shownVersionStatus.value
  if (
    !shown ||
    shown.packId !== nodePack.id ||
    shown.version !== shownVersion.value
  ) {
    return false
  }
  return isVerifiedVersion({
    status: shown.status,
    hasConflict: hasCompatibilityIssues.value === true
  })
})

const packageId = computed(() => nodePack.id || '')
const { importFailed, showImportFailedDialog } =
  useImportFailedDetection(packageId)

provide(ImportFailedKey, {
  importFailed,
  showImportFailedDialog
})

const nodeNames = computed(() => {
  return isMergedNodePack(nodePack) ? (nodePack.comfy_nodes ?? []) : []
})

const infoItems = computed<InfoItem[]>(() => [
  {
    key: 'publisher',
    label: t('manager.createdBy'),
    value: nodePack.publisher?.name ?? nodePack.publisher?.id
  },
  {
    key: 'downloads',
    label: t('manager.downloads'),
    value: nodePack.downloads ? n(nodePack.downloads) : undefined
  },
  {
    key: 'lastUpdated',
    label: t('manager.lastUpdated'),
    value: nodePack.latest_version?.createdAt
      ? d(nodePack.latest_version.createdAt, {
          dateStyle: 'medium'
        })
      : undefined
  }
])

whenever(
  () => nodePack.id,
  (nodePackId, oldNodePackId) => {
    if (nodePackId !== oldNodePackId && scrollContainer.value) {
      scrollContainer.value.scrollTop = 0
    }
  },
  { immediate: true }
)
</script>
