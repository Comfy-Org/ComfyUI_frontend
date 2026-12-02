<template>
  <section
    v-if="recents.length > 0"
    class="flex w-full flex-col gap-1"
    data-testid="blank-canvas-agent-recents"
  >
    <div class="flex items-center justify-between px-2 pb-1">
      <h2 :class="sectionLabelClass">{{ t('blankCanvasAgent.recents') }}</h2>
      <Button
        variant="muted-textonly"
        size="md"
        class="-mr-2 gap-1"
        data-testid="blank-canvas-agent-recents-see-all"
        @click="seeAll"
      >
        {{ t('blankCanvasAgent.seeAll') }}
        <i class="icon-[lucide--chevron-right] size-3.5" />
      </Button>
    </div>
    <ul class="m-0 flex list-none flex-col p-0">
      <li v-for="recent in recents" :key="recent.key">
        <BlankCanvasResultRow
          data-testid="blank-canvas-agent-recent"
          @select="open(recent)"
        >
          <template #leading>
            <i class="icon-[comfy--workflow]" />
          </template>
          <template #title>{{ recent.name }}</template>
          <template #trailing>{{ editedLabel(recent.editedAt) }}</template>
        </BlankCanvasResultRow>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useCommandStore } from '@/platform/keybindings/commandStore'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { formatEditedAgo } from './recentWorkflows'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'
import { useSavedWorkflows } from './useSavedWorkflows'

const sectionLabelClass =
  'm-0 text-xs font-normal tracking-wide text-muted-foreground uppercase'

const { t, locale } = useI18n()
const { recents } = useSavedWorkflows()
const workflowService = useWorkflowService()
const commandStore = useCommandStore()

function editedLabel(editedAt: number): string {
  const time = formatEditedAgo(editedAt, {
    now: Date.now(),
    justNow: t('blankCanvasAgent.justNow'),
    locale: locale.value
  })
  return t('blankCanvasAgent.editedAgo', { time })
}

async function open(recent: SavedWorkflowRow): Promise<void> {
  if (!recent.workflow) return
  await workflowService.openWorkflow(recent.workflow, { initiator: 'user' })
}

async function seeAll(): Promise<void> {
  await commandStore.execute('Workspace.ToggleSidebarTab.workflows')
}
</script>
