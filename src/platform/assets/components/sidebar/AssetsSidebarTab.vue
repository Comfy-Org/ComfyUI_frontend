<template>
  <SidebarTabTemplate
    ref="panelRef"
    :title="isInFolderView ? '' : $t('sideToolbar.mediaAssets.title')"
    :closable
    v-bind="$attrs"
  >
    <template #alt-title>
      <AssetsSidebarFolderHeader
        v-if="folderJobId"
        :job-id="folderJobId"
        :execution-time-in-seconds="folderExecutionTime"
        @back="exitFolderView"
      />
    </template>
    <template #header>
      <div v-if="!isInFolderView" class="overflow-x-auto px-4 pt-2 pb-px">
        <TabList v-model="activeTab">
          <Tab value="output">{{ $t('sideToolbar.labels.generated') }}</Tab>
          <Tab value="input">{{ $t('sideToolbar.labels.imported') }}</Tab>
        </TabList>
      </div>
      <div v-if="isNonDefaultProject" class="px-4 pt-2">
        <Message severity="secondary" role="note" aria-live="off">
          <template #icon>
            <i class="mt-0.5 icon-[lucide--info]" aria-hidden="true" />
          </template>
          {{ $t('projects.assetsVisibilityNotice') }}
        </Message>
      </div>
      <MediaAssetFilterBar
        v-model:search-query="searchQuery"
        v-model:sort-by="sortBy"
        v-model:view-mode="viewMode"
        v-model:date-filter="dateFilter"
        v-model:media-type-filters="mediaTypeFilters"
        :show-filters="isCloud && flags.assetsEnabled"
        :show-sort-options="isCloud || isServerSorted"
        :show-generation-time-sort="activeTab === 'output' && !isServerSorted"
      />
    </template>
    <template #body>
      <div v-bind="tabPanelAttrs" class="size-full">
        <div
          v-if="showLoadingState"
          class="grid gap-2 p-2"
          :style="skeletonGridStyle"
        >
          <div
            v-for="n in skeletonCount"
            :key="`skeleton-${n}`"
            class="flex flex-col gap-2 p-2"
          >
            <Skeleton class="aspect-square w-full rounded-lg" />
            <div class="flex flex-col gap-1">
              <Skeleton class="h-4 w-3/4" />
              <Skeleton class="h-3 w-1/2" />
            </div>
          </div>
        </div>
        <div v-else-if="showEmptyState">
          <NoResultsPlaceholder
            icon="icon-[lucide--info]"
            :title="
              $t(
                activeTab === 'input'
                  ? 'sideToolbar.noImportedFiles'
                  : 'sideToolbar.noGeneratedFiles',
              )
            "
            :message="$t('sideToolbar.noFilesFoundMessage')"
          />
        </div>
        <div
          v-else
          class="relative size-full py-2"
          @click="handleEmptySpaceClick"
        >
          <AssetsSidebarListView
            v-if="isListView"
            :asset-items="shownListViewAssets"
            :is-selected
            :selectable-assets="listViewSelectableAssets"
            :is-stack-expanded="isListViewStackExpanded"
            :toggle-stack="toggleListViewStack"
            @select-asset="handleAssetSelect"
            @preview-asset="handleZoomClick"
            @context-menu="handleAssetContextMenu"
          />
          <div v-else class="size-full">
            <AssetsSidebarGridView
              :assets="shownGridAssets"
              :is-selected
              :show-output-count
              :get-output-count
              :grid-mode
              @select-asset="handleAssetSelect"
              @toggle-asset-selection="handleAssetSelectionToggle"
              @context-menu="handleAssetContextMenu"
              @zoom="handleZoomClick"
              @output-count-click="enterFolderView"
            />
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <MediaAssetSelectionBar
        v-if="hasSelection"
        :count="totalOutputCount"
        :show-delete="shouldShowDeleteButton"
        :show-export-history="flags.lineagePanelEnabled"
        @deselect="handleDeselectAll"
        @download="handleBulkDownload(selectedAssets)"
        @export-history="assetsToExport = selectedAssets"
        @delete="handleBulkDelete(selectedAssets)"
      />
    </template>
  </SidebarTabTemplate>
  <Teleport to="body">
    <div
      v-if="marqueeStyle"
      class="pointer-events-none fixed z-overlay border border-primary bg-primary/20"
      :style="marqueeStyle"
    />
  </Teleport>
  <ExportSelectedHistoryDialog
    v-if="assetsToExport"
    :assets="assetsToExport"
    @close="assetsToExport = undefined"
  />
  <MediaLightbox
    v-model:active-index="galleryActiveIndex"
    :all-gallery-items="galleryItems"
  >
    <template #model="{ item }">
      <div class="h-[calc(100dvh-8rem)] w-[calc(100vw-8rem)]">
        <AssetDetails3dPreview
          :key="resultItemUrl(item)"
          :src="resultItemUrl(item)"
          :save-thumbnail="false"
        />
        <Button
          variant="secondary"
          class="absolute top-4 left-4"
          @click="openGalleryControls"
        >
          <i class="icon-[lucide--sliders-horizontal]" />
          {{ $t('assetDetails.controls') }}
        </Button>
      </div>
    </template>
  </MediaLightbox>
  <AssetDetailsModal
    :asset="assetDetails.asset.value"
    :assets="detailsAssets"
    :index="assetDetails.index.value"
    :more-status="assetDetails.moreStatus.value"
    :can-delete="canDeleteOpenAsset"
    @close="assetDetails.close"
    @step="assetDetails.step"
    @select="assetDetails.open"
    @load-more="assetDetails.loadMore"
    @open-controls="openDedicatedViewer"
    @delete="deleteFromDetails"
  />
  <Menu
    :id="contextMenuId"
    v-bind="contextMenuProps"
    :items="contextMenuItems"
  />
</template>

<script setup lang="ts">
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import NoResultsPlaceholder from '@comfyorg/design-system/common/NoResultsPlaceholder'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import Menu from '@comfyorg/design-system/menu/Menu'
import Message from '@comfyorg/design-system/message/Message'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import Tab from '@comfyorg/design-system/tab/Tab'
import TabList from '@comfyorg/design-system/tab/TabList'
import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  unrefElement,
  useAsyncState,
  useDebounceFn,
  useElementVisibility,
} from '@vueuse/core'
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  toValue,
  useId,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import MediaLightbox from '@/components/sidebar/tabs/queue/MediaLightbox.vue'
import SidebarTabTemplate from '@/components/sidebar/tabs/SidebarTabTemplate.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { useDismissableOverlay } from '@/composables/useDismissableOverlay'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  getAssetType,
  isGeneratedTempOutput,
} from '@/platform/assets/adapters/outputAssetMappers'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import AssetDetailsModal from '@/platform/assets/components/details/AssetDetailsModal.vue'
import MediaAssetFilterBar from '@/platform/assets/components/MediaAssetFilterBar.vue'
import MediaAssetSelectionBar from '@/platform/assets/components/MediaAssetSelectionBar.vue'
import {
  getMediaAssetGridColumns,
  MEDIA_ASSET_VIEW_MODE,
} from '@/platform/assets/components/mediaAssetViewOptions'
import type {
  MediaAssetGridMode,
  MediaAssetViewMode,
} from '@/platform/assets/components/mediaAssetViewOptions'
import AssetsSidebarFolderHeader from '@/platform/assets/components/sidebar/AssetsSidebarFolderHeader.vue'
import AssetsSidebarGridView from '@/platform/assets/components/sidebar/AssetsSidebarGridView.vue'
import AssetsSidebarListView from '@/platform/assets/components/sidebar/AssetsSidebarListView.vue'
import { useAssetDetails } from '@/platform/assets/composables/useAssetDetails'
import { useAssetGridSelection } from '@/platform/assets/composables/useAssetGridSelection'
import { useAssetSelection } from '@/platform/assets/composables/useAssetSelection'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import { useMediaAssetFiltering } from '@/platform/assets/composables/useMediaAssetFiltering'
import { useOutputStacks } from '@/platform/assets/composables/useOutputStacks'
import { useProjectOutputsRefresh } from '@/platform/assets/composables/useProjectOutputsRefresh'
import { useServerSortedAssets } from '@/platform/assets/composables/useServerSortedAssets'
import { detectNodeTypeFromFilename } from '@/platform/assets/integration/loaderNodeUtil'
import { openDedicatedViewer } from '@/platform/assets/integration/openDedicatedViewer'
import ExportSelectedHistoryDialog from '@/platform/assets/lineage/ExportSelectedHistoryDialog.vue'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import {
  getAssetContentId,
  getAssetViewUrl,
} from '@/platform/assets/utils/assetUrlUtil'
import {
  assetToResultItem,
  isHostedInDetailsModal,
} from '@/platform/assets/utils/assetViewer'
import { loadRestOfJobs } from '@/platform/assets/utils/loadRestOfJobs'
import { supportsWorkflowMetadata } from '@/platform/assets/utils/workflowExtractionUtil'
import { isCloud } from '@/platform/distribution/types'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { api } from '@/scripts/api'
import {
  getMediaTypeFromFilename,
  isPreviewableMediaType,
} from '@/utils/formatUtil'
import { WrappedList } from '@/utils/pagedList'
import { resultItemUrl } from '@/utils/resultItemUrl'
import { isAbortError } from '@/utils/typeGuardUtil'

const { t } = useI18n()
const { flags } = useFeatureFlags()
const { canModifyAsset } = useProjectPermissions()

const { closable = true } = defineProps<{ closable?: boolean }>()

const emit = defineEmits<{ assetSelected: [asset: AssetItem] }>()

const activeTab = ref<'input' | 'output'>('output')
const folderJobId = ref<string | null>(null)
const folderParentAssetId = ref<string | null>(null)
const folderParentCanModify = ref<boolean | undefined>(undefined)
const folderParentCanDelete = ref<boolean | undefined>(undefined)
const folderExecutionTime = ref<number | undefined>(undefined)
const expectedFolderCount = ref(0)
const isInFolderView = computed(() => folderJobId.value !== null)
const tabPanelAttrs = computed(() =>
  isInFolderView.value
    ? {}
    : {
        id: `tabpanel-${activeTab.value}`,
        role: 'tabpanel',
        tabindex: 0,
        'aria-labelledby': `tab-${activeTab.value}`,
      },
)
const viewMode = useSafeLocalStorage<MediaAssetViewMode>(
  'Comfy.Assets.Sidebar.ViewMode',
  MEDIA_ASSET_VIEW_MODE.grid,
)
const isListView = computed(() => viewMode.value === MEDIA_ASSET_VIEW_MODE.list)
const gridMode = computed<MediaAssetGridMode>(() =>
  viewMode.value === MEDIA_ASSET_VIEW_MODE.gridSmall
    ? MEDIA_ASSET_VIEW_MODE.gridSmall
    : MEDIA_ASSET_VIEW_MODE.grid,
)
const skeletonGridStyle = computed(() => ({
  gridTemplateColumns: getMediaAssetGridColumns(gridMode.value),
}))

const {
  open: contextMenuOpen,
  menuProps: contextMenuProps,
  show: showContextMenu,
  hide: hideContextMenu,
} = usePointMenu()
const contextMenuId = useId()
const contextMenuItems = ref<MenuItem[]>([])

useDismissableOverlay({
  isOpen: () => contextMenuOpen.value,
  getOverlayEl: () => document.getElementById(contextMenuId),
  onDismiss: hideContextMenu,
  dismissOnScroll: true,
})

const canDeleteInCurrentTab = computed(
  () => activeTab.value !== 'input' || flags.assetDeletionEnabled,
)

const shouldShowDeleteButton = computed(
  () =>
    canDeleteInCurrentTab.value &&
    selectedAssets.value.every((asset) => canRemove(asset)),
)

const historyJobCanDelete = computed(() => {
  const byJob = new Map<string, boolean | undefined>()
  for (const item of mediaAssets.value) {
    const metadata = getOutputAssetMetadata(item.user_metadata)
    if (metadata?.jobId) byJob.set(metadata.jobId, metadata.can_delete)
  }
  return byJob
})

function canRemove(asset: AssetItem): boolean {
  if (flags.assetsEnabled) return canModifyAsset(asset)
  if (!projectsStore.available) return true
  const jobId = getOutputAssetMetadata(asset.user_metadata)?.jobId
  if (!jobId) return false
  const listed = historyJobCanDelete.value
  if (listed.has(jobId)) return listed.get(jobId) === true
  if (jobId === folderJobId.value) return folderParentCanDelete.value === true
  return false
}

const toast = useToast()

const showOutputCount = (item: AssetItem): boolean => {
  if (activeTab.value !== 'output' || isInFolderView.value) {
    return false
  }
  return getOutputCount(item) > 1
}

const assetsStore = useAssetsStore()
const projectsStore = useProjectsStore()
const { showItemNotFoundDialog } = useProjectDialogs()
const isNonDefaultProject = computed(
  () =>
    projectsStore.available &&
    projectsStore.selectedProject !== undefined &&
    !projectsStore.selectedProject.is_default,
)
let openAssetRequestId = 0

// Asset selection
const {
  isSelected,
  selectedIds,
  handleAssetClick,
  toggleAssetSelection,
  selectAll,
  setSelectedIds,
  hasSelection,
  clearSelection,
  getSelectedAssets,
  reconcileSelection,
  getOutputCount,
  getTotalOutputCount,
  activate: activateSelection,
  deactivate: deactivateSelection,
} = useAssetSelection()

const panelRef = useTemplateRef('panelRef')
const marqueePanelRef = computed(() => {
  const el = unrefElement(panelRef)
  return el instanceof HTMLElement ? el : undefined
})

const {
  downloadAssets,
  deleteAssetsWithOutcome,
  addWorkflow,
  openWorkflow,
  exportWorkflow,
  copyJobId,
  addMultipleToWorkflow,
  openMultipleWorkflows,
  exportMultipleWorkflows,
} = useMediaAssetActions()

const sortBy = ref<MediaAssetSortOption>('newest')
const isServerSorted = computed(
  () => flags.assetsEnabled && flags.assetManagementEnabled,
)
const serverSearch = ref('')
const appliedServerSearch = computed(() =>
  isServerSorted.value ? serverSearch.value : '',
)
const sortedAssets = useServerSortedAssets(
  activeTab,
  sortBy,
  serverSearch,
  isServerSorted,
)
const currentAssets = computed(
  () =>
    sortedAssets.value ??
    (activeTab.value === 'input'
      ? assetsStore.inputAssets
      : assetsStore.outputAssets),
)
const loading = computed(() => toValue(currentAssets.value.isLoading))
const mediaAssets = computed(() => toValue(currentAssets.value.items))

const galleryActiveIndex = ref(-1)
const currentGalleryAssetId = ref<string | null>(null)

const DEFAULT_SKELETON_COUNT = 6
const skeletonCount = computed(() =>
  expectedFolderCount.value > 0
    ? expectedFolderCount.value
    : DEFAULT_SKELETON_COUNT,
)

const {
  state: loadedFolderAssets,
  isLoading: folderLoading,
  error: folderError,
  execute: loadFolderAssets,
} = useAsyncState(
  (metadata: OutputAssetMetadata, options: { createdAt?: string } = {}) =>
    resolveOutputAssetItems(metadata, options),
  [] as AssetItem[],
  { immediate: false, resetOnExecute: true },
)

// A folder load can finish after deletion and still contain the old children.
const deletedFolderIds = ref(new Set<string>())
const folderAssets = computed(() => {
  if (!deletedFolderIds.value.size) return loadedFolderAssets.value
  return loadedFolderAssets.value.filter((item) => {
    const metadata = getOutputAssetMetadata(item.user_metadata)
    return !deletedFolderIds.value.has(metadata?.assetId ?? item.id)
  })
})

const currentFolderCanModify = computed(() => {
  if (!folderParentAssetId.value) return undefined
  const liveParent = mediaAssets.value.find(
    (item) => item.id === folderParentAssetId.value,
  )
  if (liveParent) return liveParent.can_modify
  return folderParentCanModify.value
})

watch(
  () => {
    if (!folderParentAssetId.value) return undefined
    return mediaAssets.value.find(
      (item) => item.id === folderParentAssetId.value,
    )
  },
  (liveParent) => {
    if (liveParent) {
      folderParentCanModify.value = liveParent.can_modify
      folderParentCanDelete.value = getOutputAssetMetadata(
        liveParent.user_metadata,
      )?.can_delete
    }
  },
  { flush: 'sync' },
)

const baseAssets = computed(() => {
  if (isInFolderView.value) {
    const parentCanModify = currentFolderCanModify.value
    if (typeof parentCanModify !== 'boolean') return folderAssets.value
    return folderAssets.value.map((child) => {
      if (typeof child.can_modify === 'boolean') return child
      return { ...child, can_modify: parentCanModify }
    })
  }
  return mediaAssets.value
})

// Use media asset filtering composable
const { searchQuery, dateFilter, mediaTypeFilters, filteredAssets } =
  useMediaAssetFiltering(baseAssets, {
    sortBy,
    isServerQueried: () => isServerSorted.value && !isInFolderView.value,
  })

const SERVER_SEARCH_DEBOUNCE_MS = 300
const setServerSearch = useDebounceFn(
  (search: string) => {
    if (!isInFolderView.value) serverSearch.value = search
  },
  () => (searchQuery.value.trim() ? SERVER_SEARCH_DEBOUNCE_MS : 0),
)

watch(
  activeTab,
  () => {
    searchQuery.value = ''
  },
  { flush: 'sync' },
)
watch(
  () => (isInFolderView.value ? undefined : searchQuery.value.trim()),
  (search) => {
    if (search !== undefined) void setServerSearch(search)
  },
  { flush: 'sync' },
)

const {
  assetItems: listViewAssetItems,
  selectableAssets: listViewSelectableAssets,
  isStackExpanded: isListViewStackExpanded,
  toggleStack: toggleListViewStack,
} = useOutputStacks({
  assets: filteredAssets,
  search: appliedServerSearch,
})
const shownListViewAssets = computed(() =>
  isInFolderView.value
    ? listViewAssetItems.value
    : new WrappedList(currentAssets.value, () => listViewAssetItems.value),
)
const shownGridAssets = computed(() =>
  isInFolderView.value
    ? filteredAssets.value
    : new WrappedList(currentAssets.value, () => filteredAssets.value),
)

const visibleAssets = computed(() => {
  if (!isListView.value) return filteredAssets.value
  return listViewSelectableAssets.value
})

const { marqueeStyle } = useAssetGridSelection({
  marqueeContainerRef: marqueePanelRef,
  hoverTargetRef: marqueePanelRef,
  getAssets: () => visibleAssets.value,
  getSelectedIds: () => [...selectedIds.value],
  setSelectedIds,
  selectAll,
  isEnabled: () => !isListView.value,
})

const previewableVisibleAssets = computed(() =>
  visibleAssets.value.filter((asset) =>
    isPreviewableMediaType(getMediaTypeFromFilename(asset.name)),
  ),
)

const selectedAssets = computed(() => getSelectedAssets(visibleAssets.value))
const assetsToExport = shallowRef<AssetItem[]>()

const totalOutputCount = computed(() =>
  getTotalOutputCount(selectedAssets.value),
)

const canLoadMoreAssets = computed(
  () => !isInFolderView.value && toValue(currentAssets.value.hasMore),
)

const isFolderLoading = computed(
  () => isInFolderView.value && folderLoading.value,
)

const showLoadingState = computed(
  () =>
    (loading.value || isFolderLoading.value) &&
    filteredAssets.value.length === 0,
)

const showEmptyState = computed(
  () =>
    !loading.value &&
    !isFolderLoading.value &&
    !canLoadMoreAssets.value &&
    filteredAssets.value.length === 0,
)

watch(visibleAssets, (newAssets) => {
  // Alternative: keep hidden selections and surface them in UI; for now prune
  // so selection stays consistent with what this view can act on.
  reconcileSelection(newAssets)
  if (currentGalleryAssetId.value && galleryActiveIndex.value !== -1) {
    const newIndex = previewableVisibleAssets.value.findIndex(
      (asset) => asset.id === currentGalleryAssetId.value,
    )
    galleryActiveIndex.value = newIndex
  }
})

watch(galleryActiveIndex, (index) => {
  if (index === -1) {
    currentGalleryAssetId.value = null
  }
})

const AssetDetails3dPreview = defineAsyncComponent(
  () =>
    import('@/platform/assets/components/details/AssetDetails3dPreview.vue'),
)

const galleryItems = computed<AugmentedResultItem[]>(() =>
  previewableVisibleAssets.value.map((asset) => {
    const item = assetToResultItem(asset)
    return item.mediaType === '3D'
      ? { ...item, url: getAssetViewUrl(asset) }
      : item
  }),
)

function openGalleryControls() {
  const asset = previewableVisibleAssets.value[galleryActiveIndex.value]
  if (asset) openDedicatedViewer(asset, { skipThumbnail: true })
}

function opensInDetailsModal(asset: AssetItem): boolean {
  return (
    (flags.assetManagementEnabled || flags.lineagePanelEnabled) &&
    isHostedInDetailsModal(asset)
  )
}

const detailsAssets = computed(() =>
  visibleAssets.value.filter(opensInDetailsModal),
)
const assetDetails = useAssetDetails(
  detailsAssets,
  () => loading.value || isFolderLoading.value,
  {
    hasMore: () =>
      canLoadMoreAssets.value &&
      (isServerSorted.value || sortBy.value === 'newest'),
    loadMore: () => currentAssets.value.loadMore(),
  },
)

const refreshAssets = async () => {
  await currentAssets.value.invalidate()
}

const panelVisible = useElementVisibility(panelRef)
useProjectOutputsRefresh(
  () =>
    isNonDefaultProject.value &&
    flags.assetsEnabled &&
    activeTab.value === 'output' &&
    panelVisible.value,
  () => assetsStore.flatOutputAssets,
)

watch(
  activeTab,
  () => {
    clearSelection()
    // Reset pagination state when tab changes
    if (!sortedAssets.value) void refreshAssets()
  },
  { immediate: true },
)

watch(appliedServerSearch, () => {
  clearSelection()
  hideContextMenu()
})

function handleAssetSelect(asset: AssetItem, assets?: AssetItem[]) {
  const assetList = assets ?? visibleAssets.value
  const index = assetList.findIndex((a) => a.id === asset.id)
  emit('assetSelected', asset)
  handleAssetClick(asset, index, assetList)
}

function handleAssetSelectionToggle(asset: AssetItem) {
  const index = visibleAssets.value.findIndex((item) => item.id === asset.id)
  emit('assetSelected', asset)
  toggleAssetSelection(asset, index, visibleAssets.value)
}

function isJobOutput(asset: AssetItem) {
  return (
    getAssetType(asset.tags) === 'output' ||
    (isServerSorted.value && isGeneratedTempOutput(asset))
  )
}

function canDeleteAsset(asset: AssetItem) {
  return (
    canDeleteInCurrentTab.value &&
    canRemove(asset) &&
    (isJobOutput(asset) || isCloud)
  )
}

const canDeleteOpenAsset = computed(() => {
  const open = assetDetails.asset.value
  return open !== undefined && canDeleteAsset(open)
})

let wholeJobsRequestId = 0

async function loadWholeJobs(assets: AssetItem[]) {
  if (!flags.assetsEnabled) return assets
  const requestId = ++wholeJobsRequestId
  const loaded = await loadRestOfJobs(currentAssets.value, assets)
  if (requestId !== wholeJobsRequestId) return undefined
  if (!loaded) toast.error(t('mediaAsset.assetDelete.error'))
  return loaded
}

function recordFolderDeletions(deletedIds: ReadonlySet<string>) {
  if (!isInFolderView.value) return
  if (!flags.assetsEnabled) {
    if (folderJobId.value && deletedIds.has(folderJobId.value)) exitFolderView()
    return
  }
  for (const id of deletedIds) deletedFolderIds.value.add(id)
}

async function deleteShownAssets(assets: AssetItem[]) {
  const outcome = await deleteAssetsWithOutcome(assets, recordFolderDeletions)
  return outcome !== 'cancelled'
}

async function deleteCard(asset: AssetItem) {
  const [whole] = (await loadWholeJobs([asset])) ?? []
  if (whole && (await deleteShownAssets([whole]))) await refreshAssets()
}

const deletingFromDetails = new Set<string>()

async function deleteFromDetails(asset: AssetItem) {
  if (deletingFromDetails.has(asset.id)) return
  deletingFromDetails.add(asset.id)
  try {
    const [whole] = (await loadWholeJobs([asset])) ?? []
    if (!whole) return
    const outcome = await deleteAssetsWithOutcome(whole, recordFolderDeletions)
    if (outcome === 'warning') await refreshAssets()
    if (outcome !== 'success') return
    assetDetails.leave(asset)
    await currentAssets.value.invalidate([])
    if (isInFolderView.value) return
    const stillListed = detailsAssets.value.some((item) => item.id === asset.id)
    if (stillListed) await refreshAssets()
  } finally {
    deletingFromDetails.delete(asset.id)
  }
}

function handleAssetContextMenu(event: MouseEvent, asset: AssetItem) {
  const assetType = getAssetType(asset.tags)
  const assetId = asset.id
  const resolveCurrentAsset = (id: string) =>
    visibleAssets.value.find((item) => item.id === id)
  const canDelete = () => {
    const current = resolveCurrentAsset(assetId)
    return current !== undefined && canDeleteAsset(current)
  }
  const selection = selectedAssets.value
  const selectionIds = selection.map((item) => item.id)
  const isBulk = selectionIds.length > 1 && isSelected(assetId)
  const resolveCurrentSelection = () =>
    selectionIds
      .map((id) => resolveCurrentAsset(id))
      .filter((item): item is AssetItem => item !== undefined)
  const canDeleteBulk = () => {
    const current = resolveCurrentSelection()
    return (
      current.length === selectionIds.length &&
      current.every((item) => canDeleteAsset(item))
    )
  }

  if (isBulk) {
    contextMenuItems.value = [
      {
        label: t('mediaAsset.selection.multipleSelectedAssets'),
        disabled: true,
      },
      {
        label: t('mediaAsset.selection.insertAllAssetsAsNodes'),
        icon: 'icon-[comfy--node]',
        command: () => handleBulkAddToWorkflow(selection),
      },
      {
        label: t('mediaAsset.selection.openWorkflowAll'),
        icon: 'icon-[comfy--workflow]',
        command: () => handleBulkOpenWorkflow(selection),
      },
      {
        label: t('mediaAsset.selection.exportWorkflowAll'),
        icon: 'icon-[lucide--file-output]',
        command: () => handleBulkExportWorkflow(selection),
      },
      {
        label: t('mediaAsset.selection.downloadSelectedAll'),
        icon: 'icon-[lucide--download]',
        command: () => handleBulkDownload(selection),
      },
      {
        separator: true,
        visible: canDeleteBulk,
      },
      {
        label: t('mediaAsset.selection.deleteSelectedAll'),
        icon: 'icon-[lucide--trash-2]',
        visible: canDeleteBulk,
        command: () => {
          const current = resolveCurrentSelection()
          if (
            current.length !== selectionIds.length ||
            !current.every((item) => canDeleteAsset(item))
          ) {
            return
          }
          void handleBulkDelete(current)
        },
      },
    ]
  } else {
    const hasWorkflow =
      assetType === 'output' ||
      (assetType === 'input' && supportsWorkflowMetadata(asset.name))
    const hasJobId =
      assetType === 'output' ||
      (isJobOutput(asset) &&
        !!getOutputAssetMetadata(asset.user_metadata)?.jobId)
    contextMenuItems.value = [
      {
        label: t('mediaAsset.actions.inspect'),
        icon: 'icon-[lucide--zoom-in]',
        visible:
          isPreviewableMediaType(getMediaTypeFromFilename(asset.name)) ||
          isHdrImageFilename(asset.name),
        command: () => handleInspectAsset(asset),
      },
      {
        label: t('mediaAsset.actions.insertAsNodeInWorkflow'),
        icon: 'icon-[comfy--node]',
        visible: detectNodeTypeFromFilename(asset.name).nodeType !== null,
        command: () => addWorkflow(asset),
      },
      {
        label: t('mediaAsset.actions.download'),
        icon: 'icon-[lucide--download]',
        command: () => downloadAssets([asset]),
      },
      { separator: true, visible: hasWorkflow },
      {
        label: t('mediaAsset.actions.openWorkflow'),
        icon: 'icon-[comfy--workflow]',
        visible: hasWorkflow,
        command: () => openWorkflow(asset),
      },
      {
        label: t('mediaAsset.actions.exportWorkflow'),
        icon: 'icon-[lucide--file-output]',
        visible: hasWorkflow,
        command: () => exportWorkflow(asset),
      },
      { separator: true, visible: hasJobId },
      {
        label: t('mediaAsset.actions.copyJobId'),
        icon: 'icon-[lucide--copy]',
        visible: hasJobId,
        command: () => copyJobId(asset),
      },
      { separator: true, visible: canDelete },
      {
        label: t('mediaAsset.actions.delete'),
        icon: 'icon-[lucide--trash-2]',
        visible: canDelete,
        command: async () => {
          const current = resolveCurrentAsset(assetId)
          if (!current || !canDeleteAsset(current)) return
          await deleteCard(current)
        },
      },
    ]
  }
  showContextMenu(event)
}

const handleBulkDownload = (assets: AssetItem[]) => {
  downloadAssets(assets)
  clearSelection()
}

const handleBulkDelete = async (assets: AssetItem[]) => {
  const whole = await loadWholeJobs(assets)
  if (whole && (await deleteShownAssets(whole))) {
    clearSelection()
  }
}

const handleBulkAddToWorkflow = async (assets: AssetItem[]) => {
  await addMultipleToWorkflow(assets)
  clearSelection()
}

const handleBulkOpenWorkflow = async (assets: AssetItem[]) => {
  await openMultipleWorkflows(assets)
  clearSelection()
}

const handleBulkExportWorkflow = async (assets: AssetItem[]) => {
  await exportMultipleWorkflows(assets)
  clearSelection()
}

async function ensureProjectAssetAvailable(asset: AssetItem): Promise<boolean> {
  if (!isNonDefaultProject.value) return true
  const requestId = ++openAssetRequestId
  try {
    const response = await api.fetchApi(`/assets/${getAssetContentId(asset)}`)
    if (requestId !== openAssetRequestId) return false
    if (response.status === 404) {
      showItemNotFoundDialog()
      return false
    }
    if (!response.ok) {
      reportError(
        new Error(
          `Failed to load project asset: server returned ${response.status}`,
        ),
        {
          surface: 'assets',
          errorType: 'error_loading_project_asset',
          context: { status: response.status },
        },
      )
      toast.error(t('projects.assetOpenError'), {
        description: t('projects.errors.unknown'),
      })
      return false
    }
    return true
  } catch (error) {
    if (isAbortError(error) || requestId !== openAssetRequestId) return false
    reportError(error, {
      surface: 'assets',
      errorType: 'error_loading_project_asset',
    })
    toast.error(t('projects.assetOpenError'), {
      description: t('projects.errors.unknown'),
    })
    return false
  }
}

const handleZoomClick = async (asset: AssetItem) => {
  if (!(await ensureProjectAssetAvailable(asset))) return

  if (opensInDetailsModal(asset)) {
    assetDetails.open(asset)
    return
  }

  if (
    getMediaTypeFromFilename(asset.name) !== '3D' &&
    openDedicatedViewer(asset)
  )
    return

  const mediaType = getMediaTypeFromFilename(asset.name)
  if (!isPreviewableMediaType(mediaType)) {
    return
  }

  currentGalleryAssetId.value = asset.id
  const index = previewableVisibleAssets.value.findIndex(
    (a) => a.id === asset.id,
  )
  if (index !== -1) {
    galleryActiveIndex.value = index
  }
}

const handleInspectAsset = async (asset: AssetItem) => {
  if (
    getMediaTypeFromFilename(asset.name) === '3D' &&
    !opensInDetailsModal(asset)
  ) {
    if (await ensureProjectAssetAvailable(asset)) openDedicatedViewer(asset)
    return
  }
  await handleZoomClick(asset)
}

const enterFolderView = async (asset: AssetItem) => {
  const metadata = getOutputAssetMetadata(asset.user_metadata)
  if (!metadata) {
    console.warn('Invalid output asset metadata')
    return
  }

  const { jobId, executionTimeInSeconds } = metadata

  if (!jobId) {
    console.warn('Missing required folder view data')
    return
  }

  deletedFolderIds.value.clear()
  folderJobId.value = jobId
  folderParentAssetId.value = asset.id
  folderParentCanModify.value = asset.can_modify
  folderParentCanDelete.value = metadata.can_delete
  folderExecutionTime.value = executionTimeInSeconds
  expectedFolderCount.value = metadata.outputCount ?? 0

  await loadFolderAssets(0, metadata, { createdAt: asset.created_at })

  if (folderError.value) {
    toast.error(t('sideToolbar.folderView.errorSummary'), {
      description: t('sideToolbar.folderView.errorDetail'),
    })
    exitFolderView()
  }
}

const exitFolderView = () => {
  folderJobId.value = null
  folderParentAssetId.value = null
  folderParentCanModify.value = undefined
  folderParentCanDelete.value = undefined
  folderExecutionTime.value = undefined
  expectedFolderCount.value = 0
  loadedFolderAssets.value = []
  searchQuery.value = ''
}

onMounted(() => {
  activateSelection()
})

onUnmounted(() => {
  wholeJobsRequestId++
  openAssetRequestId++
  deactivateSelection()
})

const handleDeselectAll = () => {
  clearSelection()
}

const handleEmptySpaceClick = () => {
  if (hasSelection.value) {
    clearSelection()
  }
}
</script>
