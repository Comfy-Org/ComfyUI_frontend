<template>
  <BaseModalLayout
    ref="modalLayout"
    :labels="modalLayoutLabels"
    :content-title="$t('templateWorkflows.title', 'Workflow Templates')"
    content-padding="none"
    size="md"
    close-button-variant="textonly"
    @close="handleClose"
  >
    <template #leftPanelHeaderTitle>
      <i class="icon-[comfy--template]" />
      <h2 class="text-base font-semibold text-foreground">
        {{ $t('sideToolbar.templates', 'Templates') }}
      </h2>
    </template>
    <template #leftPanel>
      <LeftSidePanel
        :model-value="selectedNavItem"
        :nav-items="navItems"
        @update:model-value="onSelectNavItem"
      />
    </template>

    <template #header>
      <nav
        v-show="activeDetail"
        :aria-label="$t('templateWorkflows.detail.breadcrumbLabel')"
        class="flex min-w-0 flex-1 items-center gap-2"
      >
        <Button
          :aria-label="backToTemplatesLabel"
          :disabled="openPending"
          size="unset"
          variant="muted-textonly"
          class="shrink-0 hover:bg-transparent"
          @click="onBackToTemplates"
        >
          <i aria-hidden="true" class="icon-[lucide--arrow-left]" />
          {{ pageTitle }}
        </Button>
      </nav>
      <div
        v-show="!activeDetail"
        class="flex min-w-0 flex-1 items-center gap-2"
      >
        <h2
          class="m-0 hidden shrink-0 truncate text-base font-medium text-foreground min-[880px]:block"
        >
          {{ pageTitle }}
        </h2>
        <AsyncSearchInput
          v-model="searchInput"
          :clear-label="$t('g.clear')"
          :placeholder="$t('g.searchPlaceholder', { subject: '' })"
          :accessible-label="$t('g.search')"
          :searcher="applySearchQuery"
          :debounce-ms="400"
          :debounce-max-wait-ms="4000"
          class="h-9 w-full min-w-0 border border-border/50 bg-transparent min-[880px]:ml-auto min-[880px]:max-w-96"
          autofocus
        />
      </div>
    </template>

    <template #contentFilter>
      <div
        v-show="!activeDetail"
        :class="
          cn(
            '@container/filters relative px-6',
            hasActiveFilters ? 'pb-2' : 'pb-4'
          )
        "
        data-testid="template-filter-bar"
      >
        <div class="flex items-center gap-3">
          <div class="flex min-w-0 items-center gap-2">
            <Button
              v-for="tab in typeTabs"
              :key="tab.value"
              size="md"
              :variant="selectedType === tab.value ? 'inverted' : 'secondary'"
              :aria-pressed="selectedType === tab.value"
              :aria-label="tab.icon ? tab.label : undefined"
              class="shrink-0 px-3 @max-[30rem]/filters:px-2.5"
              @click="selectedType = tab.value"
            >
              <i v-if="tab.icon" :class="cn(tab.icon, 'size-3.5')" />
              <span :class="cn(tab.icon && '@max-[30rem]/filters:sr-only')">{{
                tab.label
              }}</span>
            </Button>
          </div>

          <div
            class="ml-auto hidden min-w-0 items-center justify-end gap-2 @[58rem]/filters:flex"
          >
            <TemplateFilterControls
              v-bind="filterControlBindings"
              trigger-class="min-w-0 shrink basis-40 border border-border/50 bg-transparent"
            />
          </div>

          <Button
            size="md"
            :variant="mobileFiltersOpen ? 'inverted' : 'secondary'"
            :aria-expanded="mobileFiltersOpen"
            aria-controls="template-mobile-filters"
            :aria-label="$t('templateWorkflows.filtersButton')"
            class="ml-auto shrink-0 px-3 @[58rem]/filters:hidden"
            @click="mobileFiltersOpen = !mobileFiltersOpen"
          >
            <i class="icon-[lucide--sliders-horizontal] size-3.5" />
            <span>{{ $t('templateWorkflows.filtersButton') }}</span>
            <span v-if="activeFilterCount > 0" :class="selectCountBadgeClass">
              {{ activeFilterCount }}
            </span>
          </Button>
        </div>

        <div
          v-show="mobileFiltersOpen"
          id="template-mobile-filters"
          class="mt-3 flex flex-col gap-2 @[58rem]/filters:hidden"
        >
          <div class="grid grid-cols-2 gap-2 @max-[26rem]/filters:grid-cols-1">
            <TemplateFilterControls
              v-bind="filterControlBindings"
              trigger-class="w-full border border-border/50 bg-transparent"
            />
          </div>
        </div>

        <div v-if="hasActiveFilters" class="flex items-center pt-5">
          <span
            v-if="activeFilterCount > 0"
            class="text-xs font-medium text-muted-foreground"
          >
            {{
              $t('templateWorkflows.filtersApplied', {
                count: activeFilterCount
              })
            }}
          </span>
          <Button
            variant="link"
            size="unset"
            class="ml-auto text-xs font-normal text-foreground underline opacity-70 hover:opacity-100"
            @click="resetFilters"
          >
            {{ $t('templateWorkflows.clearAllFilters') }}
          </Button>
        </div>
      </div>
    </template>

    <template #content>
      <div v-if="!isLoading && !activeDetail" class="px-6 pb-4 empty:hidden">
        <TemplateCatalogNotice />
      </div>
      <!-- No Results State (only show when loaded and no results) -->
      <div
        v-if="
          !activeDetail &&
          !isLoading &&
          !serverView?.refreshing &&
          shownTemplates.length === 0
        "
        class="flex h-64 flex-col items-center justify-center px-6 text-muted-foreground"
      >
        <i class="mb-4 icon-[lucide--search] size-12 opacity-50" />
        <p class="mb-2 text-lg">
          {{ $t('templateWorkflows.noResults', 'No templates found') }}
        </p>
        <i18n-t
          v-if="canAskAgentAboutSearch"
          keypath="templateWorkflows.noResultsAskAgent"
          tag="p"
          class="text-sm"
        >
          <template #askAgent>
            <Button
              variant="link"
              size="unset"
              class="font-normal text-foreground underline opacity-70 hover:opacity-100"
              @click="askAgentAboutSearch"
            >
              {{ $t('templateWorkflows.askAgentForHelp') }}
            </Button>
          </template>
        </i18n-t>
        <p v-else class="text-sm">
          {{
            $t(
              'templateWorkflows.noResultsHint',
              'Try adjusting your search or filters'
            )
          }}
        </p>
      </div>
      <div v-else v-show="!activeDetail" class="px-6">
        <!-- Title -->
        <span
          v-if="isLoading"
          class="inline-block h-8 w-48 animate-pulse rounded-sm bg-muted"
        ></span>
        <i
          v-else-if="serverView?.refreshing"
          class="icon-[lucide--loader-2] size-5 animate-spin text-muted-foreground"
          role="status"
          :aria-label="$t('templateWorkflows.loading')"
        />

        <!-- Template Cards Grid -->
        <div
          :key="templateListKey"
          :class="
            cn(
              '-mx-2 grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2',
              serverView?.refreshing && 'opacity-50'
            )
          "
          :aria-busy="serverView?.refreshing"
          data-testid="template-workflows-content"
        >
          <!-- Loading Skeletons (show while loading initial data) -->
          <CardContainer
            v-for="n in isLoading ? 12 : 0"
            :key="`initial-skeleton-${n}`"
            size="compact"
            variant="ghost"
            rounded="lg"
            class="hover:bg-background"
          >
            <template #top>
              <CardTop ratio="landscape">
                <template #default>
                  <div class="size-full animate-pulse bg-muted"></div>
                </template>
              </CardTop>
            </template>
            <template #bottom>
              <CardBottom>
                <div class="px-4 py-3">
                  <div class="mb-2 h-6 animate-pulse rounded-sm bg-muted"></div>
                  <div class="h-4 animate-pulse rounded-sm bg-muted"></div>
                </div>
              </CardBottom>
            </template>
          </CardContainer>

          <!-- Actual Template Cards -->
          <CardContainer
            v-for="{ template, tags } in isLoading ? [] : displayTemplates"
            :key="template.name"
            ref="cardRefs"
            size="auto"
            variant="ghost"
            rounded="lg"
            :data-testid="`template-workflow-${template.name}`"
            class="group/card h-full hover:bg-secondary/50"
            @mouseenter="hoveredTemplate = template.name"
            @mouseleave="hoveredTemplate = null"
            @click="onLoadWorkflow(template, $event)"
          >
            <template #top>
              <CardTop ratio="square">
                <template #default>
                  <!-- Template Thumbnail -->
                  <TemplatePreview
                    :template="template"
                    :base-image-src="getBaseThumbnailSrc(template)"
                    :overlay-image-src="getOverlayThumbnailSrc(template)"
                    :alt="
                      getTemplateTitle(
                        template,
                        getEffectiveSourceModule(template)
                      )
                    "
                    :get-logo-url="workflowTemplatesStore.getLogoUrl"
                    :is-hovered="hoveredTemplate === template.name"
                    :hover-zoom="0"
                  >
                    <template #overlay>
                      <AppSpinner
                        v-if="loadingTemplateId === template.name"
                        class="absolute inset-0 z-10 m-auto size-12"
                      />
                    </template>
                  </TemplatePreview>
                </template>
                <template #top-left>
                  <div
                    class="flex h-6 items-center gap-1 rounded-md bg-zinc-700/50 px-2 text-white backdrop-blur-[20px]"
                  >
                    <i
                      :class="
                        isAppTemplate(template)
                          ? 'icon-[lucide--app-window]'
                          : 'icon-[comfy--workflow]'
                      "
                      class="size-3"
                    />
                    <span class="text-xs font-medium whitespace-nowrap">
                      {{
                        isAppTemplate(template)
                          ? $t('builderToolbar.app')
                          : $t('builderToolbar.nodeGraph')
                      }}
                    </span>
                  </div>
                </template>
                <template
                  v-if="template.isPartnerNode || template.tutorialUrl"
                  #top-right
                >
                  <Button
                    v-if="template.tutorialUrl"
                    :tooltip="$t('g.seeTutorial')"
                    tooltip-side="bottom"
                    :aria-label="$t('g.seeTutorial')"
                    variant="inverted"
                    size="icon"
                    class="not-group-hover/card:opacity-0"
                    @click.stop="openTutorial(template)"
                  >
                    <i class="icon-[lucide--info]" />
                  </Button>
                  <PaidTemplateBadge v-if="template.isPartnerNode" />
                </template>
              </CardTop>
            </template>
            <template #bottom>
              <CardBottom :full-height="false">
                <div class="flex flex-col gap-2 pt-2">
                  <h3
                    class="m-0 line-clamp-1 text-sm font-semibold"
                    :title="
                      getTemplateTitle(
                        template,
                        getEffectiveSourceModule(template)
                      )
                    "
                  >
                    {{
                      getTemplateTitle(
                        template,
                        getEffectiveSourceModule(template)
                      )
                    }}
                  </h3>
                  <div
                    v-if="tags.visible.length"
                    class="flex items-center gap-2 py-1"
                  >
                    <Tag
                      v-for="tag in tags.visible"
                      :key="tag"
                      :label="tag"
                      shape="square"
                      class="bg-charcoal-500/50 opacity-80"
                    />
                    <Tooltip v-if="tags.hidden.length" open-on-click>
                      <TooltipTrigger as-child>
                        <button
                          type="button"
                          :aria-label="
                            $t(
                              'templateWorkflows.moreTags',
                              {
                                count: tags.hidden.length,
                                tags: tags.hidden.join(', ')
                              },
                              { escapeParameter: false }
                            )
                          "
                          class="cursor-pointer rounded-sm border-none bg-transparent p-0 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                          @click.stop
                        >
                          <Tag
                            :label="`+${tags.hidden.length}`"
                            shape="square"
                            class="bg-charcoal-500/50 opacity-80"
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{{
                        tags.hidden.join(', ')
                      }}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </CardBottom>
            </template>
          </CardContainer>

          <!-- Loading More Skeletons -->
          <CardContainer
            v-for="n in loadingMoreTemplates ? 6 : 0"
            :key="`skeleton-${n}`"
            size="compact"
            variant="ghost"
            rounded="lg"
            class="hover:bg-background"
          >
            <template #top>
              <CardTop ratio="square">
                <template #default>
                  <div class="size-full animate-pulse bg-muted"></div>
                </template>
              </CardTop>
            </template>
            <template #bottom>
              <CardBottom>
                <div class="px-4 py-3">
                  <div class="mb-2 h-6 animate-pulse rounded-sm bg-muted"></div>
                  <div class="h-4 animate-pulse rounded-sm bg-muted"></div>
                </div>
              </CardBottom>
            </template>
          </CardContainer>
        </div>
      </div>

      <!-- Load More Trigger -->
      <div
        v-if="!isLoading && canLoadMoreTemplates"
        v-show="!activeDetail"
        ref="loadTrigger"
        class="mt-4 flex h-4 w-full items-center justify-center px-6"
      >
        <div v-if="loadingMoreTemplates" class="text-sm text-muted-foreground">
          {{ $t('templateWorkflows.loadingMore', 'Loading more...') }}
        </div>
      </div>

      <!-- Results Summary -->
      <div
        v-if="!isLoading"
        v-show="!activeDetail"
        class="mt-6 px-6 pb-10 text-sm text-muted-foreground"
      >
        {{
          $t('templateWorkflows.resultsCount', {
            count: serverView?.total ?? filteredCount,
            total: serverView?.scopeTotal ?? totalCount
          })
        }}
      </div>

      <WorkflowTemplateDetail
        v-if="activeDetail"
        ref="detailView"
        :title="activeDetailTitle"
        :description="getTemplateDescription(activeDetail.template)"
        :groups="activeDetailGroups"
        :cloud-url="activeDetailCloudUrl"
        :is-partner-node="activeDetail.template.openSource === false"
        :open-pending="openPending"
        :asset-setup="activeDetailAssetSetup"
        @open-template="onOpenTemplate"
        @download-assets-and-open="onDownloadAssetsAndOpen"
        @download-model="onDownloadModel"
      >
        <template #preview>
          <TemplatePreview
            :template="activeDetail.template"
            :base-image-src="getBaseThumbnailSrc(activeDetail.template)"
            :overlay-image-src="getOverlayThumbnailSrc(activeDetail.template)"
            :alt="activeDetailTitle"
            :get-logo-url="workflowTemplatesStore.getLogoUrl"
            :hover-zoom="0"
            :is-hovered="detailPreviewHovered"
            data-testid="detail-preview"
            @mouseenter="detailPreviewHovered = true"
            @mouseleave="detailPreviewHovered = false"
          />
        </template>
      </WorkflowTemplateDetail>
    </template>
  </BaseModalLayout>
</template>

<script setup lang="ts">
import { useAsyncState, whenever } from '@vueuse/core'
import {
  computed,
  markRaw,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '@/components/ui/toast/toastStore'
import type { ComfyTemplateInputAsset } from '@comfyorg/comfyui-desktop-bridge-types'

import CardBottom from '@comfyorg/design-system/content-card/CardBottom'
import CardContainer from '@comfyorg/design-system/content-card/CardContainer'
import CardTop from '@comfyorg/design-system/content-card/CardTop'
import Tag from '@comfyorg/design-system/chip/Tag'
import PaidTemplateBadge from '@/platform/workflow/templates/components/PaidTemplateBadge.vue'
import TemplateFilterControls from '@/platform/workflow/templates/components/TemplateFilterControls.vue'
import WorkflowTemplateDetail from '@/platform/workflow/templates/components/WorkflowTemplateDetail.vue'
import AsyncSearchInput from '@comfyorg/design-system/search-input/AsyncSearchInput'
import TemplatePreview from '@/platform/workflow/templates/components/thumbnails/TemplatePreview.vue'
import Button from '@comfyorg/design-system/button/Button'
import TemplateCatalogNotice from '@/platform/workflow/templates/components/TemplateCatalogNotice.vue'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import { selectCountBadgeClass } from '@comfyorg/design-system/select.variants'
import type { SelectOption } from '@comfyorg/design-system/lib/select/types'
import AppSpinner from '@/components/common/AppSpinner.vue'
import BaseModalLayout from '@comfyorg/design-system/layout/BaseModalLayout'
import LeftSidePanel from '@comfyorg/design-system/navigation/LeftSidePanel'
import { useIntersectionObserver } from '@/composables/useIntersectionObserver'
import { useLazyPagination } from '@/platform/workflow/templates/composables/useLazyPagination'
import { useTemplateFiltering } from '@/platform/workflow/templates/composables/useTemplateFiltering'
import type { LocalTelemetryMode } from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { useServerTemplateBrowse } from '@/platform/workflow/templates/composables/useServerTemplateBrowse'
import type { TemplateSortMode } from '@comfyorg/shared-frontend-utils/templateFilters'
import { getComfyCloudBaseUrl } from '@/config/comfyApi'
import { formatCategoryLabel } from '@/platform/assets/utils/categoryLabel'
import { isCloud } from '@/platform/distribution/types'
import { isLocalDesktopHost, isSelfHostedBrowser } from '@/utils/envUtil'
import { useSettingStore } from '@/platform/settings/settingStore'
import { loadFolderPathsOnce } from '@/platform/workflowErrors/missingModel/folderPathCache'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import {
  TemplateDownloadAgentKey,
  templateDownloadAgentContext,
  withModelSources
} from '@/platform/workflow/templates/utils/templateDownloadAgent'
import type { FailedTemplateDownload } from '@/platform/workflow/templates/utils/templateDownloadAgent'
import {
  downloadModel,
  isModelDownloadable,
  modelDownloadNeedsFolderPaths
} from '@/platform/workflowErrors/missingModel/missingModelDownload'
import type { ModelWithUrl } from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { getModelFileKey } from '@/platform/workflow/core/utils/modelRequirements'
import { useTemplateModelAvailability } from '@/platform/workflow/templates/composables/useTemplateModelAvailability'
import { useTemplateModelDownloads } from '@/platform/workflow/templates/composables/useTemplateModelDownloads'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import type {
  TemplateInfo,
  TemplateTypeFilter
} from '@comfyorg/api-client/templateTypes'
import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'
import type {
  TemplateDetailGroup,
  TemplateDetailRow,
  TemplateAssetSetup
} from '@/platform/workflow/templates/types/templateDetail'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { getTemplateInputPlan } from '@/platform/workflow/templates/services/templateInputService'
import {
  filterTemplatesByType,
  getTemplateTags,
  isAppTemplate
} from '@/platform/workflow/templates/utils/templateDisplay'
import { resolveTemplateModelMetadata } from '@/platform/workflow/templates/utils/templateModelMetadata'
import { extractTemplateModelRequirementDetails } from '@/platform/workflow/templates/utils/templateModelRequirements'
import type { TemplateModelRequirementDetail } from '@/platform/workflow/templates/utils/templateModelRequirements'
import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'
import {
  deriveTemplateModelSetup,
  isModelDownloadCandidate,
  isModelRowComplete,
  remainingModelDownloadTotal
} from '@/platform/workflow/templates/utils/templateModelSetup'
import type {
  TemplateModelSetupResult,
  TemplateModelSetupRow
} from '@/platform/workflow/templates/utils/templateModelSetup'
import {
  getPendingTemplateSampleInputs,
  resolveTemplateInputAssets
} from '@/platform/workflow/templates/utils/templateInputAssets'
import type {
  NavGroupData,
  NavItemData
} from '@comfyorg/design-system/lib/navigation/types'
import { useModalLayoutLabels } from '@/components/dialog/useModalLayoutLabels'
import { formatSize } from '@/utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'

const { t } = useI18n()

const { onClose: originalOnClose, initialCategory = 'all' } = defineProps<{
  onClose: () => void
  initialCategory?: string
}>()

// Track session time for telemetry
const sessionStartTime = ref<number>(0)
const templateWasSelected = ref(false)
const detailPreviewHovered = ref(false)

onMounted(() => {
  sessionStartTime.value = Date.now()
})

const handleClose = () => {
  activeDetail.value?.modelSetup.rowDownloads.dispose()
  invalidateDetailWork()
  const timeSpentSeconds = Math.floor(
    (Date.now() - sessionStartTime.value) / 1000
  )

  useTelemetry()?.trackTemplateLibraryClosed({
    template_selected: templateWasSelected.value,
    time_spent_seconds: timeSpentSeconds
  })

  originalOnClose()
}

const modalLayoutLabels = useModalLayoutLabels()

// Workflow templates store and composable
const workflowTemplatesStore = useWorkflowTemplatesStore()
const {
  loadTemplates,
  loadingTemplateId,
  getTemplateThumbnailUrl,
  getTemplateTitle,
  getTemplateDescription,
  openPreparedWorkflowTemplate,
  prepareWorkflowTemplate,
  discardPreparedWorkflowTemplate
} = useTemplateWorkflows()

const getEffectiveSourceModule = (template: TemplateInfo) =>
  template.sourceModule || 'default'

const getBaseThumbnailSrc = (template: TemplateInfo) => {
  const sm = getEffectiveSourceModule(template)
  return getTemplateThumbnailUrl(template, sm, sm === 'default' ? '1' : '')
}

const getOverlayThumbnailSrc = (template: TemplateInfo) => {
  const sm = getEffectiveSourceModule(template)
  return getTemplateThumbnailUrl(template, sm, sm === 'default' ? '2' : '')
}

// Open tutorial in new tab
const openTutorial = (template: TemplateInfo) => {
  if (template.tutorialUrl) {
    window.open(template.tutorialUrl, '_blank')
  }
}

const PLACEHOLDER_ID = /^placeholder:(all|basics|[123])$/

const sidebarItems = computed(
  () =>
    serverBrowse.navItems.value ?? workflowTemplatesStore.navGroupedTemplates
)

// Get navigation items from the store, with skeleton items while loading
const navItems = computed<(NavItemData | NavGroupData)[]>(() => {
  // Show skeleton navigation items while loading
  if (isLoading.value) {
    return [
      {
        id: 'placeholder:all',
        label: 'All Templates',
        icon: 'icon-[lucide--layout-grid]'
      },
      {
        id: 'placeholder:basics',
        label: 'Basics',
        icon: 'icon-[lucide--graduation-cap]'
      },
      {
        title: 'Generation Type',
        items: [
          {
            id: 'placeholder:1',
            label: '...',
            icon: 'icon-[lucide--loader-2]'
          },
          {
            id: 'placeholder:2',
            label: '...',
            icon: 'icon-[lucide--loader-2]'
          }
        ]
      },
      {
        title: 'Closed Source Models',
        items: [
          {
            id: 'placeholder:3',
            label: '...',
            icon: 'icon-[lucide--loader-2]'
          }
        ]
      }
    ]
  }
  return sidebarItems.value
})

// Get enhanced templates for better filtering
const allTemplates = computed(() => {
  return workflowTemplatesStore.enhancedTemplates
})

// Navigation
const selectedNavItem = ref<string | null>(initialCategory)

// Filter templates based on selected navigation item
const navigationFilteredTemplates = computed(() => {
  if (!selectedNavItem.value) {
    return allTemplates.value
  }

  return workflowTemplatesStore.filterTemplatesByCategory(selectedNavItem.value)
})

const selectedType = ref<TemplateTypeFilter>('all')

const typeTabs = computed<
  { value: TemplateTypeFilter; label: string; icon?: string }[]
>(() => [
  { value: 'all', label: t('g.all') },
  {
    value: 'nodeGraph',
    label: t('builderToolbar.nodeGraph'),
    icon: 'icon-[comfy--workflow]'
  },
  {
    value: 'apps',
    label: t('builderToolbar.app'),
    icon: 'icon-[lucide--app-window]'
  }
])

const typeFilteredTemplates = computed(() =>
  filterTemplatesByType(navigationFilteredTemplates.value, selectedType.value)
)

const {
  searchQuery,
  selectedModels,
  selectedUseCases,
  selectedRunsOn,
  sortSelection,
  categorySort,
  hasActiveQuery,
  activeModels,
  activeUseCases,
  filteredTemplates,
  availableModels,
  availableUseCases,
  availableRunsOn,
  filteredCount,
  totalCount,
  resetFilters,
  reportCatalogAnswer,
  holdUnanswered,
  flushHeld
} = useTemplateFiltering(typeFilteredTemplates, {
  telemetryMode: () => localTelemetryMode.value
})

/**
 * Raw search input bound to the search box. The actual `searchQuery` consumed
 * by the filtering composable is only updated via `applySearchQuery` after the
 * debounce settles, keeping search/grid re-renders off the keystroke critical path.
 */
const searchInput = ref(searchQuery.value)

const serverBrowse = useServerTemplateBrowse(
  {
    navItem: selectedNavItem,
    type: selectedType,
    search: searchQuery,
    models: selectedModels,
    tags: selectedUseCases,
    runsOn: selectedRunsOn,
    sort: sortSelection
  },
  {
    onAnswer: reportCatalogAnswer,
    onUnansweredFallback: (pending) => {
      holdUnanswered(pending)
      if (localTelemetryMode.value === 'send') flushHeld()
    }
  }
)
const serverView = serverBrowse.view

const applySearchQuery = async (query: string) => {
  searchQuery.value = query
}

/**
 * Sync the visible search input when `searchQuery` is reset externally
 * (e.g. via the "Clear all filters" action).
 */
watch(searchQuery, (value) => {
  if (value !== searchInput.value) searchInput.value = value
})

const askAgentPort = useAskAgentPort()
const canAskAgentAboutSearch = computed(
  () => askAgentPort.canAskAgent.value && searchQuery.value.trim() !== ''
)

function activeFilterDetails(): string | undefined {
  const lines = [
    ['Models', selectedModelObjects.value],
    ['Tasks', selectedUseCaseObjects.value],
    ['Runs on', selectedRunsOnObjects.value]
  ] as const
  const details = lines
    .filter(([, options]) => options.length > 0)
    .map(
      ([name, options]) => `${name}: ${options.map((o) => o.name).join(', ')}`
    )
  return details.length > 0 ? details.join('\n') : undefined
}

function askAgentAboutSearch(): void {
  const query = searchQuery.value.trim()
  const details = activeFilterDetails()
  handleClose()
  void askAgentPort.askAgentAboutIssues(
    buildEntryPointContext('template_search', {
      label: query,
      problems: [
        { message: `Template search with no results: "${query}"`, details }
      ]
    })
  )
}
/**
 * Coordinates state between the selected navigation item and the sort order to
 * create deterministic, predictable behavior.
 * @param source The origin of the change ('nav' or 'sort').
 */
const coordinateNavAndSort = (source: 'nav' | 'sort') => {
  const isPopularNav = selectedNavItem.value === 'popular'

  if (source === 'nav') {
    categorySort.value = isPopularNav ? 'popular' : null
    return
  }

  if (hasActiveQuery.value) return
  if (isPopularNav && sortSelection.value !== 'popular') {
    selectedNavItem.value = 'all'
  }
}

// Watch for changes from the two sources ('nav' and 'sort') and trigger the coordinator.
watch(selectedNavItem, () => coordinateNavAndSort('nav'), {
  immediate: selectedNavItem.value === 'popular'
})
watch(sortSelection, () => coordinateNavAndSort('sort'))

// Convert between string array and object array for MultiSelect component
// Only show selected items that exist in the current scope
const toSelectOptions = (values: string[]): SelectOption[] =>
  values.map((value) => ({ name: value, value }))

// active* hides out-of-scope model/use-case selections; availableRunsOn is
// static so runs-on selections are always in scope and need no filtering.
const selectedModelObjects = computed({
  get: () =>
    toSelectOptions(
      serverView.value
        ? selectedModels.value.filter((model) =>
            serverView.value?.models.includes(model)
          )
        : activeModels.value
    ),
  set: (value: SelectOption[]) => {
    selectedModels.value = value.map((item) => item.value)
  }
})

const selectedUseCaseObjects = computed({
  get: () =>
    toSelectOptions(
      serverView.value
        ? selectedUseCases.value.filter((useCase) =>
            serverView.value?.tags.includes(useCase)
          )
        : activeUseCases.value
    ),
  set: (value: SelectOption[]) => {
    selectedUseCases.value = value.map((item) => item.value)
  }
})

const selectedRunsOnObjects = computed({
  get: () => toSelectOptions(selectedRunsOn.value),
  set: (value: SelectOption[]) => {
    selectedRunsOn.value = value.map((item) => item.value)
  }
})

const activeFilterCount = computed(
  () =>
    selectedModelObjects.value.length +
    selectedUseCaseObjects.value.length +
    selectedRunsOnObjects.value.length
)

// Any filter chip or search query is set. Keyed off intent rather than the
// result-count delta so the clear row still shows when a filter happens to
// match every template (filteredCount === totalCount).
const hasActiveFilters = computed(
  () => activeFilterCount.value > 0 || hasActiveQuery.value
)

// UI state
const mobileFiltersOpen = ref(false)
const hoveredTemplate = ref<string | null>(null)
const cardRefs = ref<HTMLElement[]>([])
type TemplateModelRowDownloads = ReturnType<typeof useTemplateModelDownloads>

type ActiveTemplateModelSetup = {
  result: TemplateModelSetupResult
  pending: boolean
  rowDownloads: TemplateModelRowDownloads
}

const modalLayout = ref<InstanceType<typeof BaseModalLayout> | null>(null)
const detailView = ref<InstanceType<typeof WorkflowTemplateDetail> | null>(null)

provide(TemplateDownloadAgentKey, {
  canAsk: askAgentPort.canAskAgent,
  ask(failures: readonly FailedTemplateDownload[]) {
    const models = activeDetail.value?.modelSetup.result.rows ?? []
    const context = templateDownloadAgentContext(
      activeDetailTitle.value,
      t('templateWorkflows.detail.modelDownloads'),
      withModelSources(
        failures,
        models.map(({ model }) => ({
          id: `model:${getModelFileKey(model)}`,
          url: model.url,
          directory: model.directory
        }))
      )
    )
    handleClose()
    void askAgentPort.askAgentAboutIssues(context)
  }
})
const activeDetail = ref<{
  template: TemplateInfo
  prepared: PreparedWorkflowTemplate
  modelSetup: ActiveTemplateModelSetup
  inputAssets: readonly ComfyTemplateInputAsset[]
} | null>(null)
const openPending = ref(false)
let detailGeneration = 0
let preparedInFlight: PreparedWorkflowTemplate | null = null
let modelMetadataController: AbortController | undefined
let detailOrigin: HTMLElement | null = null
let listScrollTop = 0

const { resolveAvailability: resolveModelAvailability } =
  useTemplateModelAvailability()

// Force re-render key for templates when sorting changes
const templateListKey = ref(0)

// Search text for model filter
const modelSearchText = ref<string>('')

// Filter options
const modelOptions = computed(() =>
  (serverView.value?.models ?? availableModels.value).map((model) => ({
    name: model,
    value: model
  }))
)

const useCaseOptions = computed(() =>
  (serverView.value?.tags ?? availableUseCases.value).map((useCase) => ({
    name: useCase,
    value: useCase
  }))
)

const runsOnOptions = computed(() =>
  (serverView.value?.runsOn ?? availableRunsOn.value).map((runsOn) => ({
    name: runsOn,
    value: runsOn
  }))
)

// Filter labels
const modelFilterLabel = computed(() => {
  if (selectedModelObjects.value.length === 0) {
    return t('templateWorkflows.modelFilter', 'Model Filter')
  } else if (selectedModelObjects.value.length === 1) {
    return selectedModelObjects.value[0].name
  } else {
    return t('templateWorkflows.modelsSelected', {
      count: selectedModelObjects.value.length
    })
  }
})

const useCaseFilterLabel = computed(() => {
  if (selectedUseCaseObjects.value.length === 0) {
    return t('templateWorkflows.useCaseFilter', 'Use Case')
  } else if (selectedUseCaseObjects.value.length === 1) {
    return selectedUseCaseObjects.value[0].name
  } else {
    return t('templateWorkflows.useCasesSelected', {
      count: selectedUseCaseObjects.value.length
    })
  }
})

const runsOnFilterLabel = computed(() => {
  if (selectedRunsOnObjects.value.length === 0) {
    return t('templateWorkflows.runsOnFilter', 'Runs On')
  } else if (selectedRunsOnObjects.value.length === 1) {
    return selectedRunsOnObjects.value[0].name
  } else {
    return t('templateWorkflows.runsOnSelected', {
      count: selectedRunsOnObjects.value.length
    })
  }
})

const sortOptions = computed(() => [
  ...(hasActiveQuery.value
    ? [
        {
          name: t('templateWorkflows.sort.relevance', 'Relevance'),
          value: 'relevance'
        }
      ]
    : []),
  {
    name: t('templateWorkflows.sort.recommended', 'Recommended'),
    value: 'recommended'
  },
  {
    name: t('templateWorkflows.sort.popular', 'Popular'),
    value: 'popular'
  },
  { name: t('templateWorkflows.sort.newest', 'Newest'), value: 'newest' },
  {
    name: t(
      'templateWorkflows.sort.modelSizeLowToHigh',
      'Model Size (Low to High)'
    ),
    value: 'model-size-low-to-high'
  },
  {
    name: t('templateWorkflows.sort.alphabetical', 'Alphabetical (A-Z)'),
    value: 'alphabetical'
  }
])

const filterControlBindings = computed(() => ({
  selectedModels: selectedModelObjects.value,
  'onUpdate:selectedModels': (value: SelectOption[]) => {
    selectedModelObjects.value = value
  },
  selectedUseCases: selectedUseCaseObjects.value,
  'onUpdate:selectedUseCases': (value: SelectOption[]) => {
    selectedUseCaseObjects.value = value
  },
  selectedRunsOn: selectedRunsOnObjects.value,
  'onUpdate:selectedRunsOn': (value: SelectOption[]) => {
    selectedRunsOnObjects.value = value
  },
  sortSelection: sortSelection.value,
  'onUpdate:sortSelection': (value: TemplateSortMode) => {
    sortSelection.value = value
  },
  modelSearchText: modelSearchText.value,
  'onUpdate:modelSearchText': (value: string) => {
    modelSearchText.value = value
  },
  modelOptions: modelOptions.value,
  useCaseOptions: useCaseOptions.value,
  runsOnOptions: runsOnOptions.value,
  sortOptions: sortOptions.value,
  modelFilterLabel: modelFilterLabel.value,
  useCaseFilterLabel: useCaseFilterLabel.value,
  runsOnFilterLabel: runsOnFilterLabel.value
}))

// Lazy pagination setup
const loadTrigger = ref<HTMLElement | null>(null)
const shouldUsePagination = computed(() => !searchQuery.value.trim())

const {
  paginatedItems: paginatedTemplates,
  isLoading: isLoadingMore,
  hasMoreItems: hasMoreTemplates,
  loadNextPage,
  reset: resetPagination
} = useLazyPagination(filteredTemplates, { itemsPerPage: 24 }) // Load 24 items per page

const shownTemplates = computed(
  () => serverView.value?.templates ?? filteredTemplates.value
)

const displayTemplates = computed(() =>
  (serverView.value
    ? serverView.value.templates
    : shouldUsePagination.value
      ? paginatedTemplates.value
      : filteredTemplates.value
  ).map((template) => ({ template, tags: getTemplateTags(template) }))
)

const canLoadMoreTemplates = computed(() =>
  serverView.value ? serverView.value.hasMore : hasMoreTemplates.value
)

const loadingMoreTemplates = computed(
  () => serverView.value?.loadingMore ?? isLoadingMore.value
)

useIntersectionObserver(loadTrigger, (entries) => {
  if (!entries.some((entry) => entry.isIntersecting)) return

  if (serverView.value) {
    serverBrowse.loadMore()
    return
  }
  if (
    shouldUsePagination.value &&
    hasMoreTemplates.value &&
    !isLoadingMore.value
  ) {
    void loadNextPage()
  }
})

// Reset pagination when filters change
watch(
  [
    filteredTemplates,
    selectedNavItem,
    selectedType,
    sortSelection,
    selectedModels,
    selectedUseCases,
    selectedRunsOn
  ],
  () => {
    activeDetail.value?.modelSetup.rowDownloads.dispose()
    invalidateDetailWork()
    activeDetail.value = null
    resetPagination()
    templateListKey.value++
  }
)

// Methods
function releasePreparedDetail() {
  const owned = preparedInFlight ?? activeDetail.value?.prepared ?? null
  preparedInFlight = null
  discardPreparedWorkflowTemplate(owned)
}

function invalidateDetailWork() {
  modelMetadataController?.abort()
  modelMetadataController = undefined
  detailGeneration++
  releasePreparedDetail()
}

function getModelTypeLabel(row: TemplateModelSetupRow): string {
  return formatCategoryLabel(row.modelDirectory)
}

function getModelDetailDescription(row: TemplateModelSetupRow): string {
  const parts = [getModelTypeLabel(row)]
  if (row.fileSize !== null) parts.push(formatSize(row.fileSize))
  if (row.usedBy.length > 0) {
    parts.push(
      t(
        'templateWorkflows.detail.usedBy',
        { nodes: row.usedBy.join(', ') },
        { escapeParameter: false }
      )
    )
  }
  return parts.filter(Boolean).join(' · ')
}

function toModelDetailRow(
  row: TemplateModelSetupRow,
  rowDownloads: TemplateModelRowDownloads
): TemplateDetailRow {
  const detailRow: TemplateDetailRow = {
    id: `model:${getModelFileKey(row.model)}`,
    kind: 'model',
    name: row.model.name,
    description: getModelDetailDescription(row)
  }

  switch (row.status) {
    case 'installed':
      return {
        ...detailRow,
        status: {
          kind: 'installed',
          label: t('templateWorkflows.detail.installed')
        }
      }
    case 'downloadable':
      return {
        ...detailRow,
        status: {
          kind: 'downloadable',
          label: t('templateWorkflows.detail.downloadModel'),
          downloadState: rowDownloads.stateFor(row.model)
        }
      }
    case 'manual':
      return {
        ...detailRow,
        status: {
          kind: 'manual',
          label: t('templateWorkflows.detail.getItManually'),
          href: row.href
        }
      }
    case 'unavailable':
      return {
        ...detailRow,
        status: {
          kind: 'unavailable',
          label: t('templateWorkflows.detail.unavailable')
        }
      }
    case 'unknown':
      return {
        ...detailRow,
        status: {
          kind: 'unknown',
          label: t('templateWorkflows.detail.unknown')
        }
      }
    default:
      return row satisfies never
  }
}

function toInputDetailRow(asset: ComfyTemplateInputAsset): TemplateDetailRow {
  return {
    id: `input:${asset.assetId}`,
    kind: 'input',
    name: t(`templateWorkflows.detail.inputMediaTypes.${asset.mediaType}`),
    description: asset.filename,
    ...(asset.previewUrl && {
      preview: { src: asset.previewUrl, mediaType: asset.mediaType }
    })
  }
}

function getPreparedSampleInputs(
  prepared: PreparedWorkflowTemplate,
  inputAssets: readonly ComfyTemplateInputAsset[] = []
) {
  const { data, sourceModule } = prepared
  const inputs = data.template?.io?.inputs
  if (sourceModule !== 'default' || !data.strict || !inputs?.length) return []

  const { files } = getTemplateInputPlan(
    data.json,
    getPendingTemplateSampleInputs(inputs, inputAssets),
    {
      restoreNamed: useSettingStore().get('Comfy.Workflow.NamedValuesRestore'),
      inputUrls: data.template?.inputUrls
    }
  )
  return [...files.keys()]
}

function buildTemplateDetailGroups(
  setup: TemplateModelSetupResult,
  rowDownloads: TemplateModelRowDownloads,
  inputAssets: readonly ComfyTemplateInputAsset[],
  sampleInputs: ReturnType<typeof getPreparedSampleInputs>
): readonly TemplateDetailGroup[] {
  const groups: TemplateDetailGroup[] = []

  if (setup.rows.length > 0) {
    groups.push({
      id: 'models',
      label: t('templateWorkflows.detail.models'),
      ...(setup.declarationTotal.isComplete && {
        total: formatSize(setup.declarationTotal.bytes)
      }),
      rows: setup.rows.map((row) => toModelDetailRow(row, rowDownloads))
    })
  }

  const inputRows = [
    ...inputAssets.map(toInputDetailRow),
    ...sampleInputs
      .filter((file) => !inputAssets.some(({ filename }) => filename === file))
      .map((file): TemplateDetailRow => ({
        id: `input:sample:${file}`,
        kind: 'input',
        name: file,
        description: ''
      }))
  ]
  if (inputRows.length > 0) {
    groups.push({
      id: 'input-assets',
      label: t('templateWorkflows.detail.inputAssets'),
      rows: inputRows
    })
  }

  return groups
}

const activeDetailGroups = computed<readonly TemplateDetailGroup[]>(() => {
  const detail = activeDetail.value
  if (!detail) return []

  return buildTemplateDetailGroups(
    detail.modelSetup.result,
    detail.modelSetup.rowDownloads,
    detail.inputAssets,
    getPreparedSampleInputs(detail.prepared)
  )
})

/** The rows this click would start. */
const activeDetailModelDownloadCandidates = computed<
  readonly TemplateModelSetupRow[]
>(() => {
  const setup = activeDetail.value?.modelSetup
  if (!setup || setup.pending) return []
  return setup.result.rows.filter((row) =>
    isModelDownloadCandidate(row, setup.rowDownloads)
  )
})

const activeDetailHasInputDownloads = computed(() => {
  const detail = activeDetail.value
  return Boolean(
    detail &&
    (getPreparedSampleInputs(detail.prepared, detail.inputAssets).length ||
      detail.inputAssets.some(({ availability }) => availability === 'missing'))
  )
})

const activeDetailModelRequirementsMet = computed(() => {
  const setup = activeDetail.value?.modelSetup
  return Boolean(
    setup &&
    setup.result.rows.every((row) =>
      isModelRowComplete(row, setup.rowDownloads.stateFor)
    )
  )
})

const activeDetailAssetSetup = computed<TemplateAssetSetup | undefined>(() => {
  const setup = activeDetail.value?.modelSetup
  if (!setup) return undefined
  if (setup.pending) return { state: 'resolving' }
  if (activeDetailHasInputDownloads.value) return { state: 'startable' }
  if (activeDetailModelRequirementsMet.value) return undefined
  if (!activeDetailModelDownloadCandidates.value.length) return undefined

  const total = remainingModelDownloadTotal(
    setup.result.rows,
    setup.rowDownloads
  )
  return {
    state: 'startable',
    remainingSize: total.isComplete ? formatSize(total.bytes) : undefined
  }
})

function applyTemplateModelMetadata(
  generation: number,
  requirements: readonly TemplateModelRequirementDetail[],
  availability: readonly ResolvedTemplateModelAvailability[],
  metadata: Awaited<ReturnType<typeof resolveTemplateModelMetadata>>
) {
  if (metadata.status === 'aborted' || generation !== detailGeneration) return
  const setup = activeDetail.value?.modelSetup
  if (!setup) return

  setup.result = deriveTemplateModelSetup(
    requirements,
    availability,
    metadata,
    { isDownloadable: isModelDownloadable }
  )
  setup.pending = false
}

function handleTemplateModelMetadataError(
  error: unknown,
  generation: number,
  controller: AbortController
) {
  if (controller.signal.aborted || generation !== detailGeneration) return
  const setup = activeDetail.value?.modelSetup
  if (setup) setup.pending = false
  reportError(error, {
    surface: 'graph',
    errorType: 'workflow_template_model_metadata_failed',
    level: 'warning'
  })
}

async function updateTemplateModelMetadata(
  generation: number,
  controller: AbortController,
  requirements: readonly TemplateModelRequirementDetail[],
  availability: readonly ResolvedTemplateModelAvailability[]
) {
  try {
    const metadata = await resolveTemplateModelMetadata(
      requirements.map(({ model }) => model),
      { signal: controller.signal }
    )
    applyTemplateModelMetadata(generation, requirements, availability, metadata)
  } catch (error) {
    handleTemplateModelMetadataError(error, generation, controller)
  } finally {
    if (modelMetadataController === controller) {
      modelMetadataController = undefined
    }
  }
}

async function openPreparedTemplate(
  prepared: PreparedWorkflowTemplate,
  generation: number,
  downloadAssets: boolean,
  inputAssets?: readonly ComfyTemplateInputAsset[]
): Promise<void> {
  if (openPending.value || generation !== detailGeneration) return

  openPending.value = true
  try {
    const result = await openPreparedWorkflowTemplate(prepared, {
      downloadAssets,
      ...(inputAssets && { inputAssets })
    })
    if (result === 'not-started') return

    templateWasSelected.value = result === 'loaded'
    handleClose()
  } finally {
    openPending.value = false
  }
}

async function resolveTemplateAssetInventory(
  templateId: string,
  prepared: PreparedWorkflowTemplate
) {
  const requirements = extractTemplateModelRequirementDetails(
    prepared.data.json
  )
  const inputAssetsPromise =
    prepared.sourceModule === 'default'
      ? resolveTemplateInputAssets(templateId, () => window.__comfyDesktop2)
      : Promise.resolve<readonly ComfyTemplateInputAsset[]>([])
  const [availability, loadedFolderPaths, inputAssets] = await Promise.all([
    resolveModelAvailability(requirements.map(({ model }) => model)),
    requirements.length > 0 && modelDownloadNeedsFolderPaths()
      ? loadFolderPathsOnce()
      : Promise.resolve({}),
    inputAssetsPromise
  ])
  const folderPaths = loadedFolderPaths ?? {}
  return { requirements, availability, folderPaths, inputAssets }
}

function offersAssetChoice(): boolean {
  return isLocalDesktopHost() || isSelfHostedBrowser()
}

function requestModelDownload(
  rowDownloads: TemplateModelRowDownloads,
  model: ModelWithUrl
) {
  if (isSelfHostedBrowser()) downloadModel(model, {})
  else rowDownloads.request(model)
}

async function showAssetSetupIfNeeded(
  template: TemplateInfo,
  prepared: PreparedWorkflowTemplate,
  generation: number
): Promise<boolean> {
  if (!offersAssetChoice()) return false

  const { requirements, availability, folderPaths, inputAssets } =
    await resolveTemplateAssetInventory(template.name, prepared)
  if (generation !== detailGeneration) return true
  const hasSampleInputs =
    getPreparedSampleInputs(prepared, inputAssets).length > 0
  if (
    !availability.some(({ status }) => status === 'missing') &&
    !inputAssets.some(({ availability }) => availability === 'missing') &&
    !hasSampleInputs
  )
    return false

  const rowDownloads = useTemplateModelDownloads(
    { folderPaths },
    availability.flatMap(({ model, status }) =>
      status === 'missing' ? [model] : []
    )
  )
  activeDetail.value = {
    template,
    prepared: markRaw(prepared),
    inputAssets,
    modelSetup: {
      result: deriveTemplateModelSetup(
        requirements,
        availability,
        { status: 'aborted' },
        { isDownloadable: isModelDownloadable }
      ),
      pending: requirements.length > 0,
      rowDownloads
    }
  }
  const controller = new AbortController()
  modelMetadataController = controller
  await nextTick()
  if (generation !== detailGeneration) return true
  detailView.value?.focus()

  if (requirements.length > 0) {
    void updateTemplateModelMetadata(
      generation,
      controller,
      requirements,
      availability
    )
  }
  return true
}

function handleTemplateSelectionError(
  error: unknown,
  prepared: PreparedWorkflowTemplate,
  generation: number
) {
  const isCurrent =
    generation === detailGeneration &&
    preparedInFlight === prepared &&
    !prepared.controller.signal.aborted
  discardPreparedWorkflowTemplate(prepared)
  if (!isCurrent) return
  preparedInFlight = null
  reportError(error, {
    surface: 'graph',
    errorType: 'error_loading_template'
  })
  useToast().error(t('g.error'), {
    description: t('templateWorkflows.error.loading')
  })
}

async function onLoadWorkflow(template: TemplateInfo, event: MouseEvent) {
  if (openPending.value) return

  invalidateDetailWork()
  const generation = detailGeneration
  detailOrigin =
    event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  listScrollTop = modalLayout.value?.getContentScrollTop() ?? 0
  const prepared = await prepareWorkflowTemplate(
    template.name,
    getEffectiveSourceModule(template)
  )
  if (!prepared) return
  preparedInFlight = prepared
  if (generation !== detailGeneration) {
    releasePreparedDetail()
    return
  }

  try {
    const didShowAssetSetup = await showAssetSetupIfNeeded(
      template,
      prepared,
      generation
    )
    if (!didShowAssetSetup) {
      await openPreparedTemplate(prepared, generation, !offersAssetChoice())
    }
  } catch (error) {
    handleTemplateSelectionError(error, prepared, generation)
  }
}

async function onBackToTemplates() {
  if (openPending.value) return

  activeDetail.value?.modelSetup.rowDownloads.dispose()
  invalidateDetailWork()
  activeDetail.value = null
  await nextTick()
  modalLayout.value?.setContentScrollTop(listScrollTop)
  detailOrigin?.focus()
}

function onDownloadModel(rowId: string) {
  const setup = activeDetail.value?.modelSetup
  if (!setup) return

  const row = setup.result.rows.find(
    (candidate) =>
      candidate.status === 'downloadable' &&
      `model:${getModelFileKey(candidate.model)}` === rowId
  )
  if (row?.status === 'downloadable')
    requestModelDownload(setup.rowDownloads, row.model)
}

async function onDownloadAssetsAndOpen() {
  const detail = activeDetail.value
  const setup = detail?.modelSetup
  if (!detail || !setup || setup.pending || openPending.value) return

  for (const row of activeDetailModelDownloadCandidates.value) {
    requestModelDownload(setup.rowDownloads, row.model)
  }

  await openPreparedTemplate(
    detail.prepared,
    detailGeneration,
    true,
    detail.inputAssets
  )
}

function onSelectNavItem(value: string | null) {
  if (openPending.value) return

  activeDetail.value?.modelSetup.rowDownloads.dispose()
  invalidateDetailWork()
  activeDetail.value = null
  selectedNavItem.value = value
}

const onOpenTemplate = async () => {
  const detail = activeDetail.value
  if (!detail || openPending.value) return

  await openPreparedTemplate(detail.prepared, detailGeneration, false)
}

const pageTitle = computed(() => {
  const navItem = navItems.value.find((item) =>
    'id' in item
      ? item.id === selectedNavItem.value
      : item.items?.some((sub) => sub.id === selectedNavItem.value)
  )

  if (!navItem) {
    return t('templateWorkflows.allTemplates', 'All Templates')
  }

  return 'id' in navItem
    ? navItem.label
    : navItem.items?.find((i) => i.id === selectedNavItem.value)?.label ||
        t('templateWorkflows.allTemplates', 'All Templates')
})

const backToTemplatesLabel = computed(() =>
  t(
    'templateWorkflows.detail.backToTemplates',
    { category: pageTitle.value },
    { escapeParameter: false }
  )
)

const activeDetailTitle = computed(() => {
  const detail = activeDetail.value
  return detail
    ? getTemplateTitle(detail.template, detail.prepared.sourceModule)
    : ''
})

const activeDetailCloudUrl = computed(() => {
  const detail = activeDetail.value
  if (
    isCloud ||
    !detail ||
    detail.prepared.sourceModule !== 'default' ||
    (detail.template.includeOnDistributions?.length &&
      !detail.template.includeOnDistributions.includes(
        TemplateIncludeOnDistributionEnum.Cloud
      ))
  ) {
    return undefined
  }

  const url = new URL(getComfyCloudBaseUrl())
  url.searchParams.set('template', detail.template.name)
  return url.toString()
})

function categoryForPlaceholder(placeholderId: string) {
  const basics =
    placeholderId === 'placeholder:basics'
      ? sidebarItems.value.find(
          (item) => 'id' in item && item.id.startsWith('basics-')
        )
      : undefined
  return basics && 'id' in basics ? basics.id : 'all'
}

const { isLoading: isLoadingTemplates } = useAsyncState(
  async () => {
    await Promise.all([
      loadTemplates(),
      workflowTemplatesStore.loadWorkflowTemplates()
    ])
    return true
  },
  false,
  { immediate: true }
)

const isLoading = computed(
  () =>
    isLoadingTemplates.value ||
    workflowTemplatesStore.loadingStaticTemplates ||
    serverView.value?.firstLoad === true
)

const localTelemetryMode = computed<LocalTelemetryMode>(() => {
  if (serverView.value) return 'skip'
  return serverBrowse.fellBack.value && isLoading.value ? 'hold' : 'send'
})

watch(localTelemetryMode, (mode) => {
  if (mode === 'send') flushHeld()
})

whenever(
  () => !isLoading.value && workflowTemplatesStore.isLoaded,
  () => {
    const selected = selectedNavItem.value
    if (selected && PLACEHOLDER_ID.test(selected)) {
      selectedNavItem.value = categoryForPlaceholder(selected)
    } else if (selected === initialCategory) {
      selectedNavItem.value = workflowTemplatesStore.resolveCategoryId(
        initialCategory,
        sidebarItems.value
      )
    }
  },
  { once: true }
)

onBeforeUnmount(() => {
  activeDetail.value?.modelSetup.rowDownloads.dispose()
  invalidateDetailWork()
  detailOrigin = null
  cardRefs.value = [] // Release DOM refs
})
</script>
