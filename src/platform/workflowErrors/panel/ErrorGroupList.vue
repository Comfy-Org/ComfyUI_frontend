<template>
  <div class="flex min-w-0 flex-col">
    <!-- Search bar + collapse toggle -->
    <div class="flex min-w-0 shrink-0 items-center border-b px-4 pt-1 pb-4">
      <AsyncSearchInput
        v-model="searchQuery"
        :clear-label="$t('g.clear')"
        :placeholder="$t('g.searchPlaceholder', { subject: '' })"
        :accessible-label="$t('g.search')"
      />
      <CollapseToggleButton
        v-model="isAllCollapsed"
        :expand-label="$t('g.expandAll')"
        :collapse-label="$t('g.collapseAll')"
        :show="!isSearching && allErrorGroups.length > 1"
      />
    </div>

    <div class="min-w-0 flex-1 overflow-y-auto bg-background p-3">
      <div
        v-if="hasNoResults"
        role="status"
        class="px-1 pt-5 pb-15 text-center text-sm text-muted-foreground"
      >
        {{
          searchQuery.trim()
            ? t('rightSidePanel.noneSearchDesc')
            : t('rightSidePanel.noErrors')
        }}
      </div>

      <div
        v-else-if="filteredGroups.length > 0"
        class="overflow-hidden rounded-lg border border-secondary"
      >
        <div data-testid="errors-summary-hero" class="bg-foreground/5">
          <div role="status" class="flex flex-col gap-1 p-2">
            <span v-if="hasMixedSeverityTotals" class="sr-only">
              {{ severityCountsStatus }}
            </span>
            <div class="flex items-center gap-2">
              <span
                :class="
                  cn(
                    'flex h-9 min-w-9 shrink-0 items-center justify-center px-1 text-[2rem]/none font-extrabold tabular-nums',
                    hero.countClass,
                  )
                "
              >
                {{ hero.count }}
              </span>
              <span aria-hidden="true" class="h-6 w-px shrink-0 bg-border" />
              <span
                data-testid="errors-summary-title"
                class="min-w-0 flex-1 px-1 text-xs/tight font-semibold"
              >
                {{ hero.title }}
              </span>
              <Button
                v-if="canAskAgent && !showsCustomDeploymentActions"
                variant="outline"
                size="sm"
                class="shrink-0"
                data-testid="error-card-ask-agent"
                :aria-label="askAgentLabel"
                @click="handleAskAgent"
              >
                {{ t('rightSidePanel.askAgent') }}
              </Button>
              <Button
                v-if="canCopyForAssistant"
                variant="muted-textonly"
                size="icon-sm"
                class="size-7 shrink-0 hover:text-foreground focus-visible:ring-inset"
                data-testid="copy-all-issues"
                :aria-label="COPY_ALL_ISSUES_LABEL"
                :tooltip="COPY_ALL_ISSUES_LABEL"
                @click="copyErrors(allIssuesContext.problems)"
              >
                <i class="icon-[lucide--copy]" aria-hidden="true" />
              </Button>
            </div>
            <p
              data-testid="errors-summary-description"
              class="m-0 text-xs/tight text-pretty text-muted-foreground"
            >
              {{ hero.description }}
            </p>
          </div>
          <div
            v-if="showsCustomDeploymentActions"
            data-testid="errors-summary-custom-deployment"
            class="flex flex-wrap items-center gap-2 px-2 pb-2"
          >
            <RunningBuildLink
              v-if="firstBuild"
              :build="firstBuild"
              surface="errors-summary"
              class="w-auto min-w-0 flex-1"
            />
            <Button
              v-else
              variant="inverted"
              size="md"
              class="flex-1"
              @click="customDeploymentSetup?.setUp()"
            >
              {{ t('rightSidePanel.setUpCustomDeployment') }}
            </Button>
            <Button
              v-if="canAskAgent"
              variant="outline"
              size="md"
              class="shrink-0"
              data-testid="error-card-ask-agent"
              :aria-label="askAgentLabel"
              @click="handleAskAgent"
            >
              {{ t('rightSidePanel.askAgent') }}
            </Button>
          </div>
          <DeploymentBuildActions
            v-if="buildDeployment"
            :deployment="buildDeployment"
            :missing-pack-groups="missingPackGroups"
            :missing-model-groups="missingModelGroups"
          />
          <div
            v-if="hasMixedSeverityTotals"
            data-testid="errors-summary-filters"
            class="flex flex-wrap items-center gap-2 px-2 pb-2"
          >
            <Button
              v-for="chip in severityChips"
              :key="chip.severity"
              type="button"
              variant="outline"
              size="sm"
              :data-testid="'errors-summary-filter-' + chip.severity"
              :aria-pressed="chip.active"
              :class="
                cn(
                  'h-7 shrink-0 gap-1 rounded-lg px-3 font-semibold hover:bg-transparent',
                  chip.active && 'gap-2 pr-2',
                  SEVERITY_CHIP_CLASS[chip.severity][
                    chip.active ? 'active' : 'idle'
                  ],
                )
              "
              @click="toggleSeverityFilter(chip.severity)"
            >
              {{ chip.label }}
              <i
                v-if="chip.active"
                aria-hidden="true"
                class="icon-[lucide--x] size-3.5"
              />
            </Button>
          </div>
        </div>

        <!-- Context strip: workflow summary, or the selection's errors -->
        <div
          data-testid="selection-context-strip"
          role="status"
          class="flex items-center border-t border-secondary px-3 pt-3.5 pb-1.5"
        >
          <i18n-t
            :keypath="strip.keypath"
            :plural="strip.count"
            tag="span"
            :class="
              cn(
                'min-w-0 flex-1 truncate text-xs font-semibold transition-colors duration-200',
                hasSelectionEmphasis ? 'text-primary' : 'text-muted-foreground',
              )
            "
          >
            <template #node>{{ selectionStripNodeLabel }}</template>
            <template #nodes>{{ strip.nodes }}</template>
            <template #count>{{ strip.count }}</template>
          </i18n-t>
        </div>

        <!-- In-block so the chips stay mounted as the release control -->
        <div
          v-if="visibleGroups.length === 0"
          role="status"
          class="border-t border-secondary px-1 pt-5 pb-15 text-center text-sm text-muted-foreground"
        >
          {{ t('rightSidePanel.noneSearchDesc') }}
        </div>

        <!-- Group by Class Type -->
        <TransitionGroup tag="div" name="list-scale" class="relative">
          <ErrorCardSection
            v-for="group in visibleGroups"
            :key="group.groupKey"
            :data-testid="'error-group-' + group.type.replaceAll('_', '-')"
            :data-group-key="group.groupKey"
            :title="group.displayTitle"
            :count="group.count"
            :severity="group.severity"
            :collapse="isSectionCollapsed(group.groupKey) && !isSearching"
            class="border-t border-secondary first:border-t-0"
            @update:collapse="setSectionCollapsed(group.groupKey, $event)"
          >
            <template #title-badge>
              <Badge
                v-if="group.blockedLastRun"
                data-testid="blocked-last-run-indicator"
                variant="pill"
                severity="warning"
              >
                {{ t('rightSidePanel.blockedLastRun') }}
              </Badge>
            </template>
            <template #actions>
              <Button
                v-if="
                  group.type === 'missing_node' &&
                  missingNodePacks.length > 0 &&
                  shouldShowInstallButton
                "
                variant="secondary"
                size="sm"
                class="shrink-0"
                :disabled="isInstallingAll"
                @click.stop="installAll"
              >
                <DotSpinner v-if="isInstallingAll" duration="1s" :size="12" />
                {{
                  isInstallingAll
                    ? t('rightSidePanel.missingNodePacks.installing')
                    : t('rightSidePanel.missingNodePacks.installAll')
                }}
              </Button>
              <Button
                v-else-if="group.type === 'swap_nodes'"
                :tooltip="
                  t(
                    'nodeReplacement.replaceAllWarning',
                    'Replaces all available nodes in this group.',
                  )
                "
                variant="secondary"
                size="sm"
                class="shrink-0"
                @click.stop="handleReplaceAll()"
              >
                {{ t('nodeReplacement.replaceAll', 'Replace All') }}
              </Button>
              <Button
                v-else-if="
                  group.type === 'missing_model' &&
                  showMissingModelHeaderRefresh
                "
                data-testid="missing-model-header-refresh"
                variant="muted-textonly"
                size="icon"
                class="shrink-0 hover:bg-transparent hover:text-foreground"
                :aria-label="t('rightSidePanel.missingModels.refresh')"
                :aria-busy="missingModelStore.isRefreshingMissingModels"
                :aria-disabled="missingModelStore.isRefreshingMissingModels"
                @click.stop="handleMissingModelRefresh"
              >
                <DotSpinner
                  v-if="missingModelStore.isRefreshingMissingModels"
                  aria-hidden="true"
                  duration="1s"
                  :size="12"
                />
                <i
                  v-else
                  aria-hidden="true"
                  class="icon-[lucide--refresh-cw]"
                />
              </Button>
              <span
                v-if="
                  group.type === 'missing_model' &&
                  showMissingModelHeaderRefresh
                "
                role="status"
                aria-live="polite"
                class="sr-only"
              >
                {{
                  missingModelStore.isRefreshingMissingModels
                    ? t('rightSidePanel.missingModels.refreshing')
                    : ''
                }}
              </span>
            </template>

            <div
              v-if="group.displayMessage"
              data-testid="error-group-display-message"
              class="px-3 py-1"
            >
              <p
                class="m-0 text-xs/normal wrap-break-word whitespace-pre-wrap text-foreground/50"
              >
                {{ group.displayMessage }}
              </p>
              <CloudErrorAction :catalog-id="group.catalogId" />
            </div>

            <!-- Missing Node Packs -->
            <MissingNodeCard
              v-if="group.type === 'missing_node'"
              :show-info-button="shouldShowManagerButtons"
              :missing-pack-groups="missingPackGroups"
              :highlighted-node-ids="selectionMatchedAssetNodeIds"
              @locate-node="handleLocateMissingNode"
              @open-manager-info="handleOpenManagerInfo"
            />

            <!-- Swap Nodes -->
            <SwapNodesCard
              v-if="group.type === 'swap_nodes'"
              :swap-node-groups="swapNodeGroups"
              :highlighted-node-ids="selectionMatchedAssetNodeIds"
              @locate-node="handleLocateMissingNode"
              @replace="handleReplaceGroup"
            />

            <!-- Execution Errors -->
            <div v-if="isExecutionItemListGroup(group)" class="px-3">
              <ul class="m-0 list-none space-y-1 p-0">
                <li
                  v-for="item in getExecutionItemList(group)"
                  :key="item.key"
                  :aria-current="
                    isCardInSelection(item.cardId) ? 'true' : undefined
                  "
                  :class="
                    cn(
                      'min-w-0',
                      selectionEmphasisClass(isCardInSelection(item.cardId)),
                    )
                  "
                >
                  <CopyErrorMenu
                    :problem="() => problemOf(group, item.nodeId)"
                    @locate="handleLocateNode(item.nodeId)"
                  >
                    <div class="flex min-w-0 items-center gap-2">
                      <span class="flex min-w-0 flex-1 items-center gap-1">
                        <Tooltip :disabled="!item.displayDetails">
                          <TooltipTrigger as-child>
                            <button
                              type="button"
                              class="m-0 inline max-w-full cursor-pointer appearance-none rounded-sm border-0 bg-transparent p-0 text-left text-xs/relaxed font-normal wrap-break-word text-muted-foreground outline-none hover:text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                              @click="handleLocateNode(item.nodeId)"
                            >
                              {{ item.label }}
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>{{
                            item.displayDetails
                          }}</TooltipContent>
                        </Tooltip>
                        <Button
                          v-if="item.displayDetails"
                          variant="muted-textonly"
                          size="icon-sm"
                          :class="
                            cn(
                              'size-6 shrink-0 hover:text-foreground focus-visible:ring-inset',
                              isExecutionItemDetailExpanded(item.key) &&
                                'bg-muted text-foreground hover:bg-muted',
                            )
                          "
                          :aria-label="
                            t(
                              'rightSidePanel.infoFor',
                              { item: item.label },
                              { escapeParameter: false },
                            )
                          "
                          :aria-controls="getExecutionItemDetailId(item.key)"
                          :aria-expanded="
                            isExecutionItemDetailExpanded(item.key)
                          "
                          @click.stop="toggleExecutionItemDetail(item.key)"
                        >
                          <i class="icon-[lucide--info] size-3.5" />
                        </Button>
                      </span>
                      <LocateNodeButton
                        :label="
                          t(
                            'rightSidePanel.locateNodeFor',
                            {
                              item: item.label,
                            },
                            { escapeParameter: false },
                          )
                        "
                        @locate="handleLocateNode(item.nodeId)"
                      />
                    </div>
                  </CopyErrorMenu>
                  <TransitionCollapse>
                    <p
                      v-if="
                        item.displayDetails &&
                        isExecutionItemDetailExpanded(item.key)
                      "
                      :id="getExecutionItemDetailId(item.key)"
                      class="m-0 mt-0.5 pr-10 text-2xs/relaxed wrap-break-word whitespace-pre-wrap text-muted-foreground"
                    >
                      {{ item.displayDetails }}
                    </p>
                  </TransitionCollapse>
                </li>
              </ul>
            </div>
            <div v-else-if="group.type === 'execution'" class="space-y-3 px-3">
              <ErrorNodeCard
                v-for="card in group.cards"
                :key="card.id"
                :card="card"
                :expand-details-token="
                  detailGroupKeys.includes(group.groupKey)
                    ? expandDetailsToken
                    : 0
                "
                :aria-current="isCardInSelection(card.id) ? 'true' : undefined"
                :class="
                  cn(
                    selectionEmphasisClass(isCardInSelection(card.id)),
                    isCardInSelection(card.id) && '-my-1 py-1',
                  )
                "
                @locate-node="handleLocateNode"
                @copy-to-clipboard="copyToClipboard"
              />
            </div>

            <!-- Missing Models -->
            <MissingModelCard
              v-if="group.type === 'missing_model'"
              :missing-model-groups="missingModelGroups"
              :highlighted-node-ids="selectionMatchedAssetNodeIds"
              :on-deployment="runsOnDeployment"
              @locate-model="handleLocateAssetNode"
            />

            <!-- Missing Media -->
            <MissingMediaCard
              v-if="group.type === 'missing_media'"
              :missing-media-groups="missingMediaGroups"
              :highlighted-node-ids="selectionMatchedAssetNodeIds"
              @locate-node="handleLocateAssetNode"
            />
          </ErrorCardSection>
        </TransitionGroup>
      </div>

      <DeprecatedNodesSection
        :groups="deprecatedNodeGroups"
        :highlighted-node-ids="selectionMatchedAssetNodeIds"
        :collapse="isSectionCollapsed(DEPRECATED_NODES_KEY)"
        @update:collapse="setSectionCollapsed(DEPRECATED_NODES_KEY, $event)"
        @locate-node="handleLocateAssetNode"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import CollapseToggleButton from '@comfyorg/design-system/accordion/CollapseToggleButton'
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import DotSpinner from '@comfyorg/design-system/common/DotSpinner'
import AsyncSearchInput from '@comfyorg/design-system/search-input/AsyncSearchInput'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import TransitionCollapse from '@comfyorg/design-system/transition/TransitionCollapse'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { isCloud } from '@/platform/distribution/types'
import CloudErrorAction from '@/platform/openOnCloud/components/CloudErrorAction.vue'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import MissingMediaCard from '@/platform/workflowErrors/missingMedia/components/MissingMediaCard.vue'
import MissingModelCard from '@/platform/workflowErrors/missingModel/components/MissingModelCard.vue'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import DeprecatedNodesSection from '@/platform/workflowErrors/nodeReplacement/components/DeprecatedNodesSection.vue'
import SwapNodesCard from '@/platform/workflowErrors/nodeReplacement/components/SwapNodesCard.vue'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useWorkflowErrorManager } from '@/platform/workflowErrors/workflowErrorManager'
import { useCustomDeploymentSetup } from '@/platform/workspace/composables/useCustomDeploymentSetup'
import {
  useBootBuildName,
  useBootDeploymentLabel,
} from '@/platform/workspace/composables/useDeploymentLabels'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import CopyErrorMenu from '@/prototypes/des1417/frame/CopyErrorMenu.vue'
import {
  COPY_ALL_ISSUES_LABEL,
  canCopyForAssistant,
  copyErrors,
} from '@/prototypes/des1417/frame/copyForAssistant'

import {
  buildAllErrorContext,
  buildGroupErrorContext,
} from './buildAgentErrorContext'
import { buildErrorReportForHandoff } from './buildErrorReportForHandoff'
import DeploymentBuildActions from './DeploymentBuildActions.vue'
import ErrorCardSection from './ErrorCardSection.vue'
import ErrorNodeCard from './ErrorNodeCard.vue'
import { useErrorsTabRequestStore } from './errorsTabRequestStore'
import { isExecutionItemListGroup } from './executionItemList'
import LocateNodeButton from './LocateNodeButton.vue'
import MissingNodeCard from './MissingNodeCard.vue'
import RunningBuildLink from './RunningBuildLink.vue'
import { selectionEmphasisClass } from './selectionEmphasis'
import type { ErrorGroup, ErrorGroupSeverity } from './types'
import { useBuildInstall } from './useBuildInstall'
import { useErrorGroups } from './useErrorGroups'
import type { SwapNodeGroup } from './useErrorGroups'
import { useRunningBuild } from './useRunningBuild'

interface ExecutionItemListEntry {
  key: string
  cardId: string
  nodeId: string
  label: string
  displayDetails?: string
}

interface ContextStrip {
  keypath: string
  count: number
  nodes: number
}

const { selectedItems = [] } = defineProps<{
  selectedItems?: readonly Positionable[]
}>()

const emit = defineEmits<{
  locateNode: [nodeId: string, executionIdMap?: Map<string, LGraphNode>]
  issueCount: [count: number]
}>()

/** Count-only `none` keys keep node-less errors from reading as "0 nodes". */
const SUMMARY_KEYPATHS = {
  error: {
    none: 'rightSidePanel.errorsSummary',
    single: 'rightSidePanel.errorNodeSummary',
    multiple: 'rightSidePanel.errorNodesSummary',
  },
  setup: {
    none: 'rightSidePanel.setupSummary',
    single: 'rightSidePanel.setupNodeSummary',
    multiple: 'rightSidePanel.setupNodesSummary',
  },
} as const

const SEVERITIES = [
  'error',
  'missing',
  'warning',
] as const satisfies readonly ErrorGroupSeverity[]

const SEVERITY_CHIP_CLASS = {
  error: {
    idle: 'border-border text-destructive',
    active: 'border-destructive/45 text-destructive',
  },
  missing: {
    idle: 'border-border text-warning',
    active: 'border-warning/50 text-warning',
  },
  warning: {
    idle: 'border-border text-warning',
    active: 'border-warning/50 text-warning',
  },
} as const

const { t } = useI18n()
const { copyToClipboard } = useCopyToClipboard()
const errorsTabRequestStore = useErrorsTabRequestStore()
const missingModelStore = useMissingModelStore()
const manager = useWorkflowErrorManager()
const { shouldShowManagerButtons, shouldShowInstallButton } =
  manager.useManagerState()
const { openManager } = manager
const { missingNodePacks } = manager.useMissingNodes()
const { isInstalling: isInstallingAll, installAllPacks: installAll } =
  manager.usePackInstall(() => missingNodePacks.value)
const { replaceGroup, replaceAllGroups } = useNodeReplacement()
const DEPRECATED_NODES_KEY = 'deprecated_nodes'
const { canAskAgent, askAgentAboutIssues } = useAskAgentPort()

const searchQuery = ref('')
const expandDetailsToken = ref(0)
const detailGroupKeys = ref<string[]>([])
const expandedExecutionItemDetailKeys = ref(new Set<string>())
const isSearching = computed(() => searchQuery.value.trim() !== '')

function getExecutionItemList(group: ErrorGroup): ExecutionItemListEntry[] {
  if (group.type !== 'execution') return []

  const items: ExecutionItemListEntry[] = []
  for (const card of group.cards) {
    if (!card.nodeId) continue
    for (let idx = 0; idx < card.errors.length; idx++) {
      const error = card.errors[idx]
      const label = error.displayItemLabel
      if (!label) continue
      items.push({
        key: `${card.id}:${idx}`,
        cardId: card.id,
        nodeId: card.nodeId,
        label,
        displayDetails: error.displayDetails,
      })
    }
  }
  return items.sort(compareExecutionItemListEntry)
}

function compareExecutionItemListEntry(
  a: ExecutionItemListEntry,
  b: ExecutionItemListEntry,
) {
  return (
    a.nodeId.localeCompare(b.nodeId, undefined, { numeric: true }) ||
    a.label.localeCompare(b.label)
  )
}

function isExecutionItemDetailExpanded(key: string) {
  return expandedExecutionItemDetailKeys.value.has(key)
}

function toggleExecutionItemDetail(key: string) {
  const nextKeys = new Set(expandedExecutionItemDetailKeys.value)
  if (nextKeys.has(key)) {
    nextKeys.delete(key)
  } else {
    nextKeys.add(key)
    useTelemetry()?.trackUiButtonClicked({
      button_id: 'error_tab_info_opened',
      element_group: 'errors_panel',
    })
  }
  expandedExecutionItemDetailKeys.value = nextKeys
}

function getExecutionItemDetailId(key: string) {
  return `execution-item-detail-${key}`
}

const {
  allErrorGroups,
  filteredGroups,
  collapseState,
  errorNodeCache,
  missingNodeCache,
  missingPackGroups,
  missingModelGroups,
  missingMediaGroups,
  swapNodeGroups,
  deprecatedNodeGroups,
  hasSelection,
  selectedNodeCount,
  selectedNodeTitle,
  selectionMatchedGroupKeys,
  selectionMatchedCardIds,
  selectionMatchedAssetNodeIds,
  selectionErrorCount,
  errorNodeCount,
} = useErrorGroups(searchQuery, () => selectedItems)

const hasNoResults = computed(
  () =>
    filteredGroups.value.length === 0 &&
    deprecatedNodeGroups.value.length === 0,
)

function countFilteredSeverity(severity: ErrorGroupSeverity): number {
  return filteredGroups.value
    .filter((group) => group.severity === severity)
    .reduce((sum, group) => sum + group.count, 0)
}
const errorCount = computed(() => countFilteredSeverity('error'))
const missingCount = computed(() => countFilteredSeverity('missing'))
const warningCount = computed(() => countFilteredSeverity('warning'))
const hasMixedSeverity = computed(
  () => errorCount.value > 0 && missingCount.value > 0,
)
const severityCountsStatus = computed(() =>
  [
    errorCount.value > 0 &&
      t('rightSidePanel.severityBlockingCount', { count: errorCount.value }),
    missingCount.value > 0 &&
      t('rightSidePanel.severitySetupCount', { count: missingCount.value }),
    warningCount.value > 0 &&
      t('rightSidePanel.severityWarningCount', warningCount.value),
  ]
    .filter(Boolean)
    .join(', '),
)

const BUILD_FIXABLE_TYPES: ReadonlySet<ErrorGroup['type']> = new Set([
  'missing_node',
  'missing_model',
])
const { bootDeployment, changeSinceBoot } = storeToRefs(
  useDeploymentPickStore(),
)
const bootDeploymentLabel = useBootDeploymentLabel()
const bootBuildName = useBootBuildName()
const runsOnDeployment = computed(() => isCloud && !!bootDeployment.value)
const buildDeployment = computed(() => {
  if (!runsOnDeployment.value || !bootDeployment.value) return undefined
  const buildFixes = filteredGroups.value.some((group) =>
    BUILD_FIXABLE_TYPES.has(group.type),
  )
  return buildFixes ? bootDeployment.value : undefined
})
const buildFixesAllSetup = computed(
  () =>
    buildDeployment.value !== undefined &&
    changeSinceBoot.value === null &&
    filteredGroups.value.every(
      (group) =>
        group.severity !== 'missing' || BUILD_FIXABLE_TYPES.has(group.type),
    ),
)

const { installsModelsInFrame } = useBuildInstall(
  missingPackGroups,
  missingModelGroups,
)

const customDeploymentSetup = isCloud ? useCustomDeploymentSetup() : null
const offersCustomDeployment = computed(
  () =>
    (customDeploymentSetup?.offered.value ?? false) &&
    filteredGroups.value.some((group) => group.type === 'missing_node'),
)
const runningFirstBuild = useRunningBuild(
  (build, followed) =>
    isCloud &&
    bootDeployment.value === null &&
    build.kind === 'new' &&
    !build.adopted &&
    (followed || build.deploymentId !== ''),
)
const firstBuild = computed(() =>
  filteredGroups.value.some((group) => group.type === 'missing_node')
    ? runningFirstBuild.value
    : null,
)
const showsCustomDeploymentActions = computed(
  () => offersCustomDeployment.value || firstBuild.value !== null,
)
const customDeploymentFixesAllSetup = computed(
  () =>
    offersCustomDeployment.value &&
    (customDeploymentSetup?.coversEveryMissingNode.value ?? false) &&
    allErrorGroups.value.every(
      (group) => group.severity !== 'missing' || group.type === 'missing_node',
    ),
)

const severityTotals = computed(() => {
  const totals: Record<ErrorGroupSeverity, number> = {
    error: 0,
    missing: 0,
    warning: 0,
  }
  for (const group of allErrorGroups.value) {
    totals[group.severity] += group.count
  }
  return totals
})

const severityFilter = ref<ErrorGroupSeverity | null>(null)
const hasMixedSeverityTotals = computed(
  () => Object.values(severityTotals.value).filter((n) => n > 0).length > 1,
)
const activeSeverityFilter = computed(() =>
  hasMixedSeverityTotals.value ? severityFilter.value : null,
)
const visibleGroups = computed(() => {
  const severity = activeSeverityFilter.value
  if (!severity) return filteredGroups.value
  return filteredGroups.value.filter((group) => group.severity === severity)
})

function toggleSeverityFilter(severity: ErrorGroupSeverity) {
  severityFilter.value = severityFilter.value === severity ? null : severity
}

/**
 * Dedupes the Set-valued computed (fresh reference per recompute) so the
 * watchers below only fire when the matched membership changes.
 */
const selectionEmphasisSignature = computed(() =>
  hasSelection.value
    ? [
        ...selectionMatchedGroupKeys.value,
        ...selectionMatchedCardIds.value,
        ...selectionMatchedAssetNodeIds.value,
      ]
        .sort()
        .join('\n')
    : '',
)

function executionIssueKeys(severity: ErrorGroupSeverity): string[] {
  return allErrorGroups.value.flatMap((group) =>
    group.type === 'execution' && group.severity === severity
      ? group.cards.flatMap((card) =>
          card.errors.map(
            (error, index) =>
              `${group.groupKey}|${card.id}|${error.message}#${index}`,
          ),
        )
      : [],
  )
}

const severityIssueKeys = computed<Record<ErrorGroupSeverity, Set<string>>>(
  () => ({
    error: new Set(executionIssueKeys('error')),
    warning: new Set(executionIssueKeys('warning')),
    missing: new Set([
      ...missingPackGroups.value.flatMap((pack) =>
        pack.nodeTypes.map(
          (nodeType) =>
            `pack|${pack.packId}|${typeof nodeType === 'string' ? nodeType : `${nodeType.type}|${nodeType.nodeId}`}`,
        ),
      ),
      ...swapNodeGroups.value.flatMap((swap) =>
        swap.nodeTypes.map(
          (nodeType) =>
            `swap|${swap.type}|${typeof nodeType === 'string' ? nodeType : nodeType.nodeId}`,
        ),
      ),
      ...missingModelGroups.value.flatMap((group) =>
        group.models.flatMap((model) =>
          model.referencingNodes.map(
            (ref) =>
              `model|${group.directory}|${model.name}|${ref.nodeId}|${ref.widgetName}`,
          ),
        ),
      ),
      ...missingMediaGroups.value.flatMap((group) =>
        group.items.flatMap((item) =>
          item.referencingNodes.map(
            (ref) =>
              `media|${group.mediaType}|${item.name}|${ref.nodeId}|${ref.widgetName}`,
          ),
        ),
      ),
    ]),
  }),
)

watch(severityIssueKeys, (next, prev) => {
  const active = severityFilter.value
  if (!active) return
  const hiddenGainedMember = SEVERITIES.some(
    (hidden) =>
      hidden !== active &&
      [...next[hidden]].some((key) => !prev[hidden].has(key)),
  )
  if (hiddenGainedMember || next[active].size === 0) {
    severityFilter.value = null
  }
})

watch(selectionEmphasisSignature, () => {
  const active = severityFilter.value
  if (!active) return
  const matchedKeys = selectionMatchedGroupKeys.value
  if (matchedKeys.size === 0) return
  const selectionHasHiddenSeverity = allErrorGroups.value.some(
    (group) => matchedKeys.has(group.groupKey) && group.severity !== active,
  )
  if (selectionHasHiddenSeverity) severityFilter.value = null
})

function setupDescription(): string {
  if (buildFixesAllSetup.value && installsModelsInFrame.value)
    return bootBuildName.value
      ? t(
          'rightSidePanel.addModelsToBuild',
          { build: bootBuildName.value },
          { escapeParameter: false },
        )
      : t(
          'rightSidePanel.addModelsToDeploymentBuild',
          { deployment: bootDeploymentLabel.value },
          { escapeParameter: false },
        )
  if (buildFixesAllSetup.value && bootBuildName.value)
    return t(
      'rightSidePanel.addToBuild',
      { build: bootBuildName.value },
      { escapeParameter: false },
    )
  if (buildFixesAllSetup.value)
    return t(
      'rightSidePanel.addToDeploymentBuild',
      { deployment: bootDeploymentLabel.value },
      { escapeParameter: false },
    )
  if (customDeploymentFixesAllSetup.value)
    return t('rightSidePanel.cloudLacksCustomNodes')
  return t('rightSidePanel.finishSetupBeforeRun')
}

const hero = computed(() => {
  if (hasMixedSeverity.value) {
    const total = errorCount.value + missingCount.value
    return {
      count: total,
      countClass: 'text-foreground',
      title: t('rightSidePanel.issuesDetected', total),
      description: t('rightSidePanel.resolveBeforeRun'),
    }
  }
  if (missingCount.value > 0) {
    return {
      count: missingCount.value,
      countClass: 'text-warning',
      title: t('rightSidePanel.setupRequired'),
      description: setupDescription(),
    }
  }
  if (errorCount.value === 0) {
    return {
      count: warningCount.value,
      countClass: 'text-warning',
      title: t('rightSidePanel.warningsDetected', warningCount.value),
      description: t('rightSidePanel.warningsFromRun'),
    }
  }
  return {
    count: errorCount.value,
    countClass: 'text-destructive',
    title: t('rightSidePanel.errorsDetected', errorCount.value),
    description: t('rightSidePanel.resolveErrorsBeforeRun'),
  }
})

function severityChipLabel(severity: ErrorGroupSeverity): string {
  switch (severity) {
    case 'error':
      return activeSeverityFilter.value === 'error'
        ? t('rightSidePanel.errorsFilterActive', errorCount.value)
        : t('rightSidePanel.errorsFilter', errorCount.value)
    case 'missing':
      return t('rightSidePanel.setupFilter', missingCount.value)
    case 'warning':
      return t('rightSidePanel.warningsFilter', warningCount.value)
  }
}

const severityChips = computed(() =>
  SEVERITIES.filter((severity) => severityTotals.value[severity] > 0).map(
    (severity) => ({
      severity,
      active: activeSeverityFilter.value === severity,
      label: severityChipLabel(severity),
    }),
  ),
)

const hasSelectionEmphasis = computed(
  () => hasSelection.value && selectionErrorCount.value > 0,
)
const selectionStripNodeLabel = computed(
  () => selectedNodeTitle.value ?? t('g.untitled'),
)

const workflowErrorCount = computed(() =>
  Object.values(severityTotals.value).reduce((sum, n) => sum + n, 0),
)
const workflowBlockingErrorCount = computed(() => severityTotals.value.error)
const hasErrorSeverity = computed(() => severityTotals.value.error > 0)

const strip = computed<ContextStrip>(() => {
  if (hasSelectionEmphasis.value) {
    return {
      keypath:
        selectedNodeCount.value === 1
          ? 'rightSidePanel.selectedNodeErrors'
          : 'rightSidePanel.selectedNodesErrors',
      nodes: selectedNodeCount.value,
      count: selectionErrorCount.value,
    }
  }
  if (hasMixedSeverityTotals.value) {
    return {
      keypath:
        errorNodeCount.value === 0
          ? 'rightSidePanel.errorsSummary'
          : 'rightSidePanel.nodesAffected',
      nodes: errorNodeCount.value,
      count:
        errorNodeCount.value === 0
          ? workflowBlockingErrorCount.value
          : errorNodeCount.value,
    }
  }
  const keypaths = hasErrorSeverity.value
    ? SUMMARY_KEYPATHS.error
    : SUMMARY_KEYPATHS.setup
  const nodeCountKey =
    errorNodeCount.value === 0
      ? 'none'
      : errorNodeCount.value === 1
        ? 'single'
        : 'multiple'

  return {
    keypath: keypaths[nodeCountKey],
    nodes: errorNodeCount.value,
    count: workflowErrorCount.value,
  }
})

function isCardInSelection(cardId: string): boolean {
  return selectionMatchedCardIds.value.has(cardId)
}

/**
 * Selection acts as emphasis, not a filter: expand the groups containing
 * the selected nodes' errors and collapse the rest. When the emphasis ends
 * (selection cleared or moved to a node without errors), re-expand all
 * groups so the tab reads as the workflow overview again.
 */
watch(
  selectionEmphasisSignature,
  (signature, previousSignature) => {
    if (!signature) {
      if (!previousSignature) return
      for (const groupKey of Object.keys(collapseState)) {
        setSectionCollapsed(groupKey, false)
      }
      return
    }
    const matchedKeys = selectionMatchedGroupKeys.value
    for (const group of allErrorGroups.value) {
      setSectionCollapsed(group.groupKey, !matchedKeys.has(group.groupKey))
    }
  },
  { immediate: true },
)

const showMissingModelHeaderRefresh = computed(
  () => !isCloud && missingModelGroups.value.length > 0,
)

function handleMissingModelRefresh() {
  if (missingModelStore.isRefreshingMissingModels) return

  void missingModelStore.refreshMissingModels()
}

const isAllCollapsed = computed({
  get() {
    return filteredGroups.value.every((g) => isSectionCollapsed(g.groupKey))
  },
  set(collapse: boolean) {
    for (const group of allErrorGroups.value) {
      setSectionCollapsed(group.groupKey, collapse)
    }
  },
})

function isSectionCollapsed(groupKey: string): boolean {
  // Defaults to expanded when not explicitly set by the user
  return collapseState[groupKey] ?? false
}

function setSectionCollapsed(groupKey: string, collapsed: boolean) {
  collapseState[groupKey] = collapsed
}

watch(
  () => errorsTabRequestStore.focusedNodeId,
  (graphNodeId) => {
    if (!graphNodeId) return
    const prefix = `${graphNodeId}:`
    for (const group of allErrorGroups.value) {
      if (group.type !== 'execution') continue

      const hasMatch = group.cards.some(
        (card) =>
          card.graphNodeId === graphNodeId ||
          (card.nodeId?.startsWith(prefix) ?? false),
      )
      setSectionCollapsed(group.groupKey, !hasMatch)
    }
    errorsTabRequestStore.clearFocusedNode()
  },
  { immediate: true },
)

function openClosedErrorDetails(groupKeys: readonly string[]) {
  searchQuery.value = ''
  severityFilter.value = null
  const keys = new Set(groupKeys)
  const nextKeys = new Set(expandedExecutionItemDetailKeys.value)
  for (const group of allErrorGroups.value) {
    if (!keys.has(group.groupKey)) continue
    if (isSectionCollapsed(group.groupKey)) {
      setSectionCollapsed(group.groupKey, false)
    }
    for (const item of getExecutionItemList(group)) {
      if (item.displayDetails) nextKeys.add(item.key)
    }
  }
  expandedExecutionItemDetailKeys.value = nextKeys
  detailGroupKeys.value = [...keys]
  expandDetailsToken.value += 1
}

watch(
  () => errorsTabRequestStore.detailsRequest,
  (request) => {
    if (!request) return
    openClosedErrorDetails(request)
    errorsTabRequestStore.clearDetailsRequest()
  },
  { immediate: true },
)

function handleLocateNode(nodeId: string) {
  emit('locateNode', nodeId, errorNodeCache.value)
}

function handleLocateMissingNode(nodeId: string) {
  emit('locateNode', nodeId, missingNodeCache.value)
}

function handleLocateAssetNode(nodeId: string) {
  emit('locateNode', nodeId)
}

function handleOpenManagerInfo(packId: string) {
  const isKnownToRegistry = missingNodePacks.value.some((p) => p.id === packId)
  if (isKnownToRegistry) {
    openManager({ initialTab: 'missing', initialPackId: packId })
  } else {
    openManager({ initialTab: 'all', initialPackId: packId })
  }
}

function handleReplaceGroup(group: SwapNodeGroup) {
  replaceGroup(group)
}

function handleReplaceAll() {
  replaceAllGroups(swapNodeGroups.value)
}

const missingGroupContext = computed(() => ({
  missingPackGroups: missingPackGroups.value,
  swapNodeGroups: swapNodeGroups.value,
  missingModelGroups: missingModelGroups.value,
  missingMediaGroups: missingMediaGroups.value,
}))

const askAgentLabel = computed(() => {
  const groups = filteredGroups.value
  const title = groups.length === 1 ? groups[0].displayTitle : hero.value.title
  return t('rightSidePanel.askAgentAbout', { title })
})

const allIssuesContext = computed(() =>
  buildAllErrorContext(allErrorGroups.value, missingGroupContext.value, {
    label: t('agent.errorContext.allLabel'),
  }),
)

watch(
  () => allIssuesContext.value.count,
  (count) => emit('issueCount', count),
  { immediate: true },
)

function cardsOf(groups: readonly ErrorGroup[]) {
  return groups.flatMap((group) =>
    group.type === 'execution' ? group.cards : [],
  )
}

function reportFor(groups: readonly ErrorGroup[]) {
  return { report: () => buildErrorReportForHandoff(cardsOf(groups)) }
}

function problemOf(group: ErrorGroup, nodeId: string) {
  return buildGroupErrorContext(
    group,
    missingGroupContext.value,
  ).problems.filter((problem) => problem.nodeId === nodeId)
}

function handleAskAgent() {
  const groups = filteredGroups.value
  if (groups.length === 0) return
  if (groups.length === 1) {
    askAgentAboutIssues(
      buildGroupErrorContext(groups[0], missingGroupContext.value),
      reportFor(groups),
    )
    return
  }
  askAgentAboutIssues(
    buildAllErrorContext(groups, missingGroupContext.value, {
      label: hero.value.title,
      scope: 'card',
    }),
    reportFor(groups),
  )
}

function askAboutAllIssues() {
  if (allIssuesContext.value.count === 0) return
  askAgentAboutIssues(allIssuesContext.value, reportFor(allErrorGroups.value))
}

defineExpose({ askAboutAllIssues })
</script>
