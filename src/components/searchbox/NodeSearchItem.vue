<template>
  <div
    class="option-container flex w-full items-center justify-between overflow-hidden px-2 py-0"
  >
    <div class="option-display-name flex flex-col font-semibold">
      <div>
        <span v-if="isBookmarked">
          <i class="pi pi-bookmark-fill mr-1 text-sm" />
        </span>
        <span>
          <HighlightedText
            :text="nodeDef.display_name"
            :query="currentQuery"
            highlight-class="-my-0.5 mx-0.5 rounded-sm bg-primary px-0.5 font-bold text-foreground"
          />
        </span>
        <span>&nbsp;</span>
        <Badge v-if="showIdName" severity="secondary">
          <span>
            <HighlightedText
              :text="nodeDef.name"
              :query="currentQuery"
              highlight-class="-my-0.5 mx-0.5 rounded-sm bg-primary px-0.5 font-bold text-foreground"
            />
          </span>
        </Badge>
      </div>
      <div
        v-if="showCategory"
        class="option-category truncate font-light text-muted-foreground"
      >
        {{ nodeDef.category.replaceAll('/', ' > ') }}
      </div>
    </div>
    <div class="option-badges">
      <Badge v-if="nodeDef.deprecated" severity="danger">
        {{ $t('g.deprecated') }}
      </Badge>
      <Badge
        v-if="supersededLabel"
        data-testid="superseded-badge"
        severity="warning"
        :title="supersededLabel.title"
      >
        {{ supersededLabel.text }}
        <span class="sr-only">{{ supersededLabel.title }}</span>
      </Badge>
      <Badge v-if="nodeDef.experimental" severity="primary">
        {{ $t('g.experimental') }}
      </Badge>
      <Badge v-if="nodeDef.dev_only" severity="info">
        {{ $t('g.devOnly') }}
      </Badge>
      <Badge v-if="showNodeFrequency && nodeFrequency > 0" severity="secondary">
        {{ formatNumberWithSuffix(nodeFrequency, { roundToInt: true }) }}
      </Badge>
      <Badge
        v-if="nodeDef.nodeSource.type !== NodeSourceType.Unknown"
        variant="chip"
        class="font-light"
      >
        {{ nodeDef.nodeSource.displayText }}
      </Badge>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import HighlightedText from '@comfyorg/design-system/common/HighlightedText'
import Badge from '@comfyorg/design-system/badge/Badge'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'
import { useNodeSupersededLabel } from '@/components/searchbox/useNodeSupersededLabel'
import { NodeSourceType } from '@/types/nodeSource'
import { formatNumberWithSuffix } from '@/utils/formatUtil'

const settingStore = useSettingStore()
const showCategory = computed(() =>
  settingStore.get('Comfy.NodeSearchBoxImpl.ShowCategory')
)
const showIdName = computed(() =>
  settingStore.get('Comfy.NodeSearchBoxImpl.ShowIdName')
)
const showNodeFrequency = computed(() =>
  settingStore.get('Comfy.NodeSearchBoxImpl.ShowNodeFrequency')
)
const nodeFrequencyStore = useNodeFrequencyStore()
const nodeFrequency = computed(() =>
  nodeFrequencyStore.getNodeFrequency(props.nodeDef)
)

const supersededLabel = useNodeSupersededLabel(() => props.nodeDef)

const nodeBookmarkStore = useNodeBookmarkStore()
const isBookmarked = computed(() =>
  nodeBookmarkStore.isBookmarked(props.nodeDef)
)

const props = defineProps<{
  nodeDef: ComfyNodeDefImpl
  currentQuery: string
}>()
</script>
