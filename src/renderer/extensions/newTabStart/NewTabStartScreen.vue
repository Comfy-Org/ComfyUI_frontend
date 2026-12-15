<template>
  <Transition v-bind="exitClasses" @before-leave="releaseLeavingScreen">
    <div
      v-if="visible"
      ref="rootRef"
      class="group/screen pointer-events-none fixed z-2 flex flex-col"
      :data-dragging="dragKind !== 'idle' || undefined"
      :data-dragging-files="dragKind === 'files' || undefined"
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
            cn('relative w-full', START_SCREEN_INTERACTIVE, START_SCREEN_COLUMN)
          "
          @focusin="isListOpen = true"
          @focusout="onSearchFocusOut"
        >
          <StartScreenSearchBox
            ref="searchBoxRef"
            v-model="query"
            :composing
            :upload-scope
            :draft-key="composerDraftKey"
            :shortcut-hint="searchFocused ? undefined : shortcutHint"
            :expanded="showResults"
            :active-descendant="activeOptionId"
            @enter="pick(activeTarget)"
            @move="moveOrReopen"
            @send="sendToAgent"
            @exit-composer="exitComposer"
            @manage-skills="openAgentSkills"
            @search-input="tracking.searchInput"
          />
          <p class="sr-only" aria-live="polite">{{ announcement }}</p>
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
              'mx-auto flex min-h-0 w-full flex-col gap-6 pt-6 pb-6',
              START_SCREEN_COLUMN
            )
          "
        >
          <section
            class="flex w-full shrink-0 flex-col"
            data-testid="new-tab-start-from-scratch"
          >
            <div class="flex items-center pr-2 pb-1.5 pl-1.5">
              <h2 :class="SECTION_LABEL">
                {{ t('newTabStart.startFromScratch') }}
              </h2>
            </div>
            <StartScreenResultRow
              :class="START_SCREEN_INTERACTIVE"
              :show-enter="false"
              leading-class="border border-dashed border-border"
              data-testid="new-tab-start-empty-workflow"
              @select="track('empty_workflow', leaveToCanvas)"
            >
              <template #leading>
                <i class="icon-[lucide--plus]" />
              </template>
              <template #title>{{ t('newTabStart.emptyWorkflow') }}</template>
              <template #subtitle>{{ t('newTabStart.addNodeHint') }}</template>
            </StartScreenResultRow>
          </section>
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
import {
  onClickOutside,
  until,
  useEventListener,
  useFocusWithin
} from '@vueuse/core'
import {
  computed,
  nextTick,
  onUnmounted,
  ref,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { cn } from '@comfyorg/tailwind-utils'
import type { NewTabAction } from '@comfyorg/telemetry/types'
import type { LiteGraphCanvasEvent } from '@/lib/litegraph/src/litegraph'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useDialogStore } from '@/stores/dialogStore'
import { isModalOpen } from '@/utils/modalUtil'
import { draftKeyForOrigin } from '@/workbench/extensions/agent/composables/agent/useAgentChatDrafts'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'
import { isFileDrag } from '@/workbench/extensions/agent/utils/attachableFiles'

import StartScreenChips from './StartScreenChips.vue'
import StartScreenRecentList from './StartScreenRecentList.vue'
import StartScreenResultRow from './StartScreenResultRow.vue'
import StartScreenResults from './StartScreenResults.vue'
import StartScreenSearchBox from './StartScreenSearchBox.vue'
import type { RecentRow } from './search/recentWorkflows'
import { useRecentWorkflows } from './search/recentWorkflows'
import type { StartScreenTarget } from './search/startScreenResults'
import { resultsAnnouncement, sameTarget } from './search/startScreenResults'
import { useStartScreenSearch } from './search/useStartScreenSearch'
import {
  SECTION_LABEL,
  START_SCREEN_COLUMN,
  START_SCREEN_INTERACTIVE,
  isPlainEscape,
  resultOptionId,
  startScreenEscape,
  useStartScreenArea
} from './startScreenShared'
import {
  START_SCREEN_TEST_ID,
  focusStartScreenSearch,
  onStartScreenSearchFocusRequest,
  useStartScreenSearchHint,
  useStartScreenShown
} from './startScreenShell'
import { useStartScreenActions } from './useStartScreenActions'
import { useStartScreenTracking } from './useStartScreenTracking'
import { useStartScreenVisibility } from './useStartScreenVisibility'

const EXIT_ANIMATED = {
  leaveActiveClass:
    'transition duration-200 ease-out motion-reduce:transition-none',
  leaveToClass: '-translate-y-2 scale-98 opacity-0'
}
const EXIT_INSTANT = { leaveActiveClass: '', leaveToClass: '' }

const { t } = useI18n()
const canvasStore = useCanvasStore()
const workflowStore = useWorkflowStore()
const composerStore = useAgentComposerStore()
const conversationStore = useAgentConversationStore()
const promptQueueStore = useAgentPromptQueueStore()
const { visible } = useStartScreenVisibility()

function onCanvasWheel(event: WheelEvent): void {
  const element = canvasStore.canvas?.canvas
  if (!element || event.target !== element) return
  event.preventDefault()
  event.stopPropagation()
}
watch(
  visible,
  (isActive, _, onCleanup) => {
    if (!isActive) return
    document.addEventListener('wheel', onCanvasWheel, {
      capture: true,
      passive: false
    })
    onCleanup(() =>
      document.removeEventListener('wheel', onCanvasWheel, { capture: true })
    )
  },
  { immediate: true, flush: 'sync' }
)

const {
  canAskAgent,
  isOpeningAgent,
  isAgentPanelOpen,
  busyTemplateId,
  dismiss,
  askAgent,
  openAgentSkills,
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
    tracking.searchInput('')
  }
)

const { rows: recentRows, loaded: recentsLoaded } = useRecentWorkflows()
const { popular, results, isPending, isShown, activeTarget, move, highlight } =
  useStartScreenSearch(query, { recentRows, canAskAgent, active: visible })
const activeOptionId = computed(() => {
  const index = results.value.targets.findIndex((target) =>
    sameTarget(activeTarget.value, target)
  )
  return index >= 0 ? resultOptionId(index) : undefined
})

const dragKind = ref<'idle' | 'other' | 'files'>('idle')
const startDrag = (event: DragEvent) => {
  dragKind.value = isFileDrag(event) ? 'files' : 'other'
}
const endDrag = () => {
  dragKind.value = 'idle'
}
useEventListener(window, ['dragstart', 'dragenter'], startDrag, {
  capture: true
})
useEventListener(window, ['dragend', 'drop'], endDrag, { capture: true })
useEventListener(
  window,
  'dragleave',
  (event: DragEvent) => {
    if (!event.relatedTarget) endDrag()
  },
  { capture: true }
)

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

const announcement = computed(() =>
  showResults.value && !isPending.value
    ? resultsAnnouncement(results.value, t)
    : ''
)

function moveOrReopen(step: 1 | -1): void {
  if (!showResults.value && isShown.value) {
    isListOpen.value = true
    return
  }
  move(step)
}

function onSearchFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && searchRef.value?.contains(next)) return
  isListOpen.value = false
}

const shortcutHint = useStartScreenSearchHint()
onStartScreenSearchFocusRequest(() => searchBoxRef.value?.focus())
watch(
  [visible, () => workflowStore.activeWorkflow],
  async ([shown]) => {
    if (!shown) return
    await nextTick()
    if (isModalOpen(useDialogStore().dialogStack.length)) return
    focusStartScreenSearch()
  },
  { immediate: true }
)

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
    if (shown) void trackShownOnceRecentsLoad()
    else tracking.closed()
  },
  { immediate: true }
)
onUnmounted(() => markStartScreen(screenId, false))

async function trackShownOnceRecentsLoad(): Promise<void> {
  const tab = workflowStore.activeWorkflow
  if (!tab) return
  await until(recentsLoaded).toBe(true)
  tracking.shown(tab)
}

function track<T>(action: NewTabAction, run: () => T): T {
  tracking.action(action)
  return run()
}

async function openRecentFromList(row: RecentRow): Promise<void> {
  tracking.action('recent', {
    position: recentRows.value.indexOf(row) + 1,
    is_open_tab: row.open
  })
  await openRecentRow(row)
}

async function openPopularTemplate(template: TemplateInfo): Promise<void> {
  tracking.action('popular_template', {
    position: popular.value.indexOf(template) + 1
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
          position: results.value.recent.indexOf(target.row) + 1,
          is_open_tab: target.row.open
        }
      : {
          section: 'templates',
          position: results.value.templates.indexOf(target.template) + 1
        }
  )
}

const switchingTab = ref(false)
const exitClasses = computed(() =>
  switchingTab.value ? EXIT_INSTANT : EXIT_ANIMATED
)
function releaseLeavingScreen(el: Element): void {
  if (el instanceof HTMLElement) el.inert = true
}

async function openRecentRow(row: RecentRow): Promise<void> {
  switchingTab.value = row.open
  try {
    await openRecent(row)
  } finally {
    await nextTick()
    switchingTab.value = false
  }
}

function isPickBusy(target: StartScreenTarget): boolean {
  if (target.kind === 'agent') return isOpeningAgent.value
  return target.kind === 'template' && busyTemplateId.value !== null
}

async function pick(target: StartScreenTarget | null): Promise<void> {
  if (!target || !showResults.value || isPending.value || isPickBusy(target))
    return
  trackSearchPick(target)
  if (target.kind === 'agent') await askAgent({ text: query.value })
  else if (target.kind === 'recent') await openRecentRow(target.row)
  else await openTemplate(target.template)
}

async function seeAllWorkflows(): Promise<void> {
  tracking.action('see_all')
  await useCommandStore().execute('Workspace.ToggleSidebarTab.workflows')
}

function draftKeyFor(tab: ComfyWorkflow): string {
  return draftKeyForOrigin({
    kind: 'blank',
    blankChatId: conversationStore.blankChatIdForTab(tab.instanceId)
  })
}
const uploadScope = computed(
  () => `new-tab-start:${workflowStore.activeWorkflow?.instanceId ?? ''}`
)
const composerDraftKey = computed(() => {
  const tab = workflowStore.activeWorkflow
  return tab ? draftKeyFor(tab) : ''
})

function enterComposer(): void {
  const tab = workflowStore.activeWorkflow
  if (!visible.value || !tab) return
  const key = draftKeyFor(tab)
  promptQueueStore.activateQueue(key)
  composerStore.activateDraft(key)
  composerStore.trackDraftThread(null, tab.path)
  if (query.value.trim() && query.value !== composerStore.draft)
    composerStore.setText(query.value)
  composing.value = true
}

function toggleComposer(): void {
  if (composing.value) {
    exitComposer()
    return
  }
  tracking.action('ask_agent')
  consentedBeforeAsk = isAgentConsented()
  const askingTab = workflowStore.activeWorkflow
  void withAgentConsent(() => {
    if (workflowStore.activeWorkflow === askingTab) enterComposer()
  })
}

function exitComposer(): void {
  query.value = composerStore.draft.replace(/\s*\n\s*/g, ' ')
  composing.value = false
  tracking.searchInput(query.value)
  void nextTick(() => searchBoxRef.value?.focus())
}

let handingOff = false
async function sendToAgent(draft: AgentPromptDraft): Promise<void> {
  handingOff = true
  try {
    if (!(await askAgent(draft))) return
    tracking.action('agent_sent', { already_consented: consentedBeforeAsk })
    composing.value = false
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
    if (!isPlainEscape(event) || !visible.value) return
    const { target } = event
    const action = startScreenEscape({
      handled:
        within(searchRef.value, target) &&
        (composing.value || query.value !== ''),
      fromStartScreen:
        target === document.body ||
        target instanceof HTMLCanvasElement ||
        within(rootRef.value, target),
      menuOpen: showResults.value,
      modalOpen: isModalOpen(useDialogStore().dialogStack.length)
    })
    if (action === 'ignore') return
    event.preventDefault()
    event.stopPropagation()
    if (action === 'closeMenu') isListOpen.value = false
    else track('dismiss_esc', leaveToCanvas)
  },
  { capture: true }
)

useEventListener(
  document,
  'litegraph:canvas',
  (event: LiteGraphCanvasEvent) => {
    if (visible.value && event.detail.subType === 'empty-double-click')
      track('dismiss_double_click', dismiss)
  }
)
</script>
