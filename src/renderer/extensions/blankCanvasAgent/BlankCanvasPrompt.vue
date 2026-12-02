<template>
  <ShellScrim :shown="visible" />
  <Transition v-bind="exitClasses">
    <div
      v-if="visible"
      class="pointer-events-none fixed z-2 flex flex-col"
      :style="startScreenArea"
      data-testid="blank-canvas-agent"
    >
      <div
        :class="cn('shrink-0', isLarge ? 'h-1/8' : 'h-1/6')"
        aria-hidden="true"
      />
      <div
        class="pointer-events-auto relative z-3 mx-auto flex w-full max-w-3xl shrink-0 flex-col items-center gap-4 px-6"
        data-testid="blank-canvas-agent-header"
      >
        <h1 class="m-0 text-center text-2xl font-semibold text-foreground">
          {{ t('agent.greetingQuestion') }}
        </h1>

        <div
          ref="searchRef"
          class="relative w-full max-w-xl"
          @focusin="isListOpen = true"
          @focusout="onSearchFocusOut"
        >
          <InputGroup
            :class="
              cn(
                'h-12 rounded-full shadow-md',
                // No outline keeps the fill; the input group's own focus
                // ring still marks keyboard focus.
                prototypeStates.searchBar.value === 'outline' &&
                  'border border-border/50'
              )
            "
          >
            <InputGroupAddon class="pl-3.75">
              <i class="icon-[lucide--search]" aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              ref="inputRef"
              v-model="query"
              class="text-sm"
              :placeholder="t('blankCanvasAgent.placeholder')"
              :aria-label="t('blankCanvasAgent.inputLabel')"
              autocomplete="off"
              data-testid="blank-canvas-agent-input"
              @keydown.enter.prevent="act(enterTarget)"
              @keydown.down.prevent="moveActive(1)"
              @keydown.up.prevent="moveActive(-1)"
              @keydown.escape.prevent="query = ''"
            />
            <InputGroupAddon
              v-if="!query && !searchFocused && shortcutHint"
              align="inline-end"
              class="pr-4"
              data-testid="blank-canvas-agent-shortcut-hint"
            >
              <Badge variant="outline" class="text-muted-foreground">
                {{ shortcutHint }}
              </Badge>
            </InputGroupAddon>
            <InputGroupAddon
              v-if="query"
              align="inline-end"
              class="has-[>button]:pr-1.75"
            >
              <InputGroupButton
                size="icon-sm"
                class="rounded-full"
                :aria-label="t('blankCanvasAgent.clearSearch')"
                data-testid="blank-canvas-agent-clear"
                @click="clearQuery"
              >
                <i class="icon-[lucide--x]" />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>

          <BlankCanvasResults
            v-if="isListShown && isListOpen"
            :query="trimmedQuery"
            :list
            :is-pending="isPending"
            :can-ask-agent="canAskAgent"
            :is-opening-agent="isOpeningAgent"
            :active-target="enterTarget"
            :loading-template-id="loadingTemplateId"
            @mousedown.prevent
            @ask="act({ kind: 'agent' })"
            @open="openTemplate"
            @open-saved="openSaved"
            @browse-all="browseAllTemplates(query)"
          />
        </div>
      </div>

      <div
        class="relative z-2 min-h-0 flex-1 overflow-y-auto"
        data-blank-canvas-scroll
      >
        <div
          :class="
            cn(
              'pointer-events-auto mx-auto flex w-full max-w-3xl flex-col items-center gap-12 pt-8 pb-8',
              // Large is 32px wider than Compact, from less side padding.
              isLarge ? 'px-2' : 'px-6'
            )
          "
        >
          <BlankCanvasTemplateRow
            :loading-template-id="loadingTemplateId"
            :file-dragging="isDraggingFile"
            :file-button-in-header="fileButtonInTemplates"
            @open-file="openFile($event, 'file_button')"
            @open="openTemplate"
            @start-blank="startBlank"
            @browse-all="browseAllTemplates()"
          />
          <BlankCanvasRecents
            v-model:shown="recentsShown"
            @open-file="openFile($event, 'file_button')"
          />
        </div>
      </div>

      <BlankCanvasDropZone
        v-model:dragging="isDraggingFile"
        @drop="openFile($event, 'file_drop')"
      />

      <PrototypeStatePanel
        v-if="prototypeStates.enabled"
        @set-query="setQuery"
      />
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { onClickOutside, useFocusWithin } from '@vueuse/core'
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Badge from '@comfyorg/design-system/badge/Badge'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupButton from '@comfyorg/design-system/input-group/InputGroupButton'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'

import BlankCanvasDropZone from './BlankCanvasDropZone.vue'
import BlankCanvasRecents from './BlankCanvasRecents.vue'
import BlankCanvasResults from './BlankCanvasResults.vue'
import BlankCanvasTemplateRow from './BlankCanvasTemplateRow.vue'
import { useBlankCanvasAgent } from './useBlankCanvasAgent'
import type { BlankCanvasTarget } from './useBlankCanvasSearch'
import { useBlankCanvasSearch } from './useBlankCanvasSearch'
import { useSavedWorkflows } from './useSavedWorkflows'
import { useStartScreenArea } from './prototype/startScreenArea'
import { startScreenExitClasses } from './startScreenExit'
import {
  onStartScreenSearchFocusRequest,
  useStartScreenSearchHint
} from './startScreenSearchShortcut'
import PrototypeStatePanel from './prototype/PrototypeStatePanel.vue'
import ShellScrim from './prototype/ShellScrim.vue'
import { usePrototypeStates } from './prototype/prototypeStates'
import { useShellTreatment } from './prototype/shellTreatment'

const { t } = useI18n()
const {
  visible,
  activePath,
  canAskAgent,
  isOpeningAgent,
  askAgent,
  startBlank,
  openTemplate,
  openFile,
  openSaved,
  loadingTemplateId,
  browseAllTemplates
} = useBlankCanvasAgent()

const query = ref('')
const isDraggingFile = ref(false)
const trimmedQuery = computed(() => query.value.trim())
watch(activePath, () => (query.value = ''))

const isListOpen = ref(false)
const searchRef = useTemplateRef<HTMLElement>('searchRef')
// The prototype states panel is a tool for comparing options, so using it
// leaves the results menu open.
const PROTOTYPE_PANEL =
  '[data-testid="blank-canvas-prototype-states"], [data-testid="blank-canvas-prototype-states-toggle"]'
onClickOutside(searchRef, () => (isListOpen.value = false), {
  ignore: [PROTOTYPE_PANEL]
})
watch(query, () => (isListOpen.value = true))

function onSearchFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && searchRef.value?.contains(next)) return
  if (next instanceof Element && next.closest(PROTOTYPE_PANEL)) return
  isListOpen.value = false
}

const { saved } = useSavedWorkflows()
const { list, isPending, isListShown, enterTarget, moveActive } =
  useBlankCanvasSearch(query, canAskAgent, saved)

const inputRef = useTemplateRef<{ $el?: HTMLElement }>('inputRef')
function focusSearch(): void {
  inputRef.value?.$el?.focus()
}
function clearQuery(): void {
  query.value = ''
  focusSearch()
}
onStartScreenSearchFocusRequest(focusSearch)
const shortcutHint = useStartScreenSearchHint()
const { focused: searchFocused } = useFocusWithin(searchRef)

const prototypeStates = usePrototypeStates()
const startScreenArea = useStartScreenArea()
const isLarge = computed(() => prototypeStates.cards.value === 'large')
const recentsShown = ref(false)
// The Open a file button sits in the Recents header, or in the templates
// header when there are no recents to show.
const fileButtonInTemplates = computed(
  () => prototypeStates.openFile.value === 'button' && !recentsShown.value
)
const exitClasses = computed(() =>
  startScreenExitClasses(prototypeStates.exit.value)
)
const { markStartScreen } = useShellTreatment()
const screenId = Symbol('start screen')
watch(visible, (shown) => markStartScreen(screenId, shown), { immediate: true })
onUnmounted(() => markStartScreen(screenId, false))

function setQuery(next: string): void {
  query.value = next
}

async function act(target: BlankCanvasTarget | null): Promise<void> {
  if (!target || !isListShown.value) return
  if (target.kind === 'agent') await askAgent(query.value)
  else if (target.kind === 'seeAll') browseAllTemplates(query.value)
  else if (target.kind === 'saved') await openSaved(target.row)
  else await openTemplate(target.template)
}
</script>
