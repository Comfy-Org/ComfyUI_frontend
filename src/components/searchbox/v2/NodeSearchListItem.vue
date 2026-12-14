<template>
  <div
    class="option-container flex w-full items-center justify-between overflow-hidden"
  >
    <div class="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden">
      <!-- Row 1: Name (left) + badges (right) -->
      <div class="flex items-center gap-2 text-sm">
        <span
          v-if="isBookmarked && !hideBookmarkIcon"
          role="img"
          :aria-label="$t('g.bookmarked')"
        >
          <i aria-hidden="true" class="pi pi-bookmark-fill mr-1 text-sm" />
        </span>
        <span class="truncate">
          <HighlightedText :text="nodeDef.display_name" :query="currentQuery" />
        </span>
        <Badge
          v-if="supersededLabel"
          data-testid="superseded-badge"
          variant="square"
          severity="warning"
          :title="supersededLabel.title"
        >
          {{ supersededLabel.text }}
          <span class="sr-only">{{ supersededLabel.title }}</span>
        </Badge>
        <Badge
          v-if="showIdName"
          data-testid="node-id-badge"
          variant="square"
          severity="secondary"
          class="text-muted-foreground"
        >
          <HighlightedText :text="nodeDef.name" :query="currentQuery" />
        </Badge>

        <template v-if="showDescription">
          <div class="flex-1" />
          <div class="flex shrink-0 items-center gap-1">
            <span v-if="showSourceBadge && isCore" :class="badgePillClass">
              <span class="truncate text-2xs">{{ $t('g.comfy') }}</span>
            </span>
            <span
              v-else-if="
                showSourceBadge &&
                nodeDef.nodeSource.type !== NodeSourceType.Unknown
              "
              :class="badgePillClass"
            >
              <span class="truncate text-2xs">
                {{ nodeDef.nodeSource.displayText }}
              </span>
            </span>

            <span v-if="isEssential" :class="badgePillClass">
              <span class="truncate text-2xs">{{ $t('g.essentials') }}</span>
            </span>

            <span
              v-if="nodeDef.api_node && providerName"
              :class="badgePillClass"
            >
              <i
                aria-hidden="true"
                class="icon-[lucide--coins] size-3 text-credit"
              />
              <i
                aria-hidden="true"
                :class="cn(getProviderIcon(providerName), 'size-3')"
              />
            </span>
          </div>
        </template>
        <template v-else>
          <NodePricingBadge :node-def="nodeDef" />
          <NodeProviderBadge v-if="nodeDef.api_node" :node-def="nodeDef" />
        </template>
      </div>

      <div
        v-if="showDescription"
        class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
      >
        <span v-if="showCategory" class="max-w-2/5 shrink-0 truncate">
          {{ nodeDef.category.replaceAll('/', ' / ') }}
        </span>
        <span
          v-if="nodeDef.description && showCategory"
          class="h-3 w-px shrink-0 bg-border"
        />
        <TextTicker v-if="nodeDef.description" class="min-w-0 flex-1">
          {{ nodeDef.description }}
        </TextTicker>
      </div>
    </div>
    <div
      v-if="!showDescription"
      class="flex items-center gap-1 text-xs text-muted-foreground"
    >
      <Badge
        v-if="nodeDef.deprecated"
        variant="square"
        class="bg-destructive/20 text-destructive"
      >
        {{ $t('g.deprecated') }}
      </Badge>
      <Badge v-if="nodeDef.experimental" variant="square" severity="info">
        {{ $t('g.experimental') }}
      </Badge>
      <span
        v-if="nodeDef.dev_only"
        class="rounded-sm bg-cyan-500/20 px-1.5 py-0.5 text-cyan-400"
      >
        {{ $t('g.devOnly') }}
      </span>
      <span
        v-if="showNodeFrequency && nodeFrequency > 0"
        data-testid="frequency-badge"
        class="rounded-sm bg-secondary px-1.5 py-0.5"
      >
        {{ formatNumberWithSuffix(nodeFrequency, { roundToInt: true }) }}
      </span>
      <span
        v-if="nodeDef.nodeSource.type !== NodeSourceType.Unknown"
        class="rounded-sm bg-secondary px-2 py-0.5 text-sm"
      >
        {{ nodeDef.nodeSource.displayText }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'
import { computed } from 'vue'

import TextTicker from '@comfyorg/design-system/common/TextTicker'
import NodePricingBadge from '@/components/node/NodePricingBadge.vue'
import NodeProviderBadge from '@/components/node/NodeProviderBadge.vue'
import HighlightedText from '@comfyorg/design-system/common/HighlightedText'
import { NODE_TO_ESSENTIALS_CATEGORY } from '@/constants/essentialsNodes'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'
import { useNodeSupersededLabel } from '@/components/searchbox/useNodeSupersededLabel'
import { CORE_NODE_MODULES, NodeSourceType } from '@/types/nodeSource'
import { getProviderIcon, getProviderName } from '@/utils/categoryUtil'
import { formatNumberWithSuffix } from '@/utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'

const {
  nodeDef,
  currentQuery,
  showDescription = false,
  showSourceBadge = false,
  hideBookmarkIcon = false
} = defineProps<{
  nodeDef: ComfyNodeDefImpl
  currentQuery: string
  showDescription?: boolean
  showSourceBadge?: boolean
  hideBookmarkIcon?: boolean
}>()

const badgePillClass =
  'flex h-[18px] max-w-28 shrink-0 items-center justify-center gap-1 rounded-full bg-accent/80 px-2'

const settingStore = useSettingStore()
const showCategory = computed(() =>
  settingStore.get('Comfy.NodeSearchBoxImpl.ShowCategory')
)
const showIdName = computed(
  () =>
    settingStore.get('Comfy.NodeSearchBoxImpl.ShowIdName') &&
    nodeDef.nodeSource.type !== NodeSourceType.Blueprint
)
const showNodeFrequency = computed(() =>
  settingStore.get('Comfy.NodeSearchBoxImpl.ShowNodeFrequency')
)
const nodeFrequencyStore = useNodeFrequencyStore()
const nodeFrequency = computed(() =>
  nodeFrequencyStore.getNodeFrequency(nodeDef)
)

const supersededLabel = useNodeSupersededLabel(() => nodeDef)

const nodeBookmarkStore = useNodeBookmarkStore()
const isBookmarked = computed(() => nodeBookmarkStore.isBookmarked(nodeDef))
const providerName = computed(() => getProviderName(nodeDef.category))
const isCore = computed(() =>
  CORE_NODE_MODULES.includes(nodeDef.python_module.split('.')[0])
)
const isEssential = computed(() => !!NODE_TO_ESSENTIALS_CATEGORY[nodeDef.name])
</script>
