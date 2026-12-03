<template>
  <section
    :class="cn('flex w-full flex-col', scrolls && 'min-h-0')"
    data-testid="blank-canvas-agent-recent-list"
  >
    <!-- The label starts on the thumbnails' left edge (the rows' pl-1.5) and
         sits 8px above the first row; See all overlaps the line, and the padding below clears it of the row's highlight. -->
    <div class="flex items-center justify-between pr-2 pb-1.5 pl-1.5">
      <h2 :class="sectionLabelClass">
        {{
          rows.length
            ? t('blankCanvasAgent.recent')
            : t('blankCanvasAgent.popularTemplates')
        }}
      </h2>
      <Button
        variant="muted-textonly"
        size="md"
        class="-my-1.5 -mr-2 gap-1"
        data-testid="blank-canvas-agent-recent-list-see-all"
        @click="rows.length ? seeAllWorkflows() : emit('browseTemplates')"
      >
        {{ t('blankCanvasAgent.seeAll') }}
        <i class="icon-[lucide--chevron-right] size-3.5" />
      </Button>
    </div>
    <!-- With scrolls, the rows scroll under a fixed header and fade at an
         edge while more rows are past it. -->
    <div
      ref="scrollerRef"
      :class="
        cn(
          'flex min-h-0 flex-col',
          scrolls && 'scrollbar-custom',
          scrolls && !arrivedState.top && 'mask-t-from-90%',
          scrolls && !arrivedState.bottom && 'mask-b-from-90%'
        )
      "
      data-testid="blank-canvas-agent-recent-list-scroller"
    >
      <ul v-if="rows.length" class="m-0 flex list-none flex-col p-0">
        <li v-for="row in rows" :key="row.key">
          <BlankCanvasResultRow
            data-testid="blank-canvas-agent-recent-list-row"
            @select="emit('openSaved', row)"
          >
            <template #leading>
              <i class="icon-[comfy--workflow]" />
            </template>
            <template #title>{{ row.name }}</template>
            <template v-if="workflowFolder(row.path)" #subtitle>
              {{ workflowFolder(row.path) }}
            </template>
            <template #trailing>{{ recentLabel(row) }}</template>
          </BlankCanvasResultRow>
        </li>
      </ul>
      <!-- First-time users: a few starting points so the page is not empty. -->
      <div v-else class="flex flex-col">
        <BlankCanvasTemplateResult
          v-for="template in popular"
          :key="template.name"
          :template
          :loading="loadingTemplateId === template.name"
          @select="emit('openTemplate', template)"
        />
      </div>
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
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import BlankCanvasTemplateResult from './BlankCanvasTemplateResult.vue'
import { recentLabel } from './recentLabel'
import { workflowFolder } from './recentWorkflows'
import { useSectionLabelClass } from './sectionLabel'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'
import { useSavedWorkflows } from './useSavedWorkflows'

const LIST_ROWS = 10

const {
  loadingTemplateId = null,
  limit = LIST_ROWS,
  scrolls = false
} = defineProps<{
  loadingTemplateId?: string | null
  /** How many recent workflows or popular templates to list. */
  limit?: number
  /** The rows scroll inside the space left, under a fixed header. */
  scrolls?: boolean
}>()

const emit = defineEmits<{
  openSaved: [row: SavedWorkflowRow]
  openTemplate: [template: TemplateInfo]
  browseTemplates: []
}>()

const { t } = useI18n()

const sectionLabelClass = useSectionLabelClass()
const { saved } = useSavedWorkflows()
const rows = computed(() => saved.value.slice(0, limit))
const templatesStore = useWorkflowTemplatesStore()
const popular = computed(() => resolveCuratedTemplates(templatesStore, limit))

// The fades follow whether more rows are past an edge; measure again when
// the list or its height changes, since neither scrolls the list.
const scrollerRef = useTemplateRef<HTMLElement>('scrollerRef')
const { arrivedState, measure } = useScroll(scrollerRef)
useResizeObserver(scrollerRef, () => measure())
watch([rows, popular], () => void nextTick(measure))
onMounted(measure)
const commandStore = useCommandStore()

async function seeAllWorkflows(): Promise<void> {
  await commandStore.execute('Workspace.ToggleSidebarTab.workflows')
}
</script>
