<template>
  <BaseModalLayout
    v-model:right-panel-open="isRightPanelOpen"
    :labels="modalLayoutLabels"
    data-testid="asset-browser-modal"
    data-component-id="AssetBrowserModal"
    class="size-full max-h-full max-w-full min-w-0"
    :content-title="displayTitle"
    :right-panel-title="$t('assetBrowser.modelInfo.title')"
    @close="handleClose"
  >
    <template v-if="shouldShowLeftPanel" #leftPanelHeaderTitle>
      <i class="icon-[comfy--ai-model]" />
      <h2 class="flex-auto text-base font-semibold text-nowrap select-none">
        {{ displayTitle }}
      </h2>
    </template>
    <template v-if="shouldShowLeftPanel" #leftPanel>
      <LeftSidePanel
        v-model="selectedNavItem"
        data-component-id="AssetBrowserModal-LeftSidePanel"
        :nav-items
      />
    </template>

    <template #header>
      <div
        class="flex w-full items-center justify-between gap-2"
        @click.self="focusedAssetId = null"
      >
        <SearchInput
          v-model="searchQuery"
          :clear-label="$t('g.clear')"
          :autofocus="true"
          size="lg"
          :accessible-label="$t('assetBrowser.searchModels')"
          :placeholder="$t('g.searchPlaceholder', { subject: '' })"
          class="max-w-lg flex-1"
        />
        <Button
          v-if="isUploadButtonEnabled"
          variant="primary"
          :size="breakpoints.md ? 'lg' : 'icon'"
          :aria-label="$t('assetBrowser.uploadModel')"
          data-attr="upload-model-button"
          @click="showUploadDialog"
        >
          <i class="icon-[lucide--folder-input]" />
          <span class="hidden md:inline">{{
            $t('assetBrowser.uploadModel')
          }}</span>
        </Button>
      </div>
    </template>

    <template #contentFilter>
      <AssetFilterBar
        :assets="categoryFilteredAssets"
        :show-ownership-filter
        @filter-change="updateFilters"
        @click.self="focusedAssetId = null"
      />
    </template>

    <template #content>
      <p v-if="loadError" role="alert" class="px-4 text-destructive">
        {{ $t('assetBrowser.errorLoadingModels') }}
      </p>
      <AssetGrid
        :assets="filteredAssets"
        :loading="isLoading"
        :focused-asset-id="focusedAsset?.id"
        :empty-message
        :require-node-provider="props.nodeType === undefined"
        @asset-focus="handleAssetFocus"
        @asset-select="handleAssetSelectAndEmit"
        @asset-deleted="refreshAssets"
        @asset-show-info="handleShowInfo"
        @click="focusedAssetId = null"
      >
        <template v-if="agentQuery" #emptyAction>
          <i18n-t
            keypath="assetBrowser.askAgent.orAsk"
            tag="p"
            class="mt-1 text-center text-sm"
          >
            <template #askAgent>
              <Button
                variant="link"
                size="link"
                class="underline"
                @click="askAgentAboutSearch"
              >
                {{ $t(MODEL_SEARCH_ROW_KEYS.link) }}
              </Button>
            </template>
          </i18n-t>
        </template>
      </AssetGrid>
    </template>

    <template #rightPanel>
      <ModelInfoPanel v-if="focusedAsset" :asset="focusedAsset" :cache-key />
      <div
        v-else
        class="flex h-full items-center justify-center p-6 text-center wrap-break-word text-muted-foreground"
      >
        {{ $t('assetBrowser.modelInfo.selectModelPrompt') }}
      </div>
    </template>
  </BaseModalLayout>
</template>

<script setup lang="ts">
import { getPrimaryCategoryTag } from '@comfyorg/assets-core/metadata'
import Button from '@comfyorg/design-system/button/Button'
import BaseModalLayout from '@comfyorg/design-system/layout/BaseModalLayout'
import LeftSidePanel from '@comfyorg/design-system/navigation/LeftSidePanel'
import SearchInput from '@comfyorg/design-system/search-input/SearchInput'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useModalLayoutLabels } from '@/components/dialog/useModalLayoutLabels'
import {
  MODEL_SEARCH_ROW_KEYS,
  modelSearchAgentContext,
} from '@/components/sidebar/tabs/modelLibrary/modelSearchAgentContext'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import AssetFilterBar from '@/platform/assets/components/AssetFilterBar.vue'
import AssetGrid from '@/platform/assets/components/AssetGrid.vue'
import ModelInfoPanel from '@/platform/assets/components/modelInfo/ModelInfoPanel.vue'
import type { AssetDisplayItem } from '@/platform/assets/composables/useAssetBrowser'
import { useAssetBrowser } from '@/platform/assets/composables/useAssetBrowser'
import { useModelTypes } from '@/platform/assets/composables/useModelTypes'
import { useModelUpload } from '@/platform/assets/composables/useModelUpload'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import type { AssetBrowserModalProps } from '@/platform/assets/types/assetBrowserModalProps'
import { formatCategoryLabel } from '@/platform/assets/utils/categoryLabel'
import { useSearchQueryTracking } from '@/platform/telemetry/searchQuery/useSearchQueryTracking'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'

const { t } = useI18n()
const { flags } = useFeatureFlags()
const assetStore = useAssetsStore()
const modelToNodeStore = useModelToNodeStore()
const breakpoints = useBreakpoints(breakpointsTailwind)

const props = defineProps<AssetBrowserModalProps>()

const emit = defineEmits<{
  'asset-select': [asset: AssetDisplayItem]
  close: []
}>()

const modalLayoutLabels = useModalLayoutLabels()

const cacheKey = computed(() => {
  if (props.nodeType) return props.nodeType
  if (props.assetType) return `tag:${props.assetType}`
  return ''
})

const fetchedAssets = computed(
  () => props.overrideAssets ?? assetStore.getAssets(cacheKey.value),
)

const loadError = computed(() =>
  props.overrideAssets ? undefined : assetStore.getError(cacheKey.value),
)

const isStoreLoading = computed(() => assetStore.isModelLoading(cacheKey.value))

const isLoading = computed(
  () => isStoreLoading.value && fetchedAssets.value.length === 0,
)

async function refreshAssets(): Promise<void> {
  if (props.overrideAssets) return
  if (props.nodeType) {
    await assetStore.updateModelsForNodeType(props.nodeType)
  } else if (props.assetType) {
    await assetStore.updateModelsForTag(props.assetType)
  }
}

void refreshAssets()

const { fetchModelTypes } = useModelTypes()
void fetchModelTypes()

const { isUploadButtonEnabled, showUploadDialog } =
  useModelUpload(refreshAssets)

const {
  searchQuery,
  selectedNavItem,
  selectedCategory,
  navItems,
  categoryFilteredAssets,
  filteredAssets,
  isImportedSelected,
  updateFilters,
} = useAssetBrowser(fetchedAssets)

// Skip queries that settle while assets are still loading: their empty
// result count is not a real zero-result search.
useSearchQueryTracking(
  'model_browser',
  searchQuery,
  filteredAssets,
  () => !isStoreLoading.value,
)

const focusedAssetId = ref<string | null>(null)
const focusedAsset = computed(
  () =>
    filteredAssets.value.find((asset) => asset.id === focusedAssetId.value) ??
    null,
)
const isRightPanelOpen = ref(false)

const primaryCategoryTag = computed(() => {
  const modelTypeMode = flags.supportsModelTypeTags
  // A node-typed picker is FOR a category; title off that category rather
  // than guessing from the first asset, whose first model_type value may be
  // a different category it shares a root with.
  if (modelTypeMode && props.nodeType) {
    const mapped = modelToNodeStore.getCategoryForNodeType(props.nodeType)
    if (mapped) return mapped
  }

  const assets = fetchedAssets.value ?? []
  // Covered assets title off the model_type value they group under (so title
  // and grouping cannot diverge); uncovered assets keep the legacy verbatim
  // first tag.
  const tagFromAssets = assets
    .map((asset) => getPrimaryCategoryTag(asset, modelTypeMode))
    .find((tag): tag is string => typeof tag === 'string' && tag.length > 0)

  if (tagFromAssets) return tagFromAssets

  if (props.nodeType) {
    const mapped = modelToNodeStore.getCategoryForNodeType(props.nodeType)
    if (mapped) return mapped
  }

  if (props.assetType) return props.assetType

  return 'models'
})

const activeCategoryTag = computed(() => {
  if (selectedCategory.value !== 'all') {
    return selectedCategory.value
  }
  return primaryCategoryTag.value
})

const displayTitle = computed(() => {
  if (props.title) return props.title

  const label = formatCategoryLabel(activeCategoryTag.value)
  return t('assetBrowser.allCategory', { category: label })
})

const shouldShowLeftPanel = computed(() => {
  return props.showLeftPanel ?? true
})

const showOwnershipFilter = computed(
  () =>
    !shouldShowLeftPanel.value ||
    (selectedNavItem.value !== 'all' && selectedNavItem.value !== 'imported'),
)

const emptyMessage = computed(() => {
  if (!isImportedSelected.value) {
    return isUploadButtonEnabled.value
      ? t('assetBrowser.noResultsCanImport')
      : undefined
  }

  return isUploadButtonEnabled.value
    ? t('assetBrowser.emptyImported.canImport')
    : t('assetBrowser.emptyImported.restricted')
})

function handleClose() {
  props.onClose?.()
  emit('close')
}

const askAgentPort = useAskAgentPort()
const agentQuery = computed(() =>
  askAgentPort.canAskAgent.value ? searchQuery.value.trim() : '',
)

function askAgentAboutSearch() {
  const query = agentQuery.value
  const { nodeType, pickingFor } = props
  handleClose()
  void askAgentPort.askAgentAboutIssues(
    modelSearchAgentContext(query, {
      folder: activeCategoryTag.value,
      pick: nodeType && pickingFor ? { ...pickingFor, nodeType } : undefined,
    }),
  )
}

function handleAssetFocus(asset: AssetDisplayItem) {
  focusedAssetId.value = asset.id
}

function handleShowInfo(asset: AssetDisplayItem) {
  focusedAssetId.value = asset.id
  isRightPanelOpen.value = true
}

function handleAssetSelectAndEmit(asset: AssetDisplayItem) {
  emit('asset-select', asset)
  props.onSelect?.(asset)
}
</script>
