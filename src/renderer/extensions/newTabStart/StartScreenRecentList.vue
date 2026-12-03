<template>
  <section
    class="flex w-full flex-col gap-1"
    data-testid="new-tab-start-recent-list"
  >
    <div class="flex items-center justify-between px-2 pb-1">
      <h2 :class="SECTION_LABEL">
        {{
          rows.length
            ? t('newTabStart.recent')
            : t('newTabStart.popularTemplates')
        }}
      </h2>
      <Button
        variant="muted-textonly"
        size="md"
        class="-mr-2 gap-1"
        @click="rows.length ? emit('seeAllWorkflows') : emit('browseTemplates')"
      >
        {{ t('newTabStart.seeAll') }}
        <i class="icon-[lucide--chevron-right] size-3.5" />
      </Button>
    </div>
    <ul v-if="rows.length" class="m-0 flex list-none flex-col p-0">
      <li v-for="row in rows" :key="row.key">
        <StartScreenResultRow
          :show-enter="false"
          leading-class="bg-foreground/10"
          @select="emit('openRecent', row)"
        >
          <template #leading>
            <i class="icon-[comfy--workflow]" />
          </template>
          <template #title>{{ row.name }}</template>
          <template v-if="workflowFolder(row.path)" #subtitle>
            {{ workflowFolder(row.path) }}
          </template>
          <template #trailing>{{ recentLabel(row) }}</template>
        </StartScreenResultRow>
      </li>
    </ul>
    <!-- First-time users: popular templates in place of Recent. -->
    <div v-else class="flex flex-col">
      <StartScreenTemplateResult
        v-for="template in popular"
        :key="template.name"
        :template
        :loading="busyTemplateId === template.name"
        @select="emit('openTemplate', template)"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import StartScreenResultRow from './StartScreenResultRow.vue'
import StartScreenTemplateResult from './StartScreenTemplateResult.vue'
import { recentLabel } from './recentLabel'
import { workflowFolder } from './search/recentWorkflows'
import type { RecentRow } from './search/useRecentWorkflows'
import { SECTION_LABEL } from './startScreenStyles'

const RECENT_ROWS = 10

/** The start screen's body: Recent, or popular templates for a first-time user. */
const {
  recent,
  popular,
  busyTemplateId = null
} = defineProps<{
  recent: readonly RecentRow[]
  popular: readonly TemplateInfo[]
  busyTemplateId?: string | null
}>()

const emit = defineEmits<{
  openRecent: [row: RecentRow]
  openTemplate: [template: TemplateInfo]
  seeAllWorkflows: []
  browseTemplates: []
}>()

const { t } = useI18n()
const rows = computed(() => recent.slice(0, RECENT_ROWS))
</script>
