<template>
  <ShellScrim :shown="scrimShown" />
  <Transition v-bind="exitClasses">
    <div
      v-if="visible"
      ref="startScreenRef"
      class="pointer-events-none fixed z-2 flex flex-col"
      :style="startScreenArea"
      data-testid="blank-canvas-agent"
    >
      <div :class="spacerClass" aria-hidden="true" />
      <!-- Version B lets double-clicks on the empty space beside the chips and
           search reach the canvas: the chips and search take the pointer. -->
      <div :class="headerClass" data-testid="blank-canvas-agent-header">
        <!-- Version B leads with the chips; the heading stays for screen readers. -->
        <h1 :class="headingClass">
          {{ t('agent.greetingQuestion') }}
        </h1>

        <BlankCanvasChips
          v-if="showChips"
          :composing
          :show-ask="!isAgentPanelOpen"
          @ask="toggleComposer"
          @templates="browseAllTemplates()"
          @open-file="openFile($event, 'file_button')"
        />

        <div
          ref="searchRef"
          :class="
            cn('pointer-events-auto relative w-full', START_SCREEN_COLUMN)
          "
          @focusin="isListOpen = true"
          @focusout="onSearchFocusOut"
        >
          <!-- One box for search and composer, styled like the agent panel's
               composer, so switching reads as the same box growing. -->
          <div
            :class="searchBoxClass"
            data-testid="blank-canvas-agent-search-box"
          >
            <BlankCanvasGrow :class="isVersionB && 'overflow-hidden'">
              <BlankCanvasComposer
                v-if="composing"
                ref="composerRef"
                v-model="query"
                @send="sendToAgent"
                @exit="exitComposer"
                @hand-off="handOffToAgent"
              />
              <BlankCanvasSearchField
                v-else
                ref="searchFieldRef"
                v-model="query"
                :boxed="isVersionB"
                :shortcut-hint="visibleShortcutHint"
                @enter="act(enterTarget)"
                @move="moveActive"
              />
            </BlankCanvasGrow>
          </div>

          <BlankCanvasResults
            v-if="showResults"
            :query="trimmedQuery"
            :square="isVersionB"
            :list
            :is-pending="isPending"
            :can-ask-agent="canAskAgent"
            :is-opening-agent="isOpeningAgent"
            :active-target="enterTarget"
            :loading-template-id="loadingTemplateId"
            @mousedown.prevent
            @ask="act({ kind: 'agent' })"
            @open="openTemplate"
            @open-saved="openSavedRow"
            @browse-all="browseAllTemplates(query)"
          />
        </div>
      </div>

      <BlankCanvasStartBody
        :version-b="isVersionB"
        :large="isLarge"
        :loading-template-id="loadingTemplateId"
        :file-dragging="isDraggingFile"
        :file-button-in-header="fileButtonInTemplates"
        :start-list="startList"
        :composing
        :show-ask="!isAgentPanelOpen"
        @ask="toggleComposer"
        @open-saved="openSavedRow"
        @open-template="openTemplate"
        @browse-templates="browseAllTemplates()"
        @start-blank="startBlank"
        @add-node="addNode"
        @open-file="openFile($event, 'file_button')"
        @recents-shown="recentsShown = $event"
      />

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
import { onClickOutside, useEventListener, useFocusWithin } from '@vueuse/core'
import {
  computed,
  nextTick,
  onUnmounted,
  provide,
  ref,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import BlankCanvasChips from './BlankCanvasChips.vue'
import BlankCanvasComposer from './BlankCanvasComposer.vue'
import BlankCanvasDropZone from './BlankCanvasDropZone.vue'
import BlankCanvasGrow from './BlankCanvasGrow.vue'
import BlankCanvasResults from './BlankCanvasResults.vue'
import BlankCanvasSearchField from './BlankCanvasSearchField.vue'
import BlankCanvasStartBody from './BlankCanvasStartBody.vue'
import { useBlankCanvasAgent } from './useBlankCanvasAgent'
import type {
  BlankCanvasTarget,
  SavedWorkflowRow
} from './useBlankCanvasSearch'
import { useBlankCanvasSearch } from './useBlankCanvasSearch'
import { useSavedWorkflows } from './useSavedWorkflows'
import { useStartScreenArea } from './prototype/startScreenArea'
import { START_SCREEN_COLUMN } from './startScreenColumn'
import { HIGHLIGHT_TARGET } from './resultHighlight'
import { startScreenEscape } from './startScreenEscape'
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
  isAgentPanelOpen,
  addToAgentDraft,
  askAgent,
  draftToAgent,
  startBlank,
  addNode,
  withAgentConsent,
  openTemplate,
  openFile,
  openSaved,
  loadingTemplateId,
  browseAllTemplates
} = useBlankCanvasAgent()

const prototypeStates = usePrototypeStates()
// Version B: chips, a Recent list and an agent composer.
const isVersionB = computed(() => prototypeStates.version.value === 'b')
// Version B shows the canvas at full strength, with no scrim.
const scrimShown = computed(() => visible.value && !isVersionB.value)
const headerClass = computed(() =>
  cn(
    'relative z-3 mx-auto flex w-full max-w-3xl shrink-0 flex-col items-center gap-4 px-6',
    isVersionB.value ? 'pointer-events-none' : 'pointer-events-auto'
  )
)
// Version B leads with the chips; the heading stays for screen readers.
const headingClass = computed(() =>
  cn(
    'm-0 text-center text-2xl font-semibold text-foreground',
    isVersionB.value && 'sr-only'
  )
)
const startList = computed(
  () => isVersionB.value && prototypeStates.actions.value === 'startList'
)

const query = ref('')
const isDraggingFile = ref(false)
const trimmedQuery = computed(() => query.value.trim())
watch(activePath, () => (query.value = ''))

const isListOpen = ref(false)
const searchRef = useTemplateRef<HTMLElement>('searchRef')
const startScreenRef = useTemplateRef<HTMLElement>('startScreenRef')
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
const { list, isPending, isListShown, enterTarget, moveActive, highlight } =
  useBlankCanvasSearch(
    query,
    canAskAgent,
    saved,
    computed(() => !isVersionB.value)
  )
provide(HIGHLIGHT_TARGET, highlight)

const searchFieldRef = useTemplateRef<{ focus: () => void }>('searchFieldRef')
const composerRef = useTemplateRef<{ focus: () => void }>('composerRef')
function focusSearch(): void {
  if (composing.value) composerRef.value?.focus()
  else searchFieldRef.value?.focus()
}
onStartScreenSearchFocusRequest(focusSearch)
const shortcutHint = useStartScreenSearchHint()
const { focused: searchFocused } = useFocusWithin(searchRef)

const composing = ref(false)
watch([isVersionB, activePath], () => (composing.value = false))
// Version B's box is styled like the agent composer; A keeps its pill bar.
const searchBoxClass = computed(() =>
  isVersionB.value
    ? 'rounded-lg border border-border/50 bg-secondary shadow-md transition-colors focus-within:border-muted-foreground'
    : undefined
)
const spacerClass = computed(() =>
  cn('shrink-0', isLarge.value ? 'h-1/8' : 'h-1/6')
)
const visibleShortcutHint = computed(() =>
  searchFocused.value ? undefined : shortcutHint.value
)
// Version B: Esc closes the results menu, then leaves the start screen for
// the blank canvas. The composer and a typed query use Esc first. It listens
// in the capture phase, since the app's keybindings claim Esc on the window.
function contains(el: HTMLElement | null, target: EventTarget | null) {
  return target instanceof Node && !!el?.contains(target)
}

function onStartScreenEscape(event: KeyboardEvent): void {
  const { target } = event
  const action = startScreenEscape({
    handled:
      contains(searchRef.value, target) &&
      (composing.value || query.value !== ''),
    fromStartScreen:
      target === document.body ||
      target instanceof HTMLCanvasElement ||
      contains(startScreenRef.value, target),
    menuOpen: showResults.value
  })
  if (action === 'ignore') return
  event.preventDefault()
  event.stopPropagation()
  if (action === 'closeMenu') isListOpen.value = false
  else startBlank()
}

useEventListener(
  window,
  'keydown',
  (event) => {
    if (event.key === 'Escape' && visible.value && isVersionB.value)
      onStartScreenEscape(event)
  },
  { capture: true }
)

// Version B: double-clicking the empty canvas opens node search there and
// skips the start screen.
useEventListener(window, 'dblclick', (event) => {
  if (!visible.value || !isVersionB.value) return
  if (event.target instanceof HTMLCanvasElement) startBlank()
})

// Version B shows its actions as chips above the search bar or as a Start
// list in the body.
const showChips = computed(
  () => isVersionB.value && prototypeStates.actions.value === 'chips'
)

const showResults = computed(
  () => isListShown.value && isListOpen.value && !composing.value
)

// Users without agent consent see main's consent dialog first; composer
// mode starts only when they accept.
function toggleComposer(): void {
  if (composing.value) exitComposer()
  else void withAgentConsent(() => (composing.value = true))
}

function exitComposer(): void {
  // The search field is one line, so line breaks become spaces.
  query.value = query.value.replace(/\s*\n\s*/g, ' ')
  composing.value = false
  void nextTick(focusSearch)
}

// Set while the composer itself opens the panel, so the watcher below does
// not copy the same text into the panel a second time.
let handingOff = false
async function fromComposer(run: () => Promise<boolean>): Promise<void> {
  handingOff = true
  try {
    if (await run()) composing.value = false
  } finally {
    handingOff = false
  }
}

function handOffToAgent(): Promise<void> {
  return fromComposer(() => draftToAgent(query.value))
}

function sendToAgent(text: string): Promise<void> {
  return fromComposer(() => askAgent(text))
}

// Version B never shows two agent composers. When the panel opens while the
// start screen composer is up, the typed text moves to the panel's draft.
watch(isAgentPanelOpen, (open) => {
  if (!open || !composing.value || handingOff) return
  addToAgentDraft(query.value)
  query.value = ''
  composing.value = false
})
const startScreenArea = useStartScreenArea()
const isLarge = computed(() => prototypeStates.cards.value === 'large')
const recentsShown = ref(false)
// The Open a file button sits in the Recents header, or in the templates
// header when there are no recents to show.
const fileButtonInTemplates = computed(
  () => prototypeStates.openFile.value === 'button' && !recentsShown.value
)
// Switching to another open tab leaves this one; the exit animation is
// only for staying here, so it is skipped for that switch.
const switchingTab = ref(false)
const exitClasses = computed(() =>
  startScreenExitClasses(
    switchingTab.value ? 'instant' : prototypeStates.exit.value
  )
)

async function openSavedRow(row: SavedWorkflowRow): Promise<void> {
  switchingTab.value = row.open === true
  try {
    await openSaved(row)
  } finally {
    await nextTick()
    switchingTab.value = false
  }
}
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
  else if (target.kind === 'saved') await openSavedRow(target.row)
  else await openTemplate(target.template)
}
</script>
