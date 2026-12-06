<template>
  <div class="flex min-h-0 flex-col overflow-y-auto">
    <div
      v-if="results.recent.length"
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
      <StartScreenRecentResult
        v-for="row in results.recent"
        :key="row.key"
        :row
        :option-id="optionIdFor({ kind: 'recent', row })"
        :active="isActive({ kind: 'recent', row })"
        @hover="emit('highlight', { kind: 'recent', row })"
        @select="emit('pick', { kind: 'recent', row })"
      />
    </div>
    <div
      v-if="results.templates.length"
      role="group"
      :aria-labelledby="TEMPLATES_LABEL_ID"
      class="flex flex-col"
    >
      <div
        :id="TEMPLATES_LABEL_ID"
        :class="cn(MENU_GROUP_LABEL, 'pr-2 pb-1.5 pl-1.5', templatesLabelGap)"
      >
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
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import StartScreenRecentResult from './StartScreenRecentResult.vue'
import StartScreenTemplateResult from './StartScreenTemplateResult.vue'
import type {
  StartScreenResults,
  StartScreenTarget
} from './search/startScreenResults'
import { sameTarget } from './search/startScreenResults'
import { resultOptionId } from './startScreenIds'
import { MENU_GROUP_LABEL } from './startScreenStyles'

const {
  results,
  activeTarget,
  busyTemplateId = null
} = defineProps<{
  results: StartScreenResults
  activeTarget: StartScreenTarget | null
  busyTemplateId?: string | null
}>()

const emit = defineEmits<{
  pick: [target: StartScreenTarget]
  highlight: [target: StartScreenTarget]
}>()

const { t } = useI18n()

const RECENT_LABEL_ID = 'new-tab-start-results-recent'
const TEMPLATES_LABEL_ID = 'new-tab-start-results-templates'

function optionIdFor(target: StartScreenTarget): string {
  return resultOptionId(
    results.targets.findIndex((candidate) => sameTarget(candidate, target))
  )
}
const templatesLabelGap = computed(() =>
  results.recent.length ? 'pt-5' : 'pt-2'
)

function isActive(target: StartScreenTarget): boolean {
  return sameTarget(activeTarget, target)
}
</script>
