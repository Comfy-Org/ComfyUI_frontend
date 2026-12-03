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

    <div v-else class="flex min-h-0 flex-col overflow-y-auto">
      <p
        v-if="!hasRows"
        role="status"
        :class="cn(SECTION_LABEL, 'px-2 pt-2 pb-1')"
      >
        {{ t('newTabStart.noMatches') }}
      </p>
      <section v-if="results.recent.length" class="flex flex-col">
        <h2 :class="cn(SECTION_LABEL, 'px-2 pt-2 pb-1')">
          {{ t('newTabStart.recent') }}
        </h2>
        <StartScreenRecentResult
          v-for="row in results.recent"
          :key="row.key"
          :row
          :active="isActive({ kind: 'recent', row })"
          @hover="emit('highlight', { kind: 'recent', row })"
          @select="emit('pick', { kind: 'recent', row })"
        />
      </section>
      <section v-if="results.templates.length" class="flex flex-col">
        <h2 :class="cn(SECTION_LABEL, 'px-2 pb-1', templatesLabelGap)">
          {{ t('newTabStart.templates') }}
        </h2>
        <StartScreenTemplateResult
          v-for="template in results.templates"
          :key="template.name"
          :template
          :active="isActive({ kind: 'template', template })"
          :loading="busyTemplateId === template.name"
          @hover="emit('highlight', { kind: 'template', template })"
          @select="emit('pick', { kind: 'template', template })"
        />
      </section>
    </div>

    <template v-if="!isPending && canAskAgent">
      <div class="my-1 h-px shrink-0 bg-border" aria-hidden="true" />
      <StartScreenAgentRow
        :query
        :active="isActive({ kind: 'agent' })"
        :busy="isOpeningAgent"
        @hover="emit('highlight', { kind: 'agent' })"
        @select="emit('pick', { kind: 'agent' })"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import StartScreenAgentRow from './StartScreenAgentRow.vue'
import StartScreenRecentResult from './StartScreenRecentResult.vue'
import StartScreenTemplateResult from './StartScreenTemplateResult.vue'
import { SECTION_LABEL } from './startScreenStyles'
import type {
  StartScreenResults,
  StartScreenTarget
} from './search/startScreenResults'
import { sameTarget } from './search/startScreenResults'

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

const templatesLabelGap = computed(() =>
  results.recent.length ? 'pt-5' : 'pt-2'
)

function isActive(target: StartScreenTarget): boolean {
  return sameTarget(activeTarget, target)
}
</script>
