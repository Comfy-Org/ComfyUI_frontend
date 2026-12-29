<template>
  <div class="px-3">
    <div
      v-if="showGatedModelsHint"
      :id="gatedHintId"
      data-testid="missing-model-gated-hint"
      role="note"
      class="mb-2 flex gap-2 rounded-md border border-warning-background/30 bg-warning-background/10 p-2.5"
    >
      <i
        aria-hidden="true"
        class="mt-0.5 icon-[lucide--lock] size-4 shrink-0 text-warning-background"
      />
      <p class="m-0 text-xs/relaxed text-warning-background">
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
      v-if="useServerDownloads && downloadDestinations.length > 0"
      class="mb-2 flex flex-col gap-2 text-xs"
    >
      <p class="m-0 text-muted-foreground">
        {{ t('rightSidePanel.missingModels.downloadDestinationHint') }}
      </p>
      <label
        v-for="{ directory, paths } in downloadDestinations"
        :key="directory"
        class="flex min-w-0 flex-col gap-1"
      >
        <span>{{ directory }}</span>
        <select
          v-if="paths.length > 1"
          v-model="selectedPaths[directory]"
          :disabled="isBatchActive"
          class="w-full truncate rounded-md border border-secondary-background bg-transparent p-1"
        >
          <option v-for="path in paths" :key="path" :value="path">
            {{ path }}
          </option>
        </select>
        <span v-else class="break-all text-muted-foreground">{{
          paths[0]
        }}</span>
      </label>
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
        :can-cloud-import="true"
        :highlighted="isRowHighlighted(row)"
        :download-on-server="useServerDownloads"
        :download-disabled="isBatchActive"
        @download-model="downloadOneModel"
        @locate-model="emit('locateModel', $event)"
      />
    </div>

    <div
      v-if="unsupportedModelRows.length > 0"
      data-testid="missing-model-import-not-supported-section"
      class="flex flex-col gap-1 border-t border-secondary-background pt-3"
    >
      <div class="mb-1">
        <p class="m-0 text-sm font-semibold text-warning-background">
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

    <div
      v-if="downloadableModels.length > 0"
      data-testid="missing-model-actions"
      class="flex items-center pt-2"
    >
      <Button
        data-testid="missing-model-download-all"
        variant="secondary"
        size="sm"
        class="h-8 min-w-0 flex-1 rounded-md text-xs"
        :disabled="isBatchActive"
        :aria-describedby="showGatedModelsHint ? gatedHintId : undefined"
        @click="downloadAllModels"
      >
        <i aria-hidden="true" class="icon-[lucide--download] size-4 shrink-0" />
        <span class="truncate">{{ downloadAllLabel }}</span>
      </Button>
    </div>
    <p
      v-if="downloadFeedback"
      role="status"
      class="m-0 mt-2 text-xs break-all text-muted-foreground"
    >
      {{ downloadFeedback }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MissingModelGroup } from '@/platform/missingModel/types'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import MissingModelRow from '@/platform/missingModel/components/MissingModelRow.vue'
import Button from '@/components/ui/button/Button.vue'
import { useMissingModelDownload } from '@/platform/missingModel/composables/useMissingModelDownload'
import { isTrustedHuggingFaceUrl } from '@/platform/missingModel/missingModelDownload'
import type { ModelWithUrl } from '@/platform/missingModel/missingModelDownload'
import { useMissingModelStore } from '@/platform/missingModel/missingModelStore'
import { toDownloadableModel } from '@/platform/missingModel/missingModelViewUtils'
import type { ModelDownloadStatus } from '@/platform/missingModel/modelDownloadApi'
import { usePortableModelDownloadStore } from '@/platform/missingModel/portableModelDownloadStore'
import { formatSize } from '@/utils/formatUtil'
import { api } from '@/scripts/api'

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

const { missingModelGroups, highlightedNodeIds } = defineProps<{
  missingModelGroups: MissingModelGroup[]
  /** Execution node ids to emphasize (current canvas selection). */
  highlightedNodeIds?: Set<string>
}>()

const emit = defineEmits<{
  locateModel: [nodeId: string]
}>()

const { t } = useI18n()
const gatedHintId = useId()
const { downloadMissingModel, fileSizeFor, gatedRepoUrlFor } =
  useMissingModelDownload()
const portableDownloadStore =
  !isCloud && !isDesktop ? usePortableModelDownloadStore() : null
const { state: batchState } = portableDownloadStore
  ? storeToRefs(portableDownloadStore)
  : { state: ref(null) }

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
  sortedModelRows.value.filter((row) => !isCloud || canCloudImport(row))
)

const unsupportedModelRows = computed(() =>
  isCloud ? sortedModelRows.value.filter((row) => !canCloudImport(row)) : []
)

const downloadableModels = computed(() => {
  if (isCloud) return []

  return sortedModelRows.value.flatMap(
    (row) => toDownloadableModel(row.model) ?? []
  )
})

const { folderPaths } = storeToRefs(useMissingModelStore())
const selectedPaths = ref<Record<string, string>>({})
const downloadDestinations = computed(() =>
  !portableDownloadStore ||
  !api.serverSupportsFeature('supports_model_download_destination_selection')
    ? []
    : [...new Set(downloadableModels.value.map((model) => model.directory))]
        .map((directory) => ({
          directory,
          paths: folderPaths.value[directory] ?? []
        }))
        .filter(({ paths }) => paths.length > 0)
)

watch(
  downloadDestinations,
  (destinations) => {
    selectedPaths.value = Object.fromEntries(
      destinations.map(({ directory, paths }) => [
        directory,
        paths.includes(selectedPaths.value[directory])
          ? selectedPaths.value[directory]
          : paths[0]
      ])
    )
  },
  { immediate: true }
)

const useServerDownloads = computed(
  () =>
    portableDownloadStore !== null &&
    !(
      batchState.value?.phase === 'error' &&
      batchState.value.reason === 'unavailable'
    )
)

function withDestination(model: ModelWithUrl): ModelWithUrl {
  if (
    !api.serverSupportsFeature('supports_model_download_destination_selection')
  )
    return model
  const index =
    folderPaths.value[model.directory]?.indexOf(
      selectedPaths.value[model.directory]
    ) ?? -1
  return index > 0 ? { ...model, path_index: index } : model
}

function downloadOneModel(model: ModelWithUrl) {
  if (useServerDownloads.value && portableDownloadStore)
    void portableDownloadStore.start([withDestination(model)])
}

const gatedModelCount = computed(
  () =>
    downloadableModels.value.filter((model) => {
      const repoUrl = gatedRepoUrlFor(model.url)
      return !!repoUrl && isTrustedHuggingFaceUrl(repoUrl)
    }).length
)
const showGatedModelsHint = computed(() => gatedModelCount.value > 0)
const gatedModelsAnnouncement = ref('')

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

const downloadAllLabel = computed(() => {
  if (isBatchActive.value)
    return t('rightSidePanel.missingModels.downloadBatchInProgress')

  const base = t('rightSidePanel.missingModels.downloadAll')
  const total = downloadableModels.value.reduce(
    (sum, model) => sum + (fileSizeFor(model.url) ?? 0),
    0
  )
  return total > 0 ? `${base} (${formatSize(total)})` : base
})

const isBatchActive = computed(
  () =>
    batchState.value?.phase === 'starting' ||
    batchState.value?.phase === 'running'
)

const downloadFeedback = computed(() => {
  const state = batchState.value
  if (!state || state.phase === 'idle') return ''
  if (state.phase === 'starting')
    return t('rightSidePanel.missingModels.downloadBatchStarting')
  if (state.phase === 'error')
    return t(
      state.reason === 'unavailable'
        ? 'rightSidePanel.missingModels.downloadBatchUnavailable'
        : 'rightSidePanel.missingModels.downloadBatchFailed'
    )
  return state.phase === 'finished'
    ? finishedDownloadFeedback(state.models)
    : runningDownloadFeedback(state.models)
})

function finishedDownloadFeedback(models: ModelDownloadStatus[]) {
  const completed = models.filter(
    (model) => model.status === 'completed'
  ).length
  const total = models.length
  const failed = models
    .filter((model) => model.status === 'failed')
    .map((model) => model.name)
  if (failed.length > 0)
    return t('rightSidePanel.missingModels.downloadBatchPartial', {
      completed,
      total,
      failed: failed.join(', ')
    })
  return t('rightSidePanel.missingModels.downloadBatchFinished', {
    completed,
    total
  })
}

function runningDownloadFeedback(models: ModelDownloadStatus[]) {
  const completed = models.filter(
    (model) => model.status === 'completed'
  ).length
  const total = models.length
  const current = models.find((model) => model.status === 'running')
  if (!current)
    return t('rightSidePanel.missingModels.downloadBatchQueued', { total })

  const progress = current.bytes_total
    ? Math.round((current.bytes_downloaded / current.bytes_total) * 100)
    : null
  return t(
    progress === null
      ? 'rightSidePanel.missingModels.downloadBatchProgress'
      : 'rightSidePanel.missingModels.downloadBatchProgressPercent',
    { name: current.name, completed, total, progress }
  )
}

function downloadAllModels() {
  if (portableDownloadStore) {
    void portableDownloadStore.start(
      downloadableModels.value.map(withDestination)
    )
    return
  }

  for (const model of downloadableModels.value) {
    downloadMissingModel(model)
  }
}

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
