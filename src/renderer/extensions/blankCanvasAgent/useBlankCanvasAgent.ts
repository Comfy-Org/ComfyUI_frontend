import { storeToRefs } from 'pinia'
import { computed, effectScope, onScopeDispose, ref, watch } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { isGraphLoadFailurePresented } from '@/services/graphLoadFailure'
import { useOpenAgentPanel } from '@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { startScreenLoadTarget, templateTabPath } from './startScreenLoad'
import {
  fitWhenSidePanelReturns,
  holdSidePanelWhileLoading
} from './prototype/startScreenSidePanel'
import { remainingDownload } from './remainingDownload'
import { createTabDismissals } from './tabDismissals'
import { isTabInUse } from './tabUse'
import { useDismissOnSend } from './useDismissOnSend'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'

let tabDismissals: ReturnType<typeof createTabDismissals> | undefined

function useTabDismissals(openTabs: () => readonly object[]) {
  tabDismissals ??= effectScope(true).run(() =>
    createTabDismissals(computed(openTabs))
  )!
  return tabDismissals
}

function useRootGraphEmpty(onTabInUse: (tab: object) => void) {
  const isEmpty = ref(false)
  const workflowStore = useWorkflowStore()
  let detach: (() => void) | undefined

  function refresh(): void {
    const app = useApp()
    isEmpty.value = app.isGraphReady && app.rootGraph.nodes.length === 0
    const tab = workflowStore.activeWorkflow
    if (
      app.isGraphReady &&
      tab &&
      isTabInUse({
        tabGraph: tab.graph,
        canvasGraph: app.rootGraph,
        nodeCount: app.rootGraph.nodes.length
      })
    )
      onTabInUse(tab)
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

export function useBlankCanvasAgent() {
  const settingStore = useSettingStore()
  const workflowStore = useWorkflowStore()
  const canvasStore = useCanvasStore()
  const { isInSubgraph, linearMode } = storeToRefs(canvasStore)
  const { isBuilderMode } = useAppMode()
  const agentPanel = useOpenAgentPanel('blank_canvas')
  const dismissals = useTabDismissals(() => workflowStore.openWorkflows)
  const isRootGraphEmpty = useRootGraphEmpty((tab) => dismissals.dismiss(tab))
  const { loadWorkflowTemplate, loadingTemplateId } = useTemplateWorkflows()
  const templateDialog = useWorkflowTemplateSelectorDialog()

  const enabled = computed(() =>
    settingStore.get('Comfy.Experimental.BlankCanvasAgent')
  )
  const activePath = computed(() => workflowStore.activeWorkflow?.path ?? null)
  const conversationStore = useAgentConversationStore()
  useDismissOnSend({
    userMessageCount: computed(
      () =>
        conversationStore.entries.filter((entry) => entry.role === 'user')
          .length
    ),
    activeTab: computed(() => workflowStore.activeWorkflow),
    dismiss: (tab) => dismissals.dismiss(tab)
  })

  const visible = computed(
    () =>
      enabled.value &&
      isRootGraphEmpty.value &&
      activePath.value !== null &&
      !dismissals.isDismissed(workflowStore.activeWorkflow) &&
      !isInSubgraph.value &&
      !linearMode.value &&
      !isBuilderMode.value
  )

  function dismiss(): void {
    if (workflowStore.activeWorkflow)
      dismissals.dismiss(workflowStore.activeWorkflow)
  }

  async function askAgent(query: string): Promise<boolean> {
    const prompt = query.trim()
    if (!prompt) return false
    const opened = await agentPanel.open(prompt, () => true, 'send')
    if (opened) dismiss()
    return opened
  }

  /** Opens the agent panel with the draft in its composer, not sent. */
  async function draftToAgent(text: string): Promise<boolean> {
    const opened = await agentPanel.open(text.trim(), () => true, 'prefill')
    if (opened) dismiss()
    return opened
  }

  const agentPanelStore = useAgentPanelStore()
  const { isVisible: isAgentPanelOpen } = storeToRefs(agentPanelStore)

  /**
   * Adds text to the open agent panel's composer draft, without sending it
   * and without changing which screen the panel shows.
   */
  function addToAgentDraft(text: string): void {
    const draft = text.trim()
    if (draft) agentPanelStore.pendingCloudHandoff = draft
  }

  const checkingTemplateId = ref<string | null>(null)
  const busyTemplateId = computed(
    () => loadingTemplateId.value ?? checkingTemplateId.value
  )

  /** A template with models still to download opens on its detail first. */
  async function openTemplate(template: TemplateInfo): Promise<void> {
    if (busyTemplateId.value) return
    checkingTemplateId.value = template.name
    let bytes: number | null | undefined
    try {
      bytes = await remainingDownload(template)
    } finally {
      checkingTemplateId.value = null
    }
    // Unknown (null) also goes to the dialog, which resolves it itself.
    if (bytes === null || (bytes ?? 0) > 0) {
      openTemplateDetail(template)
      return
    }
    await openTemplateDirectly(template)
  }

  function openTemplateDetail(template: TemplateInfo): void {
    const into = startScreenLoadTarget(workflowStore.activeWorkflow, {
      isEmpty: isRootGraphEmpty.value
    })
    fitWhenSidePanelReturns(true)
    templateDialog.show('blank_canvas', {
      initialTemplate: template.name,
      ...(into && { openInto: into }),
      afterClose: () => {
        fitWhenSidePanelReturns(false)
        if (!into || isRootGraphEmpty.value) return
        void workflowStore.renameWorkflow(
          into,
          templateTabPath(
            template.name,
            (candidate) => workflowStore.getWorkflowByPath(candidate) !== null
          )
        )
      }
    })
  }

  async function openTemplateDirectly(template: TemplateInfo): Promise<void> {
    const into = startScreenLoadTarget(workflowStore.activeWorkflow, {
      isEmpty: isRootGraphEmpty.value
    })
    const result = await holdSidePanelWhileLoading(() =>
      loadWorkflowTemplate(template.name, template.sourceModule ?? 'default', {
        into
      })
    )
    if (result !== 'loaded' || !into) return
    const path = templateTabPath(
      template.name,
      (candidate) => workflowStore.getWorkflowByPath(candidate) !== null
    )
    await workflowStore.renameWorkflow(into, path)
  }

  async function openFile(
    file: File,
    source: 'file_button' | 'file_drop'
  ): Promise<void> {
    const app = useApp()
    const into = startScreenLoadTarget(workflowStore.activeWorkflow, {
      isEmpty: isRootGraphEmpty.value
    })
    try {
      const outcome = await holdSidePanelWhileLoading(() =>
        app.handleFile(file, source, { initiator: 'user', into })
      )
      if (outcome === false || !into) return
      const path = templateTabPath(
        file.name.replace(/\.\w+$/, ''),
        (candidate) => workflowStore.getWorkflowByPath(candidate) !== null
      )
      await workflowStore.renameWorkflow(into, path)
    } catch (error) {
      if (!isGraphLoadFailurePresented(error)) app.showErrorOnFileLoad(file)
    }
  }

  async function openSaved(row: SavedWorkflowRow): Promise<void> {
    if (!row.workflow) return
    const leaving = workflowStore.activeWorkflow
    // A tab left untouched (nothing on it) is closed when switching to one
    // that is already open, so empty new tabs don't pile up.
    const untouched =
      row.open && leaving?.isTemporary === true && isRootGraphEmpty.value
        ? leaving
        : undefined
    await useWorkflowService().openWorkflow(row.workflow, {
      initiator: 'user'
    })
    if (untouched && untouched !== row.workflow) {
      await useWorkflowService().closeWorkflow(untouched, {
        warnIfUnsaved: false
      })
    }
  }

  function browseAllTemplates(query = ''): void {
    templateDialog.show('blank_canvas', { initialSearch: query.trim() })
  }

  return {
    visible,
    activePath,
    canAskAgent: agentPanel.enabled,
    isOpeningAgent: agentPanel.isOpening,
    isAgentPanelOpen,
    addToAgentDraft,
    askAgent,
    draftToAgent,
    startBlank: dismiss,
    openTemplate,
    openFile,
    openSaved,
    loadingTemplateId: busyTemplateId,
    browseAllTemplates
  }
}
