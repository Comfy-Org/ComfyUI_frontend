<template>
  <div class="flex shrink-0 flex-col">
    <div
      v-if="divided"
      class="my-1 h-px shrink-0 bg-border"
      aria-hidden="true"
    />
    <BlankCanvasResultRow
      v-if="showSeeAll"
      plain
      :active="seeAllActive"
      follows-pointer
      data-testid="blank-canvas-agent-see-all"
      @hover="highlight({ kind: 'seeAll' })"
      @select="emit('browseAll')"
    >
      <template #leading>
        <i class="icon-[lucide--search]" />
      </template>
      <template #title>
        <span
          class="text-muted-foreground group-data-active/row:text-foreground"
        >
          {{ t('blankCanvasAgent.seeAllResults') }}
          <i
            class="icon-[lucide--chevron-right] size-3.5 align-middle"
            aria-hidden="true"
          />
        </span>
      </template>
    </BlankCanvasResultRow>
    <BlankCanvasAgentRow
      v-if="canAskAgent"
      :query
      :active="agentActive"
      :disabled="isOpeningAgent"
      follows-pointer
      @hover="highlight({ kind: 'agent' })"
      @ask="emit('ask')"
    />
  </div>
</template>

<script setup lang="ts">
import { HIGHLIGHT_TARGET } from './resultHighlight'
import { inject } from 'vue'
import { useI18n } from 'vue-i18n'

import BlankCanvasAgentRow from './BlankCanvasAgentRow.vue'
import BlankCanvasResultRow from './BlankCanvasResultRow.vue'

const {
  query,
  divided,
  canAskAgent,
  isOpeningAgent,
  showSeeAll = true,
  seeAllActive,
  agentActive
} = defineProps<{
  query: string
  divided: boolean
  canAskAgent: boolean
  isOpeningAgent: boolean
  showSeeAll?: boolean
  seeAllActive: boolean
  agentActive: boolean
}>()

const emit = defineEmits<{ browseAll: []; ask: [] }>()

const { t } = useI18n()
const highlight = inject(HIGHLIGHT_TARGET, () => {})
</script>
