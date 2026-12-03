<template>
  <div :class="outerClass" data-blank-canvas-scroll>
    <div :class="columnClass">
      <BlankCanvasStartActions
        v-if="versionB && startList"
        :composing
        :show-ask
        @templates="emit('browseTemplates')"
        @open-file="emit('openFile', $event)"
        @add-node="emit('addNode')"
        @ask="emit('ask')"
      />
      <BlankCanvasEmptyWorkflow
        v-if="versionB && !startList"
        :class="emptyWorkflowClass"
        @select="emit('startBlank')"
      />
      <BlankCanvasRecentList
        v-if="versionB"
        :limit="rowLimit"
        :scrolls="fitsWindow"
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

import { cn } from '@comfyorg/tailwind-utils'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import BlankCanvasEmptyWorkflow from './BlankCanvasEmptyWorkflow.vue'
import BlankCanvasRecentList from './BlankCanvasRecentList.vue'
import BlankCanvasStartActions from './BlankCanvasStartActions.vue'
import BlankCanvasRecents from './BlankCanvasRecents.vue'
import BlankCanvasTemplateRow from './BlankCanvasTemplateRow.vue'
import { usePrototypeStates } from './prototype/prototypeStates'
import { START_SCREEN_COLUMN } from './startScreenColumn'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'

// The Start list shows five rows so the page fits a 1080-tall window. The
// Chips layout lists up to 15 in a list that scrolls in the space left.
const START_LIST_ROWS = 5
const CHIPS_ROWS = 15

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

const { emptyRow } = usePrototypeStates()
const emptyRowBelow = computed(() => emptyRow.value === 'below')
const fitsWindow = computed(() => versionB && !startList)
const rowLimit = computed(() => (startList ? START_LIST_ROWS : CHIPS_ROWS))

const outerClass = computed(() =>
  cn(
    'relative z-2 min-h-0 flex-1',
    // B's Chips layout fits the window and scrolls only its list.
    fitsWindow.value ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'
  )
)

// Large is 32px wider than Compact, from less side padding. B's column
// matches the search bar's max-w-xl; content-box keeps the side padding
// outside it so the edges line up. In the fitting layout the parent is a
// flex column, where w-auto would shrink to the content, so the column is
// full width capped at max-w-xl plus its padding.
function columnWidthClass(): string {
  if (!versionB) return large ? 'px-2' : 'px-6'
  if (fitsWindow.value)
    return 'w-full max-w-[calc(var(--container-xl)+--spacing(12))] px-6'
  return cn('box-content w-auto px-6', START_SCREEN_COLUMN)
}

const columnClass = computed(() =>
  cn(
    'mx-auto flex w-full max-w-3xl flex-col items-center gap-12 pt-8 pb-8',
    // B passes double-clicks on the padding and gaps through to the
    // canvas; only its sections take the pointer.
    versionB
      ? 'pointer-events-none *:pointer-events-auto'
      : 'pointer-events-auto',
    columnWidthClass(),
    // B: even 24px between the search bar and each section.
    versionB && 'gap-6 pt-6',
    // About 24px below the list, which never scrolls the page.
    fitsWindow.value && 'min-h-0 pb-6'
  )
)

const emptyWorkflowClass = computed(() =>
  cn('shrink-0', emptyRowBelow.value && 'order-last')
)
</script>
