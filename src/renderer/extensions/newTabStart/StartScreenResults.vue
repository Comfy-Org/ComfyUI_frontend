<template>
  <div
    class="absolute inset-x-0 top-full z-10 mt-1.5 flex max-h-112 flex-col rounded-lg border border-border bg-popover p-1 text-left shadow-lg"
    data-testid="new-tab-start-results"
    @mousedown.prevent
  >
    <p
      v-if="isPending"
      role="status"
      class="m-0 flex items-center gap-3 px-2 py-2 text-sm text-muted-foreground"
    >
      <i class="icon-[lucide--loader-circle] animate-spin" aria-hidden="true" />
      {{ t('newTabStart.finding') }}
    </p>
    <p
      v-else-if="!hasRows"
      :class="cn(SECTION_LABEL, 'm-0 pt-2 pr-2 pb-1 pl-1.5')"
    >
      {{ t('newTabStart.noMatches') }}
    </p>
    <div
      :id="RESULTS_LISTBOX_ID"
      role="listbox"
      :aria-label="t('newTabStart.results')"
      :aria-busy="isPending"
      class="flex min-h-0 flex-col"
    >
      <StartScreenResultSections
        v-if="!isPending"
        :results
        :active-target
        :busy-template-id
        @pick="emit('pick', $event)"
        @highlight="emit('highlight', $event)"
      />
      <template v-if="!isPending && canAskAgent">
        <div class="my-1 h-px shrink-0 bg-border" aria-hidden="true" />
        <StartScreenAgentRow
          :query
          :option-id="resultOptionId(results.targets.length - 1)"
          :active="sameTarget(activeTarget, AGENT)"
          :busy="isOpeningAgent"
          @hover="emit('highlight', AGENT)"
          @select="emit('pick', AGENT)"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import StartScreenAgentRow from './StartScreenAgentRow.vue'
import StartScreenResultSections from './StartScreenResultSections.vue'
import type {
  StartScreenResults,
  StartScreenTarget
} from './search/startScreenResults'
import { sameTarget } from './search/startScreenResults'
import { RESULTS_LISTBOX_ID, resultOptionId } from './startScreenIds'
import { SECTION_LABEL } from './startScreenStyles'

const AGENT: StartScreenTarget = { kind: 'agent' }

const {
  query,
  results,
  activeTarget,
  isPending = false,
  canAskAgent = false,
  isOpeningAgent = false,
  busyTemplateId = null
} = defineProps<{
  query: string
  results: StartScreenResults
  activeTarget: StartScreenTarget | null
  isPending?: boolean
  canAskAgent?: boolean
  isOpeningAgent?: boolean
  busyTemplateId?: string | null
}>()

const emit = defineEmits<{
  pick: [target: StartScreenTarget]
  highlight: [target: StartScreenTarget]
}>()

const { t } = useI18n()

const hasRows = computed(
  () => results.recent.length > 0 || results.templates.length > 0
)
</script>
