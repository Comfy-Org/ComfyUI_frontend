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
      <div v-if="showRows" class="flex min-h-0 flex-col overflow-y-auto">
        <div
          v-if="hasRecent"
          role="group"
          :aria-labelledby="RECENT_LABEL_ID"
          class="flex flex-col"
        >
          <div
            :id="RECENT_LABEL_ID"
            :class="cn(MENU_GROUP_LABEL, 'pt-2 pr-2 pb-1.5 pl-1.5')"
          >
            {{ t('newTabStart.recent') }}
          </div>
          <StartScreenResultRow
            v-for="row in results.recent"
            :key="row.key"
            :option-id="optionIdFor({ kind: 'recent', row })"
            :active="isActive({ kind: 'recent', row })"
            :data-testid="`new-tab-start-recent-${row.name}`"
            leading-class="bg-secondary"
            @hover="emit('highlight', { kind: 'recent', row })"
            @select="emit('pick', { kind: 'recent', row })"
          >
            <template #leading>
              <i class="icon-[comfy--workflow]" />
            </template>
            <template #title>{{ row.name }}</template>
            <template #subtitle>{{ recentLabel(row) }}</template>
          </StartScreenResultRow>
        </div>
        <div
          v-if="hasTemplates"
          role="group"
          :aria-labelledby="TEMPLATES_LABEL_ID"
          class="flex flex-col"
        >
          <div :id="TEMPLATES_LABEL_ID" :class="templatesHeadingClass">
            {{ t('newTabStart.templates') }}
          </div>
          <StartScreenTemplateResult
            v-for="template in results.templates"
            :key="template.name"
            :template
            :option-id="optionIdFor({ kind: 'template', template })"
            :active="isActive({ kind: 'template', template })"
            :loading="busyTemplateId === template.name"
            @hover="emit('highlight', { kind: 'template', template })"
            @select="emit('pick', { kind: 'template', template })"
          />
        </div>
      </div>
      <template v-if="showAgentRow">
        <div class="my-1 h-px shrink-0 bg-border" aria-hidden="true" />
        <StartScreenResultRow
          plain
          :option-id="resultOptionId(results.targets.length - 1)"
          :active="isActive(AGENT)"
          :busy="isOpeningAgent"
          data-testid="new-tab-start-ask-agent-row"
          @hover="emit('highlight', AGENT)"
          @select="emit('pick', AGENT)"
        >
          <template #leading>
            <i class="icon-[lucide--astroid]" />
          </template>
          <template #title>
            <i18n-t
              keypath="newTabStart.askTheAgentAbout"
              tag="span"
              class="text-muted-foreground group-data-active/row:text-foreground"
            >
              <template #query>
                <span class="text-foreground">{{ query }}</span>
              </template>
            </i18n-t>
          </template>
        </StartScreenResultRow>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import StartScreenResultRow from './StartScreenResultRow.vue'
import StartScreenTemplateResult from './StartScreenTemplateResult.vue'
import { recentLabel } from './search/recentWorkflows'
import type {
  StartScreenResults,
  StartScreenTarget,
} from './search/startScreenResults'
import { sameTarget } from './search/startScreenResults'
import {
  RESULTS_LISTBOX_ID,
  SECTION_LABEL,
  resultOptionId,
} from './startScreenShared'

const MENU_GROUP_LABEL = 'm-0 text-xs font-normal text-muted-foreground'

const AGENT: StartScreenTarget = { kind: 'agent' }
const RECENT_LABEL_ID = 'new-tab-start-results-recent'
const TEMPLATES_LABEL_ID = 'new-tab-start-results-templates'

const {
  query,
  results,
  activeTarget,
  isPending = false,
  canAskAgent = false,
  isOpeningAgent = false,
  busyTemplateId = null,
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

const hasRecent = computed(() => results.recent.length > 0)
const hasTemplates = computed(() => results.templates.length > 0)
const hasRows = computed(() => hasRecent.value || hasTemplates.value)
const showRows = computed(() => !isPending && hasRows.value)
const showAgentRow = computed(() => !isPending && canAskAgent)
const templatesHeadingClass = computed(() =>
  cn(MENU_GROUP_LABEL, 'pr-2 pb-1.5 pl-1.5', hasRecent.value ? 'pt-5' : 'pt-2'),
)

function optionIdFor(target: StartScreenTarget): string {
  return resultOptionId(
    results.targets.findIndex((candidate) => sameTarget(candidate, target)),
  )
}

function isActive(target: StartScreenTarget): boolean {
  return sameTarget(activeTarget, target)
}
</script>
