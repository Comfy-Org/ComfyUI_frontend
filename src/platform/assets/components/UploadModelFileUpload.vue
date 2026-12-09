<template>
  <div class="flex min-h-0 flex-auto flex-col gap-6">
    <div
      class="flex min-h-0 flex-auto basis-0 flex-col gap-4 overflow-y-auto text-sm text-muted-foreground"
    >
      <div
        class="relative flex items-center gap-3 overflow-hidden rounded-lg bg-secondary px-4 py-3"
        v-bind="progressAttrs"
      >
        <div
          v-if="isTransferring"
          class="pointer-events-none absolute inset-y-0 left-0 bg-primary/30 transition-[width]"
          :style="{ width: `${percent}%` }"
        />
        <i aria-hidden="true" class="relative icon-[lucide--box] size-5" />
        <div class="relative flex min-w-0 flex-1 flex-col gap-1">
          <p class="m-0 truncate text-foreground" :title="state.file.name">
            {{ title }}
          </p>
          <p class="m-0">{{ sizeText }}</p>
        </div>
      </div>

      <p
        v-if="state.status === 'failed'"
        role="alert"
        class="m-0 text-destructive"
      >
        {{ state.error }}
      </p>

      <UploadModelDestination v-if="showDestination" v-model="destination" />

      <div v-if="showTypePicker" class="flex flex-col gap-2">
        <div class="flex flex-col gap-1">
          <span>{{ $t('assetBrowser.modelTypeSelectorLabel') }}</span>
          <p
            v-if="showAllProjectsHint"
            class="m-0 text-xs"
          >
            {{ $t('assetBrowser.modelAvailableInAllProjects') }}
          </p>
        </div>
        <AppSingleSelect
          v-model="modelType"
          :label="typeSelectorLabel"
          :accessible-label="$t('assetBrowser.modelTypeSelectorLabel')"
          :options="typeOptions"
          :disabled="isLoading"
          data-attr="upload-model-file-type-selector"
        />
      </div>

      <div v-if="typesUnavailable" class="flex items-center gap-2">
        <p role="alert" class="m-0 text-destructive">
          {{ $t('assetBrowser.fileUpload.typesNotLoaded') }}
        </p>
        <Button
          variant="muted-textonly"
          size="sm"
          data-attr="upload-model-file-types-retry-button"
          @click="fetchModelTypes"
        >
          {{ $t('assetBrowser.fileUpload.tryAgain') }}
        </Button>
      </div>

      <div v-if="state.status === 'done'" class="flex flex-col gap-2">
        <p class="m-0 font-bold text-foreground">{{ doneTitle }}</p>
        <p class="m-0">{{ doneDetail }}</p>
      </div>

      <p v-if="transferEstimate" class="m-0">{{ transferEstimate }}</p>
      <p role="status" :class="cn('m-0', !statusLine && 'sr-only')">
        {{ statusLine }}
      </p>
    </div>

    <div class="flex w-full shrink-0 justify-end gap-2">
      <Button
        v-if="canCancel"
        variant="secondary"
        size="lg"
        data-attr="upload-model-file-cancel-button"
        @click="emit('cancel')"
      >
        {{ $t('g.cancel') }}
      </Button>
      <Button
        v-else-if="isWaitingOnServer"
        variant="secondary"
        size="lg"
        data-attr="upload-model-file-close-button"
        @click="emit('close')"
      >
        {{ $t('g.close') }}
      </Button>
      <template v-else-if="state.status === 'stillAdding'">
        <Button
          variant="muted-textonly"
          size="lg"
          data-attr="upload-model-file-close-button"
          @click="emit('close')"
        >
          {{ $t('g.close') }}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          data-attr="upload-model-file-check-button"
          @click="emit('check')"
        >
          {{ $t('assetBrowser.fileUpload.checkAgain') }}
        </Button>
      </template>
      <template v-else-if="state.status === 'done'">
        <Button
          variant="muted-textonly"
          size="lg"
          data-attr="upload-model-file-another-button"
          @click="emit('back')"
        >
          {{ $t('assetBrowser.importAnother') }}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          data-attr="upload-model-file-finish-button"
          @click="emit('close')"
        >
          {{ $t('assetBrowser.finish') }}
        </Button>
      </template>
      <template v-else>
        <Button
          variant="muted-textonly"
          size="lg"
          data-attr="upload-model-file-back-button"
          @click="emit('back')"
        >
          {{ $t('g.back') }}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          data-attr="upload-model-file-upload-button"
          :disabled="!modelType"
          @click="emit('upload')"
        >
          {{ uploadLabel }}
        </Button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import Button from '@comfyorg/design-system/button/Button'
import UploadModelDestination from '@/platform/assets/components/UploadModelDestination.vue'
import { useModelTypes } from '@/platform/assets/composables/useModelTypes'
import type {
  ModelFileUpload,
  UploadDestination
} from '@/platform/assets/composables/useUploadModelFile'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { formatSize } from '@comfyorg/shared-frontend-utils/formatUtil'

const {
  state,
  folders,
  canChooseDestination = false
} = defineProps<{
  state: Exclude<ModelFileUpload, { status: 'idle' }>
  folders: readonly string[]
  canChooseDestination?: boolean
}>()

const modelType = defineModel<string>({ required: true })
const destination = defineModel<UploadDestination>('destination', {
  default: 'library'
})

const emit = defineEmits<{
  upload: []
  cancel: []
  back: []
  close: []
  check: []
}>()

const { t, locale } = useI18n()
const { modelTypes, isLoading, fetchModelTypes } = useModelTypes()
const projectsStore = useProjectsStore()

const showAllProjectsHint = computed(
  () =>
    projectsStore.available &&
    projectsStore.selectedProject !== undefined &&
    !projectsStore.selectedProject.is_default
)

const typesUnavailable = computed(
  () => showTypePicker.value && !isLoading.value && folders.length === 0
)

const typeSelectorLabel = computed(() =>
  isLoading.value
    ? t('g.loading')
    : t('assetBrowser.modelTypeSelectorPlaceholder')
)

const isTransferring = computed(
  () => state.status === 'uploading' || state.status === 'reconnecting'
)

const percent = computed(() =>
  (state.status === 'uploading' || state.status === 'reconnecting') &&
  state.file.size > 0
    ? Math.round((state.sent / state.file.size) * 100)
    : 0
)

const canCancel = computed(
  () =>
    isTransferring.value ||
    state.status === 'stopping' ||
    state.status === 'removing' ||
    state.status === 'checking'
)

const transferEstimate = computed(() => {
  if (
    state.status === 'uploading' &&
    state.bytesPerSecond &&
    state.bytesPerSecond > 0
  ) {
    return t('assetBrowser.fileUpload.transferEstimate', {
      rate: formatSize(Math.max(1, Math.round(state.bytesPerSecond))),
      time: formatTimeLeft(
        Math.ceil((state.file.size - state.sent) / state.bytesPerSecond)
      )
    })
  }
  return undefined
})

const statusLine = computed(() => {
  if (state.status === 'reconnecting')
    return t('assetBrowser.fileUpload.reconnecting')
  if (state.status === 'saving') return t('assetBrowser.fileUpload.saving')
  if (state.status === 'stopping') return t('assetBrowser.fileUpload.stopping')
  if (state.status === 'checking') return t('assetBrowser.fileUpload.checking')
  if (state.status === 'removing')
    return t('assetBrowser.fileUpload.removingEarlier')
  if (state.status === 'stillAdding')
    return t('assetBrowser.fileUpload.stillAdding')
  if (state.status === 'adding')
    return t('assetBrowser.fileUpload.addingToDeployment')
  return undefined
})

const showTypePicker = computed(
  () => state.status === 'chosen' || state.status === 'failed'
)

const showDestination = computed(
  () => canChooseDestination && showTypePicker.value
)

const isWaitingOnServer = computed(
  () => state.status === 'saving' || state.status === 'adding'
)

const doneTitle = computed(() =>
  state.status === 'done' && state.onDeployment
    ? t('assetBrowser.fileUpload.ready')
    : t('assetBrowser.modelUploaded')
)

const doneDetail = computed(() =>
  state.status === 'done' && state.onDeployment
    ? t('assetBrowser.fileUpload.findInLoader')
    : t('assetBrowser.findInLibrary', { type: modelTypeLabel.value })
)

const uploadLabel = computed(() => {
  if (state.status !== 'failed') return t('assetBrowser.fileUpload.upload')
  return state.libraryOffered && destination.value === 'library'
    ? t('assetBrowser.fileUpload.uploadToLibrary')
    : t('assetBrowser.fileUpload.tryAgain')
})

function formatTimeLeft(seconds: number) {
  const units = [
    { unit: 'hour', count: Math.floor(seconds / 3600) },
    { unit: 'minute', count: Math.floor((seconds % 3600) / 60) },
    { unit: 'second', count: seconds % 60 }
  ]
  return units
    .filter(
      ({ unit, count }) => count > 0 || (unit === 'second' && seconds === 0)
    )
    .map(({ unit, count }) =>
      new Intl.NumberFormat(locale.value, {
        style: 'unit',
        unit,
        unitDisplay: 'narrow'
      }).format(count)
    )
    .join(' ')
}

const progressAttrs = computed(() =>
  isTransferring.value
    ? {
        role: 'progressbar',
        'aria-label': title.value,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': percent.value
      }
    : {}
)

const title = computed(() =>
  isTransferring.value
    ? t('assetBrowser.fileUpload.uploading', { name: state.file.name })
    : state.file.name
)

const sizeText = computed(() =>
  state.status === 'uploading' || state.status === 'reconnecting'
    ? t('assetBrowser.fileUpload.progress', {
        sent: formatSize(state.sent),
        total: formatSize(state.file.size)
      })
    : formatSize(state.file.size)
)

const typeOptions = computed(() =>
  folders.map((value) => ({
    value,
    name: modelTypes.value.find((type) => type.value === value)?.name ?? value
  }))
)

const modelTypeLabel = computed(() => {
  const folder = state.status === 'done' ? state.modelType : modelType.value
  return (
    typeOptions.value.find((option) => option.value === folder)?.name ?? folder
  )
})
</script>
