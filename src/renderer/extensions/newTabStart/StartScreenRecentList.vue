<template>
  <section
    class="flex min-h-0 w-full flex-col"
    data-testid="new-tab-start-recent-list"
  >
    <div class="flex shrink-0 items-center justify-between pr-2 pb-1.5 pl-1.5">
      <h2 :class="SECTION_LABEL">
        {{
          rows.length
            ? t('newTabStart.recent')
            : t('newTabStart.popularTemplates')
        }}
      </h2>
      <Button
        v-if="rows.length"
        variant="muted-textonly"
        size="md"
        :class="cn('-my-1.5 -mr-2 gap-1', START_SCREEN_INTERACTIVE)"
        @click="emit('seeAllWorkflows')"
      >
        {{ t('newTabStart.seeAll') }}
        <i class="icon-[lucide--chevron-right] size-3.5" aria-hidden="true" />
      </Button>
    </div>
    <div
      ref="scrollerRef"
      :class="
        cn(
          'flex scrollbar-custom min-h-0 flex-col',
          START_SCREEN_INTERACTIVE,
          !arrivedState.top && 'mask-t-from-90%',
          !arrivedState.bottom && 'mask-b-from-90%'
        )
      "
      data-testid="new-tab-start-recent-scroller"
    >
      <ul v-if="rows.length" class="m-0 flex list-none flex-col p-0">
        <li v-for="row in rows" :key="row.key">
          <StartScreenResultRow
            :show-enter="false"
            leading-class="bg-secondary"
            @select="emit('openRecent', row)"
          >
            <template #leading>
              <i class="icon-[comfy--workflow]" aria-hidden="true" />
            </template>
            <template #title>{{ row.name }}</template>
            <template v-if="workflowFolder(row.path)" #subtitle>
              {{ workflowFolder(row.path) }}
            </template>
            <template #trailing>{{ recentLabel(row) }}</template>
          </StartScreenResultRow>
        </li>
      </ul>
      <ul v-else class="m-0 flex list-none flex-col p-0">
        <li v-for="template in popular" :key="template.name">
          <StartScreenTemplateResult
            :template
            :loading="busyTemplateId === template.name"
            @select="emit('openTemplate', template)"
          />
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useResizeObserver, useScroll } from '@vueuse/core'
import { computed, nextTick, onMounted, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import StartScreenResultRow from './StartScreenResultRow.vue'
import StartScreenTemplateResult from './StartScreenTemplateResult.vue'
import { recentLabel } from './recentLabel'
import { workflowFolder } from './search/recentWorkflows'
import type { RecentRow } from './search/useRecentWorkflows'
import { SECTION_LABEL, START_SCREEN_INTERACTIVE } from './startScreenStyles'

const RECENT_ROWS = 15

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
}>()

const { t } = useI18n()
const rows = computed(() => recent.slice(0, RECENT_ROWS))

const scrollerRef = useTemplateRef<HTMLElement>('scrollerRef')
const { arrivedState, measure } = useScroll(scrollerRef)
useResizeObserver(scrollerRef, () => measure())
watch([rows, () => popular], () => void nextTick(measure))
onMounted(measure)
</script>
