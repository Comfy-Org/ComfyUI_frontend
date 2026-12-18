<template>
  <div class="px-3">
    <div
      v-if="showGatedModelsHint"
      :id="gatedHintId"
      data-testid="missing-model-gated-hint"
      role="note"
      class="mb-2 flex gap-2 rounded-md border border-warning/30 bg-warning/10 p-2.5 text-warning"
    >
      <i aria-hidden="true" class="mt-0.5 icon-[lucide--lock]" />
      <p class="m-0 text-xs/relaxed">
        <span class="font-semibold">
          {{ t('rightSidePanel.missingModels.gatedModelsHintLabel') }}
        </span>
        {{ t('rightSidePanel.missingModels.gatedModelsHint', gatedModelCount) }}
      </p>
    </div>
    <span role="status" aria-live="polite" class="sr-only">
      {{ gatedModelsAnnouncement }}
    </span>

    <div
      v-if="downloadableModels.length > 0"
      data-testid="missing-model-actions"
      class="mb-2 flex items-center"
    >
      <Button
        data-testid="missing-model-download-all"
        variant="secondary"
        size="sm"
        class="h-8 min-w-0 flex-1 rounded-md"
        :aria-describedby="showGatedModelsHint ? gatedHintId : undefined"
        @click="handleDownloadAll"
      >
        <i aria-hidden="true" class="icon-[lucide--download]" />
        <span class="truncate">{{ downloadAllLabel }}</span>
      </Button>
    </div>

    <div
      v-if="importableModelRows.length > 0"
      data-testid="missing-model-importable-rows"
      class="-mx-1.5 flex flex-col gap-1 overflow-hidden px-1.5"
    >
      <MissingModelRow
        v-for="row in importableModelRows"
        :key="row.key"
        :model="row.model"
        :directory="row.directory"
        :is-asset-supported="row.isAssetSupported"
        :can-cloud-import="!onDeployment"
        :highlighted="isRowHighlighted(row)"
        @locate-model="emit('locateModel', $event)"
      />
    </div>

    <div
      v-if="unsupportedModelRows.length > 0"
      data-testid="missing-model-import-not-supported-section"
      class="flex flex-col gap-1 border-t border-secondary pt-3"
    >
      <div class="mb-1">
        <p class="m-0 text-sm font-semibold text-warning">
          {{ t('rightSidePanel.missingModels.importNotSupported') }}
        </p>
        <p class="m-0 mt-1 text-xs/relaxed text-muted-foreground">
          {{ t('rightSidePanel.missingModels.customNodeDownloadDisabled') }}
        </p>
      </div>
      <MissingModelRow
        v-for="row in unsupportedModelRows"
        :key="row.key"
        :model="row.model"
        :directory="row.directory"
        :is-asset-supported="row.isAssetSupported"
        :can-cloud-import="false"
        :highlighted="isRowHighlighted(row)"
        @locate-model="emit('locateModel', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { isCloud } from '@/platform/distribution/types'
import MissingModelRow from '@/platform/workflowErrors/missingModel/components/MissingModelRow.vue'
import Button from '@comfyorg/design-system/button/Button'
import { useDownloadAllMissingModels } from '@/platform/workflowErrors/missingModel/composables/useDownloadAllMissingModels'
import {
  trackMissingModelsImpression,
  trackMissingModelsUserAction
} from '@/platform/telemetry/utils/missingModelTelemetry'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

interface MissingModelRowEntry {
  key: string
  model: MissingModelGroup['models'][number]
  directory: string | null
  isAssetSupported: boolean
}

const MODEL_TYPE_SORT_ORDER = [
  'checkpoints',
  'loras',
  'vae',
  'text_encoders',
  'diffusion_models'
] as const

const {
  missingModelGroups,
  highlightedNodeIds,
  onDeployment = false
} = defineProps<{
  missingModelGroups: MissingModelGroup[]
  /** Execution node ids to emphasize (current canvas selection). */
  highlightedNodeIds?: Set<string>
  /** Lists every model in one list, with no Comfy Cloud import. */
  onDeployment?: boolean
}>()

const emit = defineEmits<{
  locateModel: [nodeId: string]
}>()

const { t } = useI18n()
const gatedHintId = useId()
const {
  downloadableModels,
  gatedModelCount,
  downloadAllLabel,
  downloadAllModels
} = useDownloadAllMissingModels(() => missingModelGroups)

const sortedModelRows = computed(() =>
  missingModelGroups
    .flatMap((group) =>
      group.models.map((model, index) => ({
        key: getModelRowKey(group, model, index),
        model,
        directory: group.directory,
        isAssetSupported: group.isAssetSupported
      }))
    )
    .sort((a, b) => compareModelRows(a, b))
)

const importableModelRows = computed(() =>
  sortedModelRows.value.filter(
    (row) => onDeployment || !isCloud || canCloudImport(row)
  )
)

const unsupportedModelRows = computed(() =>
  isCloud && !onDeployment
    ? sortedModelRows.value.filter((row) => !canCloudImport(row))
    : []
)

const showGatedModelsHint = computed(() => gatedModelCount.value > 0)
const gatedModelsAnnouncement = ref('')
const workflowStore = useWorkflowStore()
const lastTrackedImpressionSignature = ref<string | null>(null)

const impressionSignature = computed(() => {
  if (sortedModelRows.value.length === 0) return null
  const activeWf = workflowStore.activeWorkflow
  const workflowKey =
    activeWf?.instanceId ?? activeWf?.fullFilename ?? '__unknown__'
  const searchKey = activeWf?.searchId ?? ''
  const modelsKey = sortedModelRows.value.map((row) => row.key).join('|')
  return `${workflowKey}::${searchKey}::${modelsKey}`
})

watch(
  impressionSignature,
  (signature) => {
    if (!signature) {
      lastTrackedImpressionSignature.value = null
      return
    }
    if (signature === lastTrackedImpressionSignature.value) return
    lastTrackedImpressionSignature.value = signature
    trackMissingModelsImpression({
      surface: 'error_panel',
      missingModelCount: sortedModelRows.value.length,
      downloadableCount: downloadableModels.value.length,
      gatedCount: gatedModelCount.value
    })
  },
  { immediate: true }
)

function handleDownloadAll() {
  trackMissingModelsUserAction({
    surface: 'error_panel',
    action: 'download_all',
    missingModelCount: downloadableModels.value.length
  })
  downloadAllModels()
}

watch(showGatedModelsHint, (isVisible, wasVisible) => {
  if (!isVisible) {
    gatedModelsAnnouncement.value = ''
    return
  }
  if (wasVisible) return

  gatedModelsAnnouncement.value = `${t(
    'rightSidePanel.missingModels.gatedModelsHintLabel'
  )} ${t(
    'rightSidePanel.missingModels.gatedModelsHint',
    gatedModelCount.value
  )}`
})

function getModelRowKey(
  group: MissingModelGroup,
  model: MissingModelGroup['models'][number],
  index: number
) {
  const supportKey = group.isAssetSupported ? 'supported' : 'unsupported'
  return [
    supportKey,
    group.directory ?? '__unknown__',
    model.name,
    String(index)
  ].join('::')
}

function compareModelRows(a: MissingModelRowEntry, b: MissingModelRowEntry) {
  return (
    getModelTypeSortIndex(a.directory) - getModelTypeSortIndex(b.directory) ||
    (a.directory ?? '').localeCompare(b.directory ?? '') ||
    a.model.name.localeCompare(b.model.name)
  )
}

function getModelTypeSortIndex(directory: string | null) {
  if (directory === null) return Number.MAX_SAFE_INTEGER
  const index = MODEL_TYPE_SORT_ORDER.indexOf(
    directory as (typeof MODEL_TYPE_SORT_ORDER)[number]
  )
  return index === -1 ? MODEL_TYPE_SORT_ORDER.length : index
}

function canCloudImport(row: MissingModelRowEntry) {
  return row.isAssetSupported && row.directory !== null
}

function isRowHighlighted(row: MissingModelRowEntry) {
  if (!highlightedNodeIds?.size) return false
  return row.model.referencingNodes.some((ref) =>
    highlightedNodeIds.has(String(ref.nodeId))
  )
}
</script>
