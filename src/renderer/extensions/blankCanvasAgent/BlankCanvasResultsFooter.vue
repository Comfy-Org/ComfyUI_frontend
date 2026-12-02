<template>
  <div
    :class="
      cn(
        'flex shrink-0 flex-col',
        divided && 'mt-3 border-t border-border pt-1'
      )
    "
  >
    <BlankCanvasResultRow
      plain
      :active="seeAllActive"
      data-testid="blank-canvas-agent-see-all"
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
      @ask="emit('ask')"
    />
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import BlankCanvasAgentRow from './BlankCanvasAgentRow.vue'
import BlankCanvasResultRow from './BlankCanvasResultRow.vue'

const {
  query,
  divided,
  canAskAgent,
  isOpeningAgent,
  seeAllActive,
  agentActive
} = defineProps<{
  query: string
  divided: boolean
  canAskAgent: boolean
  isOpeningAgent: boolean
  seeAllActive: boolean
  agentActive: boolean
}>()

const emit = defineEmits<{ browseAll: []; ask: [] }>()

const { t } = useI18n()
</script>
