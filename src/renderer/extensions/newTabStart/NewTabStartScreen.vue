<template>
  <StartScreenScrim :shown="visible" />
  <Transition v-bind="exitClasses">
    <div
      v-if="visible"
      ref="rootRef"
      class="pointer-events-none fixed z-2 flex flex-col"
      :style="area"
      role="region"
      :aria-label="t('newTabStart.screenLabel')"
      :data-testid="START_SCREEN_TEST_ID"
    >
      <div class="h-1/6 shrink-0" aria-hidden="true" />
      <div
        class="pointer-events-auto relative z-3 mx-auto flex w-full max-w-3xl shrink-0 flex-col items-center gap-4 px-6"
      >
        <StartScreenChips
          :composing
          :show-ask="canAskAgent && !isAgentPanelOpen"
          @templates="browseTemplates"
          @open-file="openFile"
          @add-node="addNode"
          @ask="toggleComposer"
        />
        <div
          ref="searchRef"
          :class="cn('relative w-full', START_SCREEN_COLUMN)"
          @focusin="isListOpen = true"
          @focusout="onSearchFocusOut"
        >
          <StartScreenSearchBox
            ref="searchBoxRef"
            v-model="query"
            :composing
            :shortcut-hint="searchFocused ? undefined : shortcutHint"
            @enter="pick(activeTarget)"
            @move="move"
            @send="sendToAgent"
            @exit-composer="exitComposer"
          />
          <StartScreenResults
            v-if="showResults"
            :query="query.trim()"
            :results
            :active-target
            :is-pending
            :can-ask-agent
            :is-opening-agent
            :busy-template-id
            @pick="pick"
            @highlight="highlight"
          />
        </div>
      </div>
      <div class="relative z-2 min-h-0 flex-1 overflow-y-auto">
        <div
          :class="
            cn(
              'pointer-events-auto mx-auto box-content flex w-auto flex-col items-center px-6 pt-8 pb-8',
              START_SCREEN_COLUMN
            )
          "
        >
          <StartScreenRecentList
            :recent="recentRows"
            :popular
            :busy-template-id
            @open-recent="openRecentRow"
            @open-template="openTemplate"
            @see-all-workflows="seeAllWorkflows"
            @browse-templates="browseTemplates"
          />
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { onClickOutside, useEventListener, useFocusWithin } from '@vueuse/core'
import {
  computed,
  nextTick,
  onUnmounted,
  ref,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'

import StartScreenChips from './StartScreenChips.vue'
import StartScreenRecentList from './StartScreenRecentList.vue'
import StartScreenResults from './StartScreenResults.vue'
import StartScreenScrim from './StartScreenScrim.vue'
import StartScreenSearchBox from './StartScreenSearchBox.vue'
import type { StartScreenTarget } from './search/startScreenResults'
import type { RecentRow } from './search/useRecentWorkflows'
import { useRecentWorkflows } from './search/useRecentWorkflows'
import { useStartScreenSearch } from './search/useStartScreenSearch'
import { startScreenEscape } from './startScreenEscape'
import { startScreenExitClasses } from './startScreenExit'
import {
  START_SCREEN_TEST_ID,
  onStartScreenSearchFocusRequest,
  useStartScreenSearchHint
} from './startScreenSearchShortcut'
import { useStartScreenShown } from './startScreenShell'
import { START_SCREEN_COLUMN } from './startScreenStyles'
import { useStartScreenActions } from './useStartScreenActions'
import { useStartScreenArea } from './useStartScreenArea'
import { useStartScreenVisibility } from './useStartScreenVisibility'

const POPULAR_ROWS = 5

const { t } = useI18n()
const workflowStore = useWorkflowStore()
const templatesStore = useWorkflowTemplatesStore()
const { visible } = useStartScreenVisibility()
const {
  canAskAgent,
  isOpeningAgent,
  isAgentPanelOpen,
  busyTemplateId,
  dismiss,
  addNode,
  askAgent,
  moveToAgentDraft,
  browseTemplates,
  openRecent,
  openFile,
  openTemplate
} = useStartScreenActions()

const area = useStartScreenArea()
const query = ref('')
const composing = ref(false)
watch(
  () => workflowStore.activeWorkflow,
  () => {
    query.value = ''
    composing.value = false
  }
)

const { rows: recentRows } = useRecentWorkflows()
const popular = computed(() =>
  resolveCuratedTemplates(templatesStore, POPULAR_ROWS)
)
const { results, isPending, isShown, activeTarget, move, highlight } =
  useStartScreenSearch(query, { recentRows, canAskAgent })

// The results menu opens on the first keystroke and closes when focus or a
// click leaves the search.
const isListOpen = ref(false)
const rootRef = useTemplateRef<HTMLElement>('rootRef')
const searchRef = useTemplateRef<HTMLElement>('searchRef')
const searchBoxRef = useTemplateRef<{ focus: () => void }>('searchBoxRef')
const { focused: searchFocused } = useFocusWithin(searchRef)
onClickOutside(searchRef, () => (isListOpen.value = false))
watch(query, () => (isListOpen.value = true))
const showResults = computed(
  () => isShown.value && isListOpen.value && !composing.value
)

function onSearchFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && searchRef.value?.contains(next)) return
  isListOpen.value = false
}

const shortcutHint = useStartScreenSearchHint()
onStartScreenSearchFocusRequest(() => searchBoxRef.value?.focus())

const { markStartScreen } = useStartScreenShown()
const screenId = Symbol('new tab start screen')
watch(visible, (shown) => markStartScreen(screenId, shown), { immediate: true })
onUnmounted(() => markStartScreen(screenId, false))

// Switching to a tab that is already open leaves this one, so the exit
// animation, which is for staying here, is skipped.
const switchingTab = ref(false)
const exitClasses = computed(() =>
  startScreenExitClasses(switchingTab.value ? 'instant' : 'animated')
)

async function openRecentRow(row: RecentRow): Promise<void> {
  switchingTab.value = row.open
  try {
    await openRecent(row)
  } finally {
    await nextTick()
    switchingTab.value = false
  }
}

async function pick(target: StartScreenTarget | null): Promise<void> {
  if (!target || !showResults.value) return
  if (target.kind === 'agent') await askAgent(query.value)
  else if (target.kind === 'recent') await openRecentRow(target.row)
  else await openTemplate(target.template)
}

async function seeAllWorkflows(): Promise<void> {
  await useCommandStore().execute('Workspace.ToggleSidebarTab.workflows')
}

function toggleComposer(): void {
  if (composing.value) exitComposer()
  else composing.value = true
}

/** Back to search, keeping the text; the search bar is one line. */
function exitComposer(): void {
  query.value = query.value.replace(/\s*\n\s*/g, ' ')
  composing.value = false
  void nextTick(() => searchBoxRef.value?.focus())
}

// Set while the composer itself opens the panel, so the watcher below does
// not copy the same text into the panel a second time.
let handingOff = false
async function sendToAgent(text: string): Promise<void> {
  handingOff = true
  try {
    if (await askAgent(text)) composing.value = false
  } finally {
    handingOff = false
  }
}

// There is only ever one agent composer: when the panel opens mid-compose,
// the text moves to the panel's draft.
watch(isAgentPanelOpen, (open) => {
  if (!open || !composing.value || handingOff) return
  moveToAgentDraft(query.value)
  query.value = ''
  composing.value = false
})

function within(el: HTMLElement | null, target: EventTarget | null): boolean {
  return target instanceof Node && !!el?.contains(target)
}

// Esc closes the results menu, then leaves the start screen. The composer
// and a typed query use Esc first. Listens in the capture phase, since the
// app's keybindings claim Esc on the window.
useEventListener(
  window,
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !visible.value) return
    const { target } = event
    const action = startScreenEscape({
      handled:
        within(searchRef.value, target) &&
        (composing.value || query.value !== ''),
      fromStartScreen:
        target === document.body ||
        target instanceof HTMLCanvasElement ||
        within(rootRef.value, target),
      menuOpen: showResults.value
    })
    if (action === 'ignore') return
    event.preventDefault()
    event.stopPropagation()
    if (action === 'closeMenu') isListOpen.value = false
    else dismiss()
  },
  { capture: true }
)

// A double-click on the empty canvas opens node search there, as always,
// and leaves the start screen.
useEventListener(window, 'dblclick', (event: MouseEvent) => {
  if (visible.value && event.target instanceof HTMLCanvasElement) dismiss()
})
</script>
