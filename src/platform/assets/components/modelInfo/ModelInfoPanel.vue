<template>
  <div
    data-component-id="ModelInfoPanel"
    class="flex scrollbar-custom h-full flex-col"
  >
    <PropertiesAccordionItem variant="card">
      <template #label>
        {{ t('assetBrowser.modelInfo.basicInfo') }}
      </template>
      <ModelInfoField :label="t('assetBrowser.modelInfo.displayName')">
        <div class="group flex justify-between">
          <EditableText
            :model-value="displayName"
            :is-editing="isEditingDisplayName"
            :class="cn('flex-auto break-all text-muted-foreground')"
            @dblclick="isEditingDisplayName = isEditable"
            @edit="handleDisplayNameEdit"
            @cancel="isEditingDisplayName = false"
          />
          <Button
            v-if="isEditable && !isEditingDisplayName"
            size="icon-sm"
            variant="muted-textonly"
            class="opacity-0 transition-opacity group-hover:opacity-100"
            :aria-label="t('assetBrowser.modelInfo.editDisplayName')"
            @click="isEditingDisplayName = isEditable"
          >
            <i class="icon-[lucide--square-pen] self-center" />
          </Button>
        </div>
      </ModelInfoField>
      <ModelInfoField :label="t('assetBrowser.modelInfo.fileName')">
        <span class="break-all text-muted-foreground">{{
          getAssetFilename(asset)
        }}</span>
      </ModelInfoField>
      <ModelInfoField
        v-if="sourceUrl"
        :label="t('assetBrowser.modelInfo.source')"
      >
        <a
          :href="sourceUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-muted-foreground no-underline transition-colors hover:text-foreground"
        >
          <img
            v-if="sourceName === 'Civitai'"
            src="/assets/images/civitai.svg"
            alt=""
            class="size-4 shrink-0"
          />
          <img
            v-else-if="sourceName === 'Hugging Face'"
            src="/assets/images/hf-logo.svg"
            alt=""
            class="size-4 shrink-0"
          />
          {{ t('assetBrowser.modelInfo.viewOnSource', { source: sourceName }) }}
          <i class="icon-[lucide--external-link]" />
        </a>
      </ModelInfoField>
    </PropertiesAccordionItem>

    <PropertiesAccordionItem variant="card">
      <template #label>
        {{ t('assetBrowser.modelInfo.modelTagging') }}
      </template>
      <ModelInfoField :label="t('assetBrowser.modelInfo.modelType')">
        <Select v-if="isModelTypeEditable" v-model="selectedModelType">
          <SelectTrigger>
            <SelectValue
              :placeholder="t('assetBrowser.modelInfo.selectModelType')"
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="option in modelTypes"
              :key="option.value"
              :value="option.value"
            >
              {{ option.name }}
            </SelectItem>
          </SelectContent>
        </Select>
        <template v-else>
          <div
            aria-disabled="true"
            :aria-describedby="modelTypeReadonlyReasonId"
            class="cursor-not-allowed p-2 text-muted-foreground"
          >
            {{
              modelTypes.find((o) => o.value === selectedModelType)?.name ??
              t('assetBrowser.unknown')
            }}
          </div>
          <span :id="modelTypeReadonlyReasonId" class="sr-only">
            {{ modelTypeReadonlyReason }}
          </span>
        </template>
      </ModelInfoField>
      <ModelInfoField :label="t('assetBrowser.modelInfo.compatibleBaseModels')">
        <TagEditor
          v-model="baseModels"
          :disabled="!isEditable"
          :placeholder="
            !isEditable
              ? t('assetBrowser.modelInfo.baseModelUnknown')
              : t('assetBrowser.modelInfo.addBaseModel')
          "
        />
      </ModelInfoField>
      <ModelInfoField :label="t('assetBrowser.modelInfo.additionalTags')">
        <TagEditor
          v-model="additionalTags"
          :disabled="!isEditable"
          :placeholder="
            !isEditable
              ? t('assetBrowser.modelInfo.noAdditionalTags')
              : t('assetBrowser.modelInfo.addTag')
          "
        />
      </ModelInfoField>
    </PropertiesAccordionItem>

    <PropertiesAccordionItem variant="card">
      <template #label>
        {{ t('assetBrowser.modelInfo.modelDescription') }}
      </template>
      <ModelInfoField
        v-if="triggerPhrases.length > 0"
        :label="t('assetBrowser.modelInfo.triggerPhrases')"
      >
        <template #label-action>
          <Button
            variant="muted-textonly"
            size="icon-sm"
            :title="t('g.copyAll')"
            :aria-label="t('g.copyAll')"
            @click="copyToClipboard(triggerPhrases.join(', '))"
          >
            <i class="icon-[lucide--copy] min-h-4 min-w-4 opacity-60" />
          </Button>
        </template>
        <div class="flex flex-wrap gap-1 pt-1">
          <Button
            v-for="phrase in triggerPhrases"
            :key="phrase"
            variant="muted-textonly"
            size="unset"
            :title="t('g.copyToClipboard')"
            class="text-left text-xs text-pretty whitespace-normal"
            @click="copyToClipboard(phrase)"
          >
            {{ phrase }}
            <i class="icon-[lucide--copy] min-h-4 min-w-4 opacity-60" />
          </Button>
        </div>
      </ModelInfoField>
      <ModelInfoField
        v-if="description"
        :label="t('assetBrowser.modelInfo.description')"
      >
        <p class="whitespace-pre-wrap">{{ description }}</p>
      </ModelInfoField>
      <ModelInfoField :label="t('assetBrowser.modelInfo.description')">
        <textarea
          ref="descriptionTextarea"
          v-model="userDescription"
          :disabled="!isEditable"
          :placeholder="
            !isEditable
              ? t('assetBrowser.modelInfo.descriptionNotSet')
              : t('assetBrowser.modelInfo.descriptionPlaceholder')
          "
          rows="3"
          :class="
            cn(
              'w-full resize-y scrollbar-gutter-stable rounded-lg border border-transparent bg-transparent px-3 py-2 transition-colors outline-none focus:bg-input',
              !isEditable && 'cursor-not-allowed',
            )
          "
          @keydown.escape.stop="descriptionTextarea?.blur()"
        />
      </ModelInfoField>
    </PropertiesAccordionItem>
  </div>
</template>

<script setup lang="ts">
import { useDebounceFn } from '@vueuse/core'
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import EditableText from '@comfyorg/design-system/common/EditableText'
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import Button from '@comfyorg/design-system/button/Button'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import TagEditor from '@/components/common/TagEditor.vue'
import type { AssetDisplayItem } from '@/platform/assets/composables/useAssetBrowser'
import { useModelTypes } from '@/platform/assets/composables/useModelTypes'
import { isCloud } from '@/platform/distribution/types'
import { useAssetMetadataStore } from '@/platform/assets/stores/assetMetadataStore'
import {
  getAssetAdditionalTags,
  getAssetBaseModels,
  getAssetDescription,
  getAssetDisplayName,
  getAssetFilename,
  getAssetSourceUrl,
  getAssetTriggerPhrases,
  getAssetUserDescription,
  getEditableModelType,
  getSourceName,
  resolveModelTypeTagUpdate,
} from '@comfyorg/assets-core/metadata'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { cn } from '@comfyorg/tailwind-utils'

import ModelInfoField from '@comfyorg/design-system/field/ModelInfoField'

const { t } = useI18n()
const { copyToClipboard } = useCopyToClipboard()

const descriptionTextarea = useTemplateRef<HTMLTextAreaElement>(
  'descriptionTextarea',
)

const { asset, cacheKey } = defineProps<{
  asset: AssetDisplayItem
  cacheKey?: string
}>()

const assetsStore = useAssetsStore()
const metadataStore = useAssetMetadataStore()
const { flags } = useFeatureFlags()
const { modelTypes } = useModelTypes()

const pendingUpdates = computed(() => metadataStore.getPendingUpdates(asset.id))
const pendingModelType = ref<string | undefined>(undefined)
const isEditingDisplayName = ref(false)

const { canEditAssetMetadata } = useProjectPermissions()
const isEditable = computed(() => canEditAssetMetadata(asset))
const isModelTypeEditable = computed(() => {
  if (!isCloud) return false
  return isEditable.value
})
const modelTypeReadonlyReason = computed(() =>
  !isEditable.value
    ? t('assetBrowser.modelInfo.modelTypeImmutableReadonly')
    : t('assetBrowser.modelInfo.modelTypeCoreReadonly'),
)
const modelTypeReadonlyReasonId = useId()
const displayName = computed(
  () => pendingUpdates.value.name ?? getAssetDisplayName(asset),
)
const sourceUrl = computed(() => getAssetSourceUrl(asset))
const sourceName = computed(() =>
  sourceUrl.value ? getSourceName(sourceUrl.value) : '',
)
const description = computed(() => getAssetDescription(asset))
const triggerPhrases = computed(() => getAssetTriggerPhrases(asset))

watch(
  () => asset.tags,
  () => {
    pendingModelType.value = undefined
  },
)

watch(
  () => asset,
  (currentAsset) => {
    metadataStore.syncAsset(currentAsset)
  },
  { flush: 'sync', immediate: true },
)

watch(isEditable, (editable) => {
  if (!editable) {
    isEditingDisplayName.value = false
    metadataStore.syncAsset(asset)
  }
})

function handleDisplayNameEdit(newName: string) {
  isEditingDisplayName.value = false
  if (!isEditable.value) return
  if (newName && newName !== displayName.value) {
    metadataStore.queueUpdate(asset, { name: newName }, cacheKey)
  }
}

const debouncedSaveModelType = useDebounceFn((newModelType: string) => {
  const newTags = resolveModelTypeTagUpdate(
    asset,
    newModelType,
    isModelTypeEditable.value,
    flags.supportsModelTypeTags,
  )
  if (newTags) assetsStore.updateAssetTags(asset, newTags, cacheKey)
}, 500)

const baseModels = computed({
  get: () => pendingUpdates.value.base_model ?? getAssetBaseModels(asset),
  set: (value: string[]) =>
    metadataStore.queueUpdate(asset, { base_model: value }, cacheKey),
})

const additionalTags = computed({
  get: () =>
    pendingUpdates.value.additional_tags ?? getAssetAdditionalTags(asset),
  set: (value: string[]) =>
    metadataStore.queueUpdate(asset, { additional_tags: value }, cacheKey),
})

const userDescription = computed({
  get: () =>
    pendingUpdates.value.user_description ?? getAssetUserDescription(asset),
  set: (value: string) =>
    metadataStore.queueUpdate(asset, { user_description: value }, cacheKey),
})

const selectedModelType = computed({
  get: () =>
    pendingModelType.value ??
    getEditableModelType(asset, flags.supportsModelTypeTags) ??
    undefined,
  set: (value: string | undefined) => {
    if (!value) return
    pendingModelType.value = value
    debouncedSaveModelType(value)
  },
})
</script>
