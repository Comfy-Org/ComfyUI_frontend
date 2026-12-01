<template>
  <section
    v-if="recents.length > 0"
    class="flex w-full flex-col gap-1"
    data-testid="blank-canvas-agent-recents"
  >
    <div class="flex items-center justify-between px-2 pb-1">
      <h2 :class="sectionLabelClass">{{ t('blankCanvasAgent.recents') }}</h2>
      <Button
        variant="link"
        size="link"
        class="text-xs"
        data-testid="blank-canvas-agent-recents-see-all"
        @click="seeAll"
      >
        {{ t('blankCanvasAgent.seeAll') }}
        <i class="icon-[lucide--chevron-right] size-3.5" />
      </Button>
    </div>
    <ul class="m-0 flex list-none flex-col p-0">
      <li v-for="recent in recents" :key="recent.key">
        <Button
          variant="textonly"
          size="unset"
          class="h-auto w-full justify-start gap-3 rounded-lg p-2 text-left font-normal hover:bg-secondary/50"
          data-testid="blank-canvas-agent-recent"
          @click="open(recent)"
        >
          <span
            class="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary"
            aria-hidden="true"
          >
            <i class="icon-[comfy--workflow] text-muted-foreground" />
          </span>
          <span class="min-w-0 flex-1 truncate text-sm text-foreground">
            {{ recent.name }}
          </span>
          <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
            {{ editedLabel(recent.editedAt) }}
          </span>
        </Button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useCommandStore } from '@/platform/keybindings/commandStore'

import { formatEditedAgo } from './recentWorkflows'
import type { RecentRow } from './useBlankCanvasRecents'
import { useBlankCanvasRecents } from './useBlankCanvasRecents'

/** DES-1383: the user's recently edited workflows, under the Templates row. */
const sectionLabelClass =
  'm-0 text-xs font-normal tracking-wide text-muted-foreground uppercase'

const { t, locale } = useI18n()
const { recents } = useBlankCanvasRecents()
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

async function open(recent: RecentRow): Promise<void> {
  if (!recent.workflow) return
  await workflowService.openWorkflow(recent.workflow, { initiator: 'user' })
}

async function seeAll(): Promise<void> {
  await commandStore.execute('Workspace.ToggleSidebarTab.workflows')
}
</script>
