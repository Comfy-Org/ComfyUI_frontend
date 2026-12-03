<template>
  <div
    class="absolute inset-x-0 top-full z-10 mt-1.5 flex max-h-112 flex-col rounded-lg border border-border bg-popover p-1 text-left shadow-lg"
    role="region"
    :aria-label="t('newTabStart.results')"
    :aria-busy="isPending"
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
    <StartScreenResultSections
      v-else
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
        :active="sameTarget(activeTarget, AGENT)"
        :busy="isOpeningAgent"
        @hover="emit('highlight', AGENT)"
        @select="emit('pick', AGENT)"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import StartScreenAgentRow from './StartScreenAgentRow.vue'
import StartScreenResultSections from './StartScreenResultSections.vue'
import type {
  StartScreenResults,
  StartScreenTarget
} from './search/startScreenResults'
import { sameTarget } from './search/startScreenResults'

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
</script>
