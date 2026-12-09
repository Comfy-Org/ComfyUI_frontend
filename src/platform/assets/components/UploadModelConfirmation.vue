<template>
  <div class="flex flex-col gap-4 text-sm text-muted-foreground">
    <div class="flex flex-col gap-2">
      <p class="m-0">
        {{ $t('assetBrowser.modelAssociatedWithLink') }}
      </p>
      <div class="flex items-center gap-3 rounded-lg bg-secondary px-4 py-2">
        <img
          v-if="previewImage"
          :src="previewImage"
          :alt="metadata?.filename || metadata?.name || 'Model preview'"
          class="size-14 shrink-0 rounded-sm object-cover"
        />
        <p class="m-0 min-w-0 flex-1 truncate text-foreground">
          {{ metadata?.filename || metadata?.name }}
        </p>
      </div>
    </div>

    <div
      v-if="isMissingModelResolution"
      class="flex flex-col gap-2 rounded-lg bg-secondary px-4 py-3"
    >
      <i18n-t
        keypath="assetBrowser.missingModelImportWillReplace"
        tag="p"
        class="m-0 text-foreground"
      >
        <template #model>
          <span>{{ missingModelName }}</span>
        </template>
      </i18n-t>
      <ul class="m-0 list-none space-y-1 p-0">
        <li
          v-for="target in replacementTargets"
          :key="`${target.nodeId}:${target.widgetName}`"
          class="flex min-w-0 items-center gap-2"
        >
          <span class="min-w-0 truncate">
            {{ target.nodeLabel }}
          </span>
          <span class="shrink-0"> - {{ target.widgetName }} </span>
        </li>
      </ul>
    </div>

    <!-- Model Type Selection -->
    <div class="flex flex-col gap-2">
      <div class="flex flex-col gap-1">
        <div class="flex items-center gap-2">
          <label>
            {{ $t('assetBrowser.modelTypeSelectorLabel') }}
          </label>
          <i aria-hidden="true" class="icon-[lucide--circle-question-mark]" />
          <span v-if="!isMissingModelResolution">
            {{ $t('assetBrowser.notSureLeaveAsIs') }}
          </span>
        </div>
        <p v-if="showAllProjectsHint" class="m-0 text-xs">
          {{ $t('assetBrowser.modelAvailableInAllProjects') }}
        </p>
      </div>
      <AppSingleSelect
        v-model="modelValue"
        :label="
          isLoading
            ? $t('g.loading')
            : $t('assetBrowser.modelTypeSelectorPlaceholder')
        "
        :options="modelTypes"
        :disabled="isLoading || isMissingModelResolution"
        data-attr="upload-model-step2-type-selector"
      />
      <i18n-t
        v-if="isMissingModelResolution"
        keypath="assetBrowser.missingModelImportTypeLocked"
        tag="span"
        class="text-muted-foreground"
      >
        <template #type>
          <span>{{ selectedModelTypeLabel }}</span>
        </template>
      </i18n-t>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import { useModelTypes } from '@/platform/assets/composables/useModelTypes'
import type { UploadModelDialogContext } from '@/platform/assets/types/modelImport'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import type { AssetMetadata } from '@comfyorg/assets-core/schema'

const { uploadContext } = defineProps<{
  metadata?: AssetMetadata
  previewImage?: string
  uploadContext?: UploadModelDialogContext
}>()

const modelValue = defineModel<string | undefined>()

const { modelTypes, isLoading } = useModelTypes()
const projectsStore = useProjectsStore()

const showAllProjectsHint = computed(
  () =>
    projectsStore.available &&
    projectsStore.selectedProject !== undefined &&
    !projectsStore.selectedProject.is_default
)

const isMissingModelResolution = computed(
  () => uploadContext?.kind === 'missing-model-resolution'
)
const missingModelName = computed(() =>
  uploadContext?.kind === 'missing-model-resolution'
    ? uploadContext.missingModelName
    : ''
)
const replacementTargets = computed(() =>
  uploadContext?.kind === 'missing-model-resolution'
    ? uploadContext.replacementTargets
    : []
)
const selectedModelTypeLabel = computed(() => {
  const value =
    uploadContext?.kind === 'missing-model-resolution'
      ? uploadContext.requiredModelType
      : modelValue.value
  return (
    modelTypes.value.find((option) => option.value === value)?.name ?? value
  )
})
</script>
