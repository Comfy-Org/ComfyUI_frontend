<template>
  <div class="mb-1 flex w-full flex-col gap-0.5 last:mb-0">
    <div
      :aria-current="highlighted ? 'true' : undefined"
      :class="
        cn(
          'flex min-h-8 items-center gap-1',
          selectionEmphasisClass(highlighted)
        )
      "
    >
      <Button
        v-if="hasMultipleReferences"
        data-testid="missing-model-expand"
        variant="textonly"
        size="unset"
        :aria-label="
          expanded
            ? t('rightSidePanel.missingModels.collapseNodes')
            : t('rightSidePanel.missingModels.expandNodes')
        "
        :aria-expanded="expanded"
        class="h-8 w-4 shrink-0 p-0 hover:bg-transparent focus-visible:ring-inset"
        @click="handleToggleExpand"
      >
        <i
          aria-hidden="true"
          :class="
            cn(
              'icon-[lucide--chevron-right] text-muted-foreground transition-transform duration-200',
              expanded && 'rotate-90'
            )
          "
        />
      </Button>

      <span class="flex min-w-0 flex-1 flex-col gap-0">
        <span class="flex min-w-0 items-center gap-1 text-xs/tight">
          <button
            v-if="hasModelLabelControl"
            ref="modelLabelControl"
            type="button"
            class="m-0 min-w-0 cursor-pointer appearance-none rounded-sm border-0 bg-transparent p-0 text-left font-normal wrap-break-word outline-none hover:text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            :title="displayModelName"
            @click="handleModelLabelClick"
          >
            {{ displayModelName }}
          </button>
          <span
            v-else
            class="min-w-0 font-normal wrap-break-word"
            :title="displayModelName"
          >
            {{ displayModelName }}
          </span>
          <span
            v-if="hasMultipleReferences"
            data-testid="missing-model-reference-count"
            class="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-sm bg-accent px-1 text-2xs font-semibold"
          >
            {{ model.referencingNodes.length }}
          </span>
          <Button
            variant="muted-textonly"
            size="icon-sm"
            class="size-6 shrink-0 hover:bg-transparent hover:text-foreground focus-visible:ring-inset"
            :aria-label="linkLabel"
            :title="linkLabel"
            @click="copyModelLink"
          >
            <i aria-hidden="true" class="icon-[lucide--link]" />
          </Button>
        </span>
        <span
          v-if="modelMetadataLabel"
          class="block text-2xs/tight"
          :class="isUnknownCategory ? 'text-warning' : 'text-muted-foreground'"
        >
          {{ modelMetadataLabel }}
        </span>
      </span>

      <template v-if="showImportAction">
        <Button
          v-if="!isCloudImportDownloadActive"
          data-testid="missing-model-import"
          variant="secondary"
          size="sm"
          class="shrink-0 focus-visible:ring-inset"
          @click="handleImportCloud"
        >
          {{ t('g.import') }}
        </Button>
        <div
          v-else
          ref="cloudProgress"
          role="progressbar"
          :aria-label="t('rightSidePanel.missingModels.importing')"
          :aria-valuenow="cloudImportProgressPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          tabindex="-1"
          class="flex h-8 w-16 shrink-0 items-center"
        >
          <span
            class="block h-1.5 w-full overflow-hidden rounded-full bg-muted"
          >
            <span
              class="block h-full rounded-full bg-primary transition-all duration-200 ease-linear"
              :style="{ width: `${cloudImportProgressPercent}%` }"
            />
          </span>
        </div>
        <span
          v-if="isCloudImportDownloadActive"
          role="status"
          aria-live="polite"
          class="sr-only"
        >
          {{ t('rightSidePanel.missingModels.importing') }}
        </span>
      </template>

      <template v-else>
        <Button
          v-if="showGatedRepoAction"
          :tooltip="t('rightSidePanel.missingModels.gatedModelTooltip')"
          :as="usesNativeModelAccess ? 'button' : 'a'"
          :type="usesNativeModelAccess ? 'button' : undefined"
          :href="usesNativeModelAccess ? undefined : gatedRepoUrl"
          :target="usesNativeModelAccess ? undefined : '_blank'"
          :rel="usesNativeModelAccess ? undefined : 'noopener noreferrer'"
          data-testid="missing-model-gated-access"
          variant="muted-textonly"
          size="icon"
          class="shrink-0 text-warning hover:text-warning focus-visible:ring-inset"
          :aria-label="
            t(
              usesNativeModelAccess
                ? 'rightSidePanel.missingModels.openHuggingFaceRepoDesktop'
                : 'rightSidePanel.missingModels.openHuggingFaceRepoNewTab',
              { model: model.name },
              { escapeParameter: false }
            )
          "
          @click="handleOpenGatedRepo"
        >
          <i aria-hidden="true" class="icon-[lucide--lock]" />
        </Button>
        <Button
          v-if="showDownloadAction && hostDownloadState.status === 'idle'"
          data-testid="missing-model-download"
          variant="secondary"
          size="sm"
          class="shrink-0 focus-visible:ring-inset"
          :aria-label="
            t(
              'rightSidePanel.missingModels.downloadModel',
              { model: model.name },
              { escapeParameter: false }
            )
          "
          :aria-describedby="
            showGatedRepoAction ? gatedDownloadDescriptionId : undefined
          "
          @click="handleDownload"
        >
          {{ t('g.download') }}
        </Button>
        <Button
          v-else-if="
            showDownloadAction && hostDownloadState.status === 'failed'
          "
          data-testid="missing-model-download-retry"
          variant="secondary"
          size="sm"
          class="shrink-0 focus-visible:ring-inset"
          :aria-label="
            t(
              'rightSidePanel.missingModels.retryDownloadModel',
              { model: model.name },
              { escapeParameter: false }
            )
          "
          :title="t('rightSidePanel.missingModels.downloadFailedHint')"
          @click="handleDownload"
        >
          {{ t('rightSidePanel.missingModels.retryDownload') }}
        </Button>
        <template
          v-else-if="showDownloadAction && (canToggleHostPause || canCancel)"
        >
          <Button
            v-if="canToggleHostPause"
            data-testid="missing-model-download-pause"
            variant="muted-textonly"
            size="icon-sm"
            class="size-8 shrink-0 hover:text-foreground focus-visible:ring-inset"
            :aria-label="
              t(
                isHostDownloadPaused
                  ? 'rightSidePanel.missingModels.resumeDownloadModel'
                  : 'rightSidePanel.missingModels.pauseDownloadModel',
                { model: model.name },
                { escapeParameter: false }
              )
            "
            @click="toggleHostDownloadPause"
          >
            <i
              aria-hidden="true"
              :class="
                isHostDownloadPaused
                  ? 'icon-[lucide--play]'
                  : 'icon-[lucide--pause]'
              "
            />
          </Button>
          <Button
            v-if="canCancel"
            data-testid="missing-model-download-cancel"
            variant="muted-textonly"
            size="icon-sm"
            class="size-8 shrink-0 hover:text-foreground focus-visible:ring-inset"
            :aria-label="
              t(
                'rightSidePanel.missingModels.cancelDownloadModel',
                { model: model.name },
                { escapeParameter: false }
              )
            "
            @click="cancelHostDownload"
          >
            <i aria-hidden="true" class="icon-[lucide--x]" />
          </Button>
        </template>
        <Badge
          v-else-if="showDownloadAction && hostDownloadState.status === 'done'"
          data-testid="missing-model-downloaded"
          role="status"
          variant="compact"
          severity="success"
        >
          {{ t('rightSidePanel.missingModels.downloaded') }}
        </Badge>
        <span
          v-if="showGatedRepoAction"
          :id="gatedDownloadDescriptionId"
          hidden
        >
          {{ t('rightSidePanel.missingModels.gatedModelDownloadTooltip') }}
        </span>
      </template>

      <Button
        v-if="showAskAgentAction"
        data-testid="missing-model-ask-agent"
        variant="secondary"
        size="sm"
        class="shrink-0 focus-visible:ring-inset"
        :aria-label="askAgentLabel"
        @click="handleAskAgent"
      >
        <span class="min-w-0 truncate text-foreground">
          {{ t('rightSidePanel.askAgent') }}
        </span>
      </Button>

      <Button
        v-if="!hasMultipleReferences && !isUnknownCategory && primaryReference"
        data-testid="missing-model-locate"
        variant="muted-textonly"
        size="icon-sm"
        :aria-label="t('rightSidePanel.missingModels.locateNode')"
        class="size-8 shrink-0 hover:text-foreground focus-visible:ring-inset"
        @click="handleLocatePrimary"
      >
        <i aria-hidden="true" class="icon-[lucide--locate]" />
      </Button>
    </div>

    <MissingModelDownloadProgress
      v-if="showDownloadAction && activeHostDownload"
      :state="activeHostDownload"
      :model-name="model.name"
      :class="hasMultipleReferences && 'pl-5'"
    />

    <div
      v-if="model.replacements?.length"
      data-testid="missing-model-replacements"
      class="flex flex-col pl-5"
    >
      <span
        :id="replacementsLabelId"
        class="text-2xs/tight text-muted-foreground"
      >
        {{ t('rightSidePanel.missingModels.availableReplacements') }}
      </span>
      <ul :aria-labelledby="replacementsLabelId" class="m-0 list-none p-0">
        <li
          v-for="replacement in model.replacements"
          :key="replacement"
          class="flex min-h-8 min-w-0 items-center gap-2"
        >
          <span
            class="min-w-0 flex-1 text-xs/tight wrap-break-word"
            :title="replacement"
          >
            {{ replacement }}
          </span>
          <Button
            data-testid="missing-model-use-replacement"
            variant="secondary"
            size="sm"
            class="shrink-0 focus-visible:ring-inset"
            :aria-label="
              t(
                'rightSidePanel.missingModels.useReplacement',
                { model: replacement },
                { escapeParameter: false }
              )
            "
            @click="handleUseReplacement(replacement)"
          >
            {{ t('rightSidePanel.missingModels.use') }}
          </Button>
        </li>
      </ul>
    </div>

    <TransitionCollapse>
      <ul
        v-if="showReferenceList"
        :class="
          cn(
            'm-0 list-none p-0',
            (hasMultipleReferences || isUnknownCategory) && 'pl-5'
          )
        "
      >
        <li
          v-for="ref in model.referencingNodes"
          :key="`${String(ref.nodeId)}::${ref.widgetName}`"
          class="min-w-0"
        >
          <div class="flex min-h-8 min-w-0 items-center gap-2">
            <button
              type="button"
              class="m-0 inline max-w-full cursor-pointer appearance-none rounded-sm border-0 bg-transparent p-0 text-left text-xs/tight font-normal wrap-break-word text-muted-foreground outline-none hover:text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
              @click="emit('locateModel', String(ref.nodeId))"
            >
              {{
                getNodeDisplayLabel(ref.nodeId, model.representative.nodeType)
              }}
            </button>
            <Button
              data-testid="missing-model-locate"
              variant="muted-textonly"
              size="icon-sm"
              :aria-label="t('rightSidePanel.missingModels.locateNode')"
              class="ml-auto size-8 shrink-0 hover:text-foreground focus-visible:ring-inset"
              @click="emit('locateModel', String(ref.nodeId))"
            >
              <i aria-hidden="true" class="icon-[lucide--locate]" />
            </Button>
          </div>
        </li>
      </ul>
    </TransitionCollapse>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  useId,
  useTemplateRef,
  watch
} from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { cn } from '@comfyorg/tailwind-utils'

import { selectionEmphasisClass } from '@/platform/workflowErrors/panel/selectionEmphasis'
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import TransitionCollapse from '@comfyorg/design-system/transition/TransitionCollapse'
import type { MissingModelViewModel } from '@/platform/workflowErrors/missingModel/types'
import type { UploadModelDialogContext } from '@/platform/assets/types/modelImport'

import { useModelUpload } from '@/platform/assets/composables/useModelUpload'
import {
  useMissingModelInteractions,
  getModelStateKey,
  getNodeDisplayLabel
} from '@/platform/workflowErrors/missingModel/composables/useMissingModelInteractions'
import { useMissingModelDownload } from '@/platform/workflowErrors/missingModel/composables/useMissingModelDownload'
import { formatDownloadedBytes } from '@/platform/workflowErrors/missingModel/missingModelDownloadProgress'
import MissingModelDownloadProgress from '@/platform/workflowErrors/missingModel/components/MissingModelDownloadProgress.vue'
import { useMissingModelDownloadStore } from '@/platform/workflowErrors/missingModel/missingModelDownloadStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { isCloud } from '@/platform/distribution/types'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { buildMissingModelErrorContext } from '@/platform/workflowErrors/panel/buildAgentErrorContext'
import {
  isModelDownloadable,
  isTrustedHuggingFaceUrl,
  toBrowsableUrl
} from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { formatSize } from '@/utils/formatUtil'
import { trackMissingModelsUserAction } from '@/platform/telemetry/utils/missingModelTelemetry'

const {
  model,
  directory,
  isAssetSupported,
  canCloudImport = true,
  highlighted
} = defineProps<{
  model: MissingModelViewModel
  directory: string | null
  isAssetSupported: boolean
  canCloudImport?: boolean
  /** Emphasize the header row (model referenced by the canvas selection). */
  highlighted?: boolean
}>()

const emit = defineEmits<{
  locateModel: [nodeId: string]
}>()

const { t } = useI18n()
const { copyToClipboard } = useCopyToClipboard()

const modelKey = computed(() =>
  getModelStateKey(model.name, directory, isAssetSupported)
)

const downloadStatus = computed(() => getDownloadStatus(modelKey.value))
const isUnknownCategory = computed(() => directory === null)
const isDownloadActive = computed(
  () =>
    downloadStatus.value?.status === 'running' ||
    downloadStatus.value?.status === 'created'
)
const isCloudImportDownloadActive = computed(
  () => isCloud && canCloudImport && isDownloadActive.value
)
const cloudImportProgressPercent = computed(() =>
  Math.round((downloadStatus.value?.progress ?? 0) * 100)
)
const replacementsLabelId = useId()
const hasMultipleReferences = computed(() => model.referencingNodes.length > 1)
const primaryReference = computed(() => model.referencingNodes[0])
const hasModelLabelControl = computed(
  () =>
    hasMultipleReferences.value ||
    (!isUnknownCategory.value && !!primaryReference.value)
)
const linkLabel = computed(() =>
  model.representative.url
    ? t('rightSidePanel.missingModels.copyUrl')
    : t('rightSidePanel.missingModels.copyModelName')
)

const store = useMissingModelStore()
const { selectedLibraryModel } = storeToRefs(store)
const cloudProgress = useTemplateRef<HTMLElement>('cloudProgress')
const modelLabelControl = useTemplateRef<HTMLButtonElement>('modelLabelControl')
const {
  fileSizeFor,
  gatedRepoUrlFor,
  prefetchModelMetadata,
  downloadMissingModel,
  openModelAccessPage
} = useMissingModelDownload()

const expanded = computed(
  () =>
    store.modelExpandState[modelKey.value] ??
    (isUnknownCategory.value && hasMultipleReferences.value)
)
const showReferenceList = computed(
  () =>
    (isUnknownCategory.value && model.referencingNodes.length === 1) ||
    (hasMultipleReferences.value && expanded.value)
)

const displayModelName = computed(() => {
  if (!isCloudImportDownloadActive.value) return model.name

  return (
    downloadStatus.value?.assetName ??
    selectedLibraryModel.value[modelKey.value] ??
    model.name
  )
})

const downloadable = computed(() => {
  const rep = model.representative
  return !!(
    rep.url &&
    rep.directory &&
    isModelDownloadable({
      name: rep.name,
      url: rep.url,
      directory: rep.directory
    })
  )
})

const showDownloadAction = computed(() => !isCloud && downloadable.value)
const showImportAction = computed(() => isCloud && canCloudImport)
const missingModelDownloadStore = useMissingModelDownloadStore()
const hostDownloadModel = computed(() => {
  const { name, url, directory } = model.representative
  return url && directory ? { name, url, directory } : undefined
})
const hostDownloadState = computed(() =>
  hostDownloadModel.value
    ? missingModelDownloadStore.stateFor(hostDownloadModel.value)
    : { status: 'idle' as const }
)
const isHostDownloadPaused = computed(
  () =>
    hostDownloadState.value.status === 'downloading' &&
    hostDownloadState.value.paused
)
const canToggleHostPause = computed(() => {
  const target = hostDownloadModel.value
  const state = hostDownloadState.value
  return (
    !!target &&
    state.status === 'downloading' &&
    missingModelDownloadStore.canControl(target, 'pauseDownload') &&
    missingModelDownloadStore.canControl(target, 'resumeDownload')
  )
})
const canCancel = computed(
  () =>
    !!hostDownloadModel.value &&
    missingModelDownloadStore.canControl(
      hostDownloadModel.value,
      'cancelDownload'
    )
)

function cancelHostDownload() {
  if (hostDownloadModel.value)
    missingModelDownloadStore.cancel(hostDownloadModel.value)
}

function toggleHostDownloadPause() {
  const target = hostDownloadModel.value
  const state = hostDownloadState.value
  if (!target || state.status !== 'downloading') return
  if (state.paused) missingModelDownloadStore.resume(target)
  else missingModelDownloadStore.pause(target)
}
const activeHostDownload = computed(() => {
  const state = hostDownloadState.value
  return state.status === 'requested' ||
    state.status === 'pending' ||
    state.status === 'downloading'
    ? state
    : undefined
})
const gatedRepoUrl = computed(() => {
  const url = model.representative.url
  const repoUrl = url ? gatedRepoUrlFor(url) : undefined
  return repoUrl && isTrustedHuggingFaceUrl(repoUrl) ? repoUrl : undefined
})
const showGatedRepoAction = computed(
  () => showDownloadAction.value && !!gatedRepoUrl.value
)

const { canAskAgent, askAgentAboutIssues } = useAskAgentPort()

const showAskAgentAction = computed(
  () =>
    canAskAgent.value &&
    !showImportAction.value &&
    !showDownloadAction.value &&
    !model.replacements?.length
)

const askAgentLabel = computed(() =>
  t(
    'rightSidePanel.askAgentAbout',
    { title: model.name },
    { escapeParameter: false }
  )
)

function handleAskAgent() {
  trackMissingModelsUserAction({
    surface: 'error_panel',
    action: 'ask_agent',
    modelDirectory: directory,
    isGated: showGatedRepoAction.value
  })
  void askAgentAboutIssues(buildMissingModelErrorContext(model, directory))
}

const usesNativeModelAccess = !!window.__comfyDesktop2?.openModelAccessPage
const gatedDownloadDescriptionId = useId()

const downloadSizeLabel = computed(() => {
  if (!showDownloadAction.value) return undefined

  const downloaded = formatDownloadedBytes(hostDownloadState.value)
  if (downloaded) return downloaded

  const url = model.representative.url
  const size = url ? fileSizeFor(url) : undefined
  return size ? formatSize(size) : undefined
})
const modelTypeLabel = computed(
  () => directory ?? t('rightSidePanel.missingModels.unknownCategory')
)
const modelMetadataLabel = computed(() =>
  [modelTypeLabel.value, downloadSizeLabel.value].filter(Boolean).join(' · ')
)

const missingModelUploadContext = computed<
  UploadModelDialogContext | undefined
>(() => {
  if (!canCloudImport || !directory) return undefined

  return {
    kind: 'missing-model-resolution',
    missingModelName: model.name,
    requiredModelType: directory,
    replacementTargets: model.referencingNodes.map((ref) => ({
      nodeId: String(ref.nodeId),
      nodeLabel: getNodeDisplayLabel(ref.nodeId, model.representative.nodeType),
      widgetName: ref.widgetName
    }))
  }
})

const { showUploadDialog } = useModelUpload(
  (result) => {
    handleUploadedModelImport(modelKey.value, result)

    if (result.status === 'success') {
      handleLibrarySelect()
    }
  },
  () => missingModelUploadContext.value
)

onMounted(() => {
  if (isCloud) return

  const url = model.representative.url
  if (url && downloadable.value) {
    void prefetchModelMetadata(url)
  }
})

function handleImportCloud() {
  trackMissingModelsUserAction({
    surface: 'error_panel',
    action: 'import_cloud',
    modelDirectory: directory
  })
  showUploadDialog()
}

function handleUseReplacement(replacement: string) {
  trackMissingModelsUserAction({
    surface: 'error_panel',
    action: 'use_replacement',
    modelDirectory: directory
  })
  replaceModelOnNodes(model.name, model.referencingNodes, replacement)
}

function handleDownload() {
  const rep = model.representative
  if (rep.url && rep.directory) {
    trackMissingModelsUserAction({
      surface: 'error_panel',
      action:
        hostDownloadState.value.status === 'failed'
          ? 'retry_download'
          : 'download_single',
      modelDirectory: rep.directory,
      isGated: showGatedRepoAction.value
    })
    downloadMissingModel({
      name: rep.name,
      url: rep.url,
      directory: rep.directory
    })
  } else {
    console.warn('[MissingModelRow] Cannot download: missing url or directory')
  }
}

function handleOpenGatedRepo() {
  trackMissingModelsUserAction({
    surface: 'error_panel',
    action: 'open_gated_repo',
    modelDirectory: directory,
    isGated: true
  })
  if (!usesNativeModelAccess) return

  const repoUrl = gatedRepoUrl.value
  if (repoUrl) void openModelAccessPage(repoUrl)
}

function handleLocatePrimary() {
  const ref = primaryReference.value
  if (ref) emit('locateModel', String(ref.nodeId))
}

function copyModelLink() {
  trackMissingModelsUserAction({
    surface: 'error_panel',
    action: 'copy_link',
    modelDirectory: directory,
    isGated: showGatedRepoAction.value
  })
  const url = model.representative.url
  copyToClipboard(url ? toBrowsableUrl(url) : model.name)
}

const {
  confirmLibrarySelect,
  replaceModelOnNodes,
  getDownloadStatus,
  handleUploadedModelImport
} = useMissingModelInteractions()

function handleToggleExpand() {
  store.modelExpandState[modelKey.value] = !expanded.value
}

function handleModelLabelClick() {
  if (hasMultipleReferences.value) {
    handleToggleExpand()
    return
  }

  handleLocatePrimary()
}

watch(
  () => downloadStatus.value?.status,
  (status) => {
    if (!isCloud || status !== 'completed') return
    const completedAssetName = downloadStatus.value?.assetName
    if (completedAssetName) {
      selectedLibraryModel.value[modelKey.value] = completedAssetName
    }
    handleLibrarySelect()
  },
  { immediate: true }
)

watch(isCloudImportDownloadActive, async (isActive, wasActive) => {
  await nextTick()
  if (isActive) {
    cloudProgress.value?.focus()
  } else if (wasActive) {
    modelLabelControl.value?.focus()
  }
})

function handleLibrarySelect() {
  confirmLibrarySelect(
    modelKey.value,
    model.name,
    model.referencingNodes,
    directory
  )
}
</script>
