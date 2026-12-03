<template>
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
      <div class="h-1/8 shrink-0" aria-hidden="true" />
      <div
        class="relative z-3 mx-auto flex w-full max-w-3xl shrink-0 flex-col items-center gap-4 px-6"
      >
        <StartScreenChips
          :composing
          :show-ask="canAskAgent && !isAgentPanelOpen"
          @templates="track('templates', browseTemplates)"
          @open-file="track('open_file', () => openFile($event))"
          @ask="toggleComposer"
        />
        <div
          ref="searchRef"
          :class="
            cn('pointer-events-auto relative w-full', START_SCREEN_COLUMN)
          "
          @focusin="isListOpen = true"
          @focusout="onSearchFocusOut"
        >
          <StartScreenSearchBox
            ref="searchBoxRef"
            v-model="query"
            :composing
            :upload-scope
            :shortcut-hint="searchFocused ? undefined : shortcutHint"
            @enter="pick(activeTarget)"
            @move="move"
            @send="sendToAgent"
            @exit-composer="exitComposer"
            @search-input="tracking.searchInput"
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
      <div class="relative z-2 flex min-h-0 flex-1 flex-col px-6">
        <div
          :class="
            cn(
              'mx-auto flex min-h-0 w-full flex-col gap-6 pt-6 pb-6 *:pointer-events-auto',
              START_SCREEN_COLUMN
            )
          "
        >
          <StartScreenFromScratch
            class="shrink-0"
            @select="track('empty_workflow', dismiss)"
          />
          <StartScreenRecentList
            :recent="recentRows"
            :popular
            :busy-template-id
            @open-recent="openRecentFromList"
            @open-template="openPopularTemplate"
            @see-all-workflows="seeAllWorkflows"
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
import type { NewTabAction } from '@comfyorg/telemetry/types'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'

import StartScreenChips from './StartScreenChips.vue'
import StartScreenFromScratch from './StartScreenFromScratch.vue'
import StartScreenRecentList from './StartScreenRecentList.vue'
import StartScreenResults from './StartScreenResults.vue'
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
import { useStartScreenComposerDraft } from './useStartScreenComposerDraft'
import { useStartScreenTracking } from './useStartScreenTracking'
import { useStartScreenVisibility } from './useStartScreenVisibility'

const POPULAR_ROWS = 15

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
  askAgent,
  withAgentConsent,
  isAgentConsented,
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

const tracking = useStartScreenTracking({
  hasRecents: () => recentRows.value.length > 0
})
let consentedBeforeAsk = false
const { markStartScreen } = useStartScreenShown()
const screenId = Symbol('new tab start screen')
watch(
  visible,
  (shown) => {
    markStartScreen(screenId, shown)
    if (shown) tracking.shown()
    else tracking.closed()
  },
  { immediate: true }
)

function track<T>(action: NewTabAction, run: () => T): T {
  tracking.action(action)
  return run()
}

function positionOf<T>(list: readonly T[], item: T): number {
  return list.indexOf(item) + 1
}

async function openRecentFromList(row: RecentRow): Promise<void> {
  tracking.action('recent', {
    position: positionOf(recentRows.value, row),
    is_open_tab: row.open
  })
  await openRecentRow(row)
}

async function openPopularTemplate(template: TemplateInfo): Promise<void> {
  tracking.action('popular_template', {
    position: positionOf(popular.value, template)
  })
  await openTemplate(template)
}

function trackSearchPick(target: StartScreenTarget): void {
  if (target.kind === 'agent') {
    tracking.action('search_ask_agent')
    return
  }
  tracking.action(
    'search_result',
    target.kind === 'recent'
      ? {
          section: 'recent',
          position: positionOf(results.value.recent, target.row),
          is_open_tab: target.row.open
        }
      : {
          section: 'templates',
          position: positionOf(results.value.templates, target.template)
        }
  )
}
onUnmounted(() => markStartScreen(screenId, false))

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
  trackSearchPick(target)
  if (target.kind === 'agent') await askAgent({ text: query.value })
  else if (target.kind === 'recent') await openRecentRow(target.row)
  else await openTemplate(target.template)
}

async function seeAllWorkflows(): Promise<void> {
  tracking.action('see_all')
  await useCommandStore().execute('Workspace.ToggleSidebarTab.workflows')
}

const composerDraft = useStartScreenComposerDraft()
const uploadScope = computed(
  () => `new-tab-start:${workflowStore.activeWorkflow?.instanceId ?? ''}`
)

function enterComposer(): void {
  const tab = workflowStore.activeWorkflow
  if (!visible.value || !tab) return
  composerDraft.bindToTab(tab)
  composerDraft.carryText(query.value)
  composing.value = true
}

function toggleComposer(): void {
  if (composing.value) {
    exitComposer()
    return
  }
  tracking.action('ask_agent')
  consentedBeforeAsk = isAgentConsented()
  void withAgentConsent(enterComposer)
}

function exitComposer(): void {
  query.value = composerDraft.draftText().replace(/\s*\n\s*/g, ' ')
  composing.value = false
  void nextTick(() => searchBoxRef.value?.focus())
}

let handingOff = false
async function sendToAgent(draft: AgentPromptDraft): Promise<void> {
  handingOff = true
  tracking.action('agent_sent', { already_consented: consentedBeforeAsk })
  try {
    if (await askAgent(draft)) composing.value = false
  } finally {
    handingOff = false
  }
}

watch(isAgentPanelOpen, (open) => {
  if (!open || !composing.value || handingOff) return
  query.value = ''
  composing.value = false
})

function leaveToCanvas(): void {
  dismiss()
  useCanvasStore().getCanvas().canvas.focus()
}

function within(el: HTMLElement | null, target: EventTarget | null): boolean {
  return target instanceof Node && !!el?.contains(target)
}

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
    else track('dismiss_esc', leaveToCanvas)
  },
  { capture: true }
)

useEventListener(window, 'dblclick', (event: MouseEvent) => {
  if (visible.value && event.target instanceof HTMLCanvasElement)
    track('dismiss_double_click', dismiss)
})
</script>
