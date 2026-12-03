import { storeToRefs } from 'pinia'
import { computed, effectScope, onScopeDispose, ref, watch } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTemplateModelAvailability } from '@/platform/workflow/templates/composables/useTemplateModelAvailability'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import {
  needsTemplateAssetSetup,
  offersTemplateAssetChoice,
  resolvePreparedInputAssets
} from '@/platform/workflow/templates/utils/templateAssetSetup'
import { extractTemplateModelRequirementDetails } from '@/platform/workflow/templates/utils/templateModelRequirements'
import { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'
import { isGraphLoadFailurePresented } from '@/services/graphLoadFailure'
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useOpenAgentPanel } from '@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { startScreenLoadTarget, templateTabPath } from './startScreenLoad'
import {
  fitWhenSidePanelReturns,
  holdSidePanelWhileLoading
} from './prototype/startScreenSidePanel'
import { runWithAgentConsent } from './agentConsentGate'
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
  const {
    loadWorkflowTemplate,
    prepareWorkflowTemplate,
    openPreparedWorkflowTemplate,
    discardPreparedWorkflowTemplate,
    loadingTemplateId
  } = useTemplateWorkflows()
  const { resolveAvailability: resolveModelAvailability } =
    useTemplateModelAvailability()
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

  const agentConsent = useAgentConsent()

  /**
   * Runs `onAccept` once the user has agent consent, showing main's consent
   * dialog first when they have not given it. Declining or closing the
   * dialog runs nothing, and the agent panel is left alone either way.
   */
  function withAgentConsent(onAccept: () => void): Promise<void> {
    return runWithAgentConsent(
      {
        enabled: agentPanel.enabled.value,
        accepted: agentConsent.accepted.value,
        withConsent: (accept) =>
          agentConsent.withConsent('button_click', accept)
      },
      onAccept
    )
  }

  /** Leaves the start screen and opens node search on the blank canvas. */
  function addNode(): void {
    dismiss()
    const searchBox = useSearchBoxStore()
    if (!searchBox.visible) searchBox.toggleVisible()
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

  /**
   * Opens a template the way the templates dialog does: on its detail view
   * when the dialog would show it (missing models or input assets, or sample
   * inputs, where assets can be chosen), otherwise straight onto the canvas.
   */
  async function openTemplate(template: TemplateInfo): Promise<void> {
    if (busyTemplateId.value) return
    if (!offersTemplateAssetChoice()) {
      await openTemplateDirectly(template)
      return
    }
    checkingTemplateId.value = template.name
    let prepared: PreparedWorkflowTemplate | null = null
    let needsSetup: boolean
    try {
      prepared = await prepareWorkflowTemplate(
        template.name,
        template.sourceModule ?? 'default'
      )
      if (!prepared) return
      const models = extractTemplateModelRequirementDetails(
        prepared.data.json
      ).map(({ model }) => model)
      const [availability, inputAssets] = await Promise.all([
        resolveModelAvailability(models),
        resolvePreparedInputAssets(prepared)
      ])
      needsSetup = needsTemplateAssetSetup(prepared, availability, inputAssets)
    } catch {
      // The dialog checks again and reports what went wrong.
      needsSetup = true
    } finally {
      checkingTemplateId.value = null
    }
    if (needsSetup) {
      discardPreparedWorkflowTemplate(prepared)
      openTemplateDetail(template)
      return
    }
    if (prepared) await openTemplateDirectly(template, prepared)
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

  async function openTemplateDirectly(
    template: TemplateInfo,
    prepared?: PreparedWorkflowTemplate
  ): Promise<void> {
    const into = startScreenLoadTarget(workflowStore.activeWorkflow, {
      isEmpty: isRootGraphEmpty.value
    })
    // Like the dialog, a direct open here leaves asset downloads to the user.
    const result = await holdSidePanelWhileLoading(() =>
      prepared
        ? openPreparedWorkflowTemplate(prepared, {
            downloadAssets: false,
            into
          })
        : loadWorkflowTemplate(
            template.name,
            template.sourceModule ?? 'default',
            { into }
          )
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
    addNode,
    withAgentConsent,
    openTemplate,
    openFile,
    openSaved,
    loadingTemplateId: busyTemplateId,
    browseAllTemplates
  }
}
