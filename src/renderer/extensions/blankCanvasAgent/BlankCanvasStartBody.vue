<template>
  <div
    class="relative z-2 min-h-0 flex-1 overflow-y-auto"
    data-blank-canvas-scroll
  >
    <div
      :class="
        cn(
          'pointer-events-auto mx-auto flex w-full max-w-3xl flex-col items-center gap-12 pt-8 pb-8',
          // Large is 32px wider than Compact, from less side padding.
          // B's column matches the search bar's max-w-xl; content-box keeps
          // the side padding outside it so the edges line up.
          versionB
            ? cn('box-content w-auto px-6', START_SCREEN_COLUMN)
            : large
              ? 'px-2'
              : 'px-6',
          // B: even 24px between the search bar and each section.
          versionB && 'gap-6 pt-6'
        )
      "
    >
      <BlankCanvasStartActions
        v-if="versionB && startList"
        :composing
        :show-ask
        @templates="emit('browseTemplates')"
        @open-file="emit('openFile', $event)"
        @add-node="emit('addNode')"
        @ask="emit('ask')"
      />
      <BlankCanvasResultRow
        v-if="versionB && !startList"
        :class="emptyRowBelow && 'order-last'"
        leading-class="border border-dashed border-border bg-transparent"
        data-testid="blank-canvas-start-from-scratch"
        @select="emit('startBlank')"
      >
        <template #leading>
          <i class="icon-[lucide--plus]" />
        </template>
        <template #title>{{
          t('blankCanvasAgent.startEmptyWorkflow')
        }}</template>
        <template #subtitle>
          {{ t('blankCanvasAgent.doubleClickHint') }}
        </template>
      </BlankCanvasResultRow>
      <BlankCanvasRecentList
        v-if="versionB"
        :limit="VERSION_B_RECENT_ROWS"
        :loading-template-id="loadingTemplateId"
        @open-saved="emit('openSaved', $event)"
        @open-template="emit('openTemplate', $event)"
        @browse-templates="emit('browseTemplates')"
      />
      <template v-else>
        <BlankCanvasTemplateRow
          :loading-template-id="loadingTemplateId"
          :file-dragging="fileDragging"
          :file-button-in-header="fileButtonInHeader"
          @open-file="emit('openFile', $event)"
          @open="emit('openTemplate', $event)"
          @start-blank="emit('startBlank')"
          @browse-all="emit('browseTemplates')"
        />
        <BlankCanvasRecents
          @update:shown="emit('recentsShown', $event)"
          @open-file="emit('openFile', $event)"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import BlankCanvasRecentList from './BlankCanvasRecentList.vue'
import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import BlankCanvasStartActions from './BlankCanvasStartActions.vue'
import BlankCanvasRecents from './BlankCanvasRecents.vue'
import BlankCanvasTemplateRow from './BlankCanvasTemplateRow.vue'
import { usePrototypeStates } from './prototype/prototypeStates'
import { START_SCREEN_COLUMN } from './startScreenColumn'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'

// Five rows keep the empty workflow row or the Start list on screen in a
// 1080-tall window; See all covers the rest.
const VERSION_B_RECENT_ROWS = 5

/** The scrolling part of the start screen: version A's templates and Recents, or version B's Recent list. */
const {
  versionB = false,
  large = false,
  loadingTemplateId = null,
  fileDragging = false,
  fileButtonInHeader = false,
  startList = false,
  composing = false,
  showAsk = true
} = defineProps<{
  versionB?: boolean
  large?: boolean
  loadingTemplateId?: string | null
  fileDragging?: boolean
  fileButtonInHeader?: boolean
  /** Version B's actions shown as a Start section above Recent. */
  startList?: boolean
  composing?: boolean
  showAsk?: boolean
}>()

const emit = defineEmits<{
  openSaved: [row: SavedWorkflowRow]
  openTemplate: [template: TemplateInfo]
  browseTemplates: []
  startBlank: []
  addNode: []
  openFile: [file: File]
  recentsShown: [shown: boolean]
  ask: []
}>()

const { t } = useI18n()
const { emptyRow } = usePrototypeStates()
const emptyRowBelow = computed(() => emptyRow.value === 'below')
</script>
