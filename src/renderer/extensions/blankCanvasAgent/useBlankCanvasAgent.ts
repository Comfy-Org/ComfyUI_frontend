import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, reactive, ref, watch } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useOpenAgentPanel } from '@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'

/** Workflow paths whose blank canvas prompt was dismissed this session. */
const dismissedPaths = reactive(new Set<string>())

/**
 * True while the root graph has no nodes. Nodes are not reactive, so this
 * listens to the root graph's own add/remove/configure events.
 */
function useRootGraphEmpty() {
  const isEmpty = ref(false)
  const workflowStore = useWorkflowStore()
  let detach: (() => void) | undefined

  function refresh(): void {
    const app = useApp()
    isEmpty.value = app.isGraphReady && app.rootGraph.nodes.length === 0
  }

  function attach(): void {
    detach?.()
    detach = undefined
    const app = useApp()
    if (!app.isGraphReady) return
    const { events } = app.rootGraph
    const onChange = () => queueMicrotask(refresh)
    events.addEventListener('node:added', onChange)
    events.addEventListener('node:removed', onChange)
    events.addEventListener('configured', onChange)
    detach = () => {
      events.removeEventListener('node:added', onChange)
      events.removeEventListener('node:removed', onChange)
      events.removeEventListener('configured', onChange)
    }
    refresh()
  }

  watch(
    [() => useApp().isGraphReady, () => workflowStore.activeWorkflow],
    attach,
    { immediate: true }
  )
  onScopeDispose(() => detach?.())

  return isEmpty
}

/**
 * DES-1383 prototype: whether the blank canvas prompt shows, and what its
 * actions do. Off unless `Comfy.Experimental.BlankCanvasAgent` is on.
 */
export function useBlankCanvasAgent() {
  const settingStore = useSettingStore()
  const workflowStore = useWorkflowStore()
  const canvasStore = useCanvasStore()
  const { isInSubgraph, linearMode } = storeToRefs(canvasStore)
  const { isBuilderMode } = useAppMode()
  const agentPanel = useOpenAgentPanel('blank_canvas')
  const isRootGraphEmpty = useRootGraphEmpty()

  const enabled = computed(() =>
    settingStore.get('Comfy.Experimental.BlankCanvasAgent')
  )
  const look = computed(() =>
    settingStore.get('Comfy.Experimental.BlankCanvasAgent.Look')
  )
  const activePath = computed(() => workflowStore.activeWorkflow?.path ?? null)

  const visible = computed(
    () =>
      enabled.value &&
      isRootGraphEmpty.value &&
      activePath.value !== null &&
      !dismissedPaths.has(activePath.value) &&
      !isInSubgraph.value &&
      !linearMode.value &&
      !isBuilderMode.value
  )

  function dismiss(): void {
    if (activePath.value) dismissedPaths.add(activePath.value)
  }

  /** Sends the query to today's agent panel as the first message. */
  async function askAgent(query: string): Promise<boolean> {
    const prompt = query.trim()
    if (!prompt) return false
    const opened = await agentPanel.open(prompt, () => true, 'send')
    if (opened) dismiss()
    return opened
  }

  async function browseAllTemplates(): Promise<void> {
    await useCommandStore().execute('Comfy.BrowseTemplates')
  }

  return {
    visible,
    look,
    activePath,
    canAskAgent: agentPanel.enabled,
    isOpeningAgent: agentPanel.isOpening,
    askAgent,
    startBlank: dismiss,
    browseAllTemplates
  }
}
