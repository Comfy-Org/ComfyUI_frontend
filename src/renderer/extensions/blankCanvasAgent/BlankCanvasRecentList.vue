<template>
  <section
    class="flex w-full flex-col gap-1"
    data-testid="blank-canvas-agent-recent-list"
  >
    <div class="flex items-center justify-between px-2 pb-1">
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
        class="-mr-2 gap-1"
        data-testid="blank-canvas-agent-recent-list-see-all"
        @click="rows.length ? seeAllWorkflows() : emit('browseTemplates')"
      >
        {{ t('blankCanvasAgent.seeAll') }}
        <i class="icon-[lucide--chevron-right] size-3.5" />
      </Button>
    </div>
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
    <p
      class="m-0 pt-6 text-center text-xs text-muted-foreground"
      data-testid="blank-canvas-agent-double-click-hint"
    >
      {{ t('blankCanvasAgent.doubleClickHint') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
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
const POPULAR_ROWS = 5

const { loadingTemplateId = null } = defineProps<{
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{
  openSaved: [row: SavedWorkflowRow]
  openTemplate: [template: TemplateInfo]
  browseTemplates: []
}>()

const { t } = useI18n()

const sectionLabelClass = useSectionLabelClass()
const { saved } = useSavedWorkflows()
const rows = computed(() => saved.value.slice(0, LIST_ROWS))
const templatesStore = useWorkflowTemplatesStore()
const popular = computed(() =>
  resolveCuratedTemplates(templatesStore, POPULAR_ROWS)
)
const commandStore = useCommandStore()

async function seeAllWorkflows(): Promise<void> {
  await commandStore.execute('Workspace.ToggleSidebarTab.workflows')
}
</script>
