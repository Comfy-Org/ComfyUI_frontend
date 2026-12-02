<template>
  <section
    v-if="recents.length > 0"
    ref="sectionRef"
    :class="
      cn(
        'flex w-full flex-col gap-1',
        cards === 'large' && 'max-w-xl',
        rowsThatFit === 0 && 'invisible'
      )
    "
    data-testid="blank-canvas-agent-recents"
  >
    <div class="flex items-center justify-between px-2 pb-1">
      <h2 :class="sectionLabelClass">{{ t('blankCanvasAgent.recents') }}</h2>
      <div class="-mr-2 flex items-center">
        <BlankCanvasOpenFile
          v-if="openFile === 'button'"
          as="button"
          @open="emit('openFile', $event)"
        />
        <Button
          variant="muted-textonly"
          size="md"
          class="gap-1"
          data-testid="blank-canvas-agent-recents-see-all"
          @click="seeAll"
        >
          {{ t('blankCanvasAgent.seeAll') }}
          <i class="icon-[lucide--chevron-right] size-3.5" />
        </Button>
      </div>
    </div>
    <ul ref="listRef" class="m-0 flex list-none flex-col p-0">
      <li v-for="recent in shownRecents" :key="recent.key">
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
import { useElementBounding } from '@vueuse/core'
import { computed, useTemplateRef, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useCommandStore } from '@/platform/keybindings/commandStore'

import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'
import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { formatEditedAgo, recentRowsThatFit } from './recentWorkflows'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'
import { useSavedWorkflows } from './useSavedWorkflows'
import { usePrototypeStates } from './prototype/prototypeStates'

const ROW_HEIGHT_PX = 48
const BOTTOM_PADDING_PX = 32
// Compact cards moved the content up from a quarter to a sixth of the
// screen. The freed space centers the content; it does not add rows.
const COMPACT_RAISE_FRACTION = 1 / 4 - 1 / 6

const sectionLabelClass =
  'm-0 text-xs font-normal tracking-wide text-muted-foreground uppercase'

const { t, locale } = useI18n()
const { recents } = useSavedWorkflows()
const { cards, openFile } = usePrototypeStates()
const emit = defineEmits<{ openFile: [file: File] }>()
const shown = defineModel<boolean>('shown', { default: false })

const sectionRef = useTemplateRef<HTMLElement>('sectionRef')
const listRef = useTemplateRef<HTMLElement>('listRef')
const scrollArea = useElementBounding(() =>
  sectionRef.value?.closest<HTMLElement>('[data-blank-canvas-scroll]')
)
const startScreen = useElementBounding(() =>
  sectionRef.value?.closest<HTMLElement>('[data-testid=blank-canvas-agent]')
)
const list = useElementBounding(listRef)
const raise = computed(() =>
  cards.value === 'large'
    ? 0
    : startScreen.height.value * COMPACT_RAISE_FRACTION
)
const rowsThatFit = computed(() =>
  recentRowsThatFit({
    available:
      scrollArea.bottom.value -
      BOTTOM_PADDING_PX -
      list.top.value -
      raise.value,
    rowHeight: ROW_HEIGHT_PX,
    max: recents.value.length
  })
)
const shownRecents = computed(() => recents.value.slice(0, rowsThatFit.value))
watchEffect(() => {
  shown.value = shownRecents.value.length > 0
})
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
