<template>
  <div class="flex min-h-0 flex-col overflow-y-auto">
    <p
      v-if="!hasRows"
      role="status"
      :class="cn(SECTION_LABEL, 'pt-2 pr-2 pb-1 pl-1.5')"
    >
      {{ t('newTabStart.noMatches') }}
    </p>
    <section v-if="results.recent.length" class="flex flex-col">
      <h2 :class="cn(MENU_GROUP_LABEL, 'pt-2 pr-2 pb-1.5 pl-1.5')">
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
      <h2
        :class="cn(MENU_GROUP_LABEL, 'pr-2 pb-1.5 pl-1.5', templatesLabelGap)"
      >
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
import { MENU_GROUP_LABEL, SECTION_LABEL } from './startScreenStyles'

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
