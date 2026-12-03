import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTemplateModelAvailability } from '@/platform/workflow/templates/composables/useTemplateModelAvailability'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import {
  needsTemplateAssetSetup,
  offersTemplateAssetChoice,
  resolvePreparedInputAssets
} from '@/platform/workflow/templates/utils/templateAssetSetup'
import { extractTemplateModelRequirementDetails } from '@/platform/workflow/templates/utils/templateModelRequirements'
import { useApp } from '@/scripts/appInstance'
import { isGraphLoadFailurePresented } from '@/services/graphLoadFailure'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'
import { useOpenAgentPanel } from '@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import type { RecentRow } from './search/useRecentWorkflows'
import {
  fitWhenSidePanelReturns,
  holdSidePanelWhileLoading
} from './useStartScreenSidePanel'

/**
 * What the start screen's actions do. Anything that opens a workflow opens
 * it in its own tab, then closes the start screen's tab if it is still
 * empty, so the result is the same as opening it in place.
 */
export function useStartScreenActions() {
  const workflowStore = useWorkflowStore()
  const startStore = useNewTabStartStore()
  const templateDialog = useWorkflowTemplateSelectorDialog()
  const agentPanel = useOpenAgentPanel('new_tab')
  const agentPanelStore = useAgentPanelStore()
  const { isVisible: isAgentPanelOpen } = storeToRefs(agentPanelStore)
  const {
    loadWorkflowTemplate,
    prepareWorkflowTemplate,
    openPreparedWorkflowTemplate,
    discardPreparedWorkflowTemplate,
    loadingTemplateId
  } = useTemplateWorkflows()
  const { resolveAvailability } = useTemplateModelAvailability()

  /** Leaves the start screen for the blank canvas. */
  function dismiss(): void {
    startStore.dismiss(workflowStore.activeWorkflow)
  }

  /** Closes the start screen's tab once another tab took its place, if nothing was added to it. */
  async function closeIfReplaced(
    startTab: ComfyWorkflow | null
  ): Promise<void> {
    if (!startTab || workflowStore.activeWorkflow === startTab) return
    if (!startStore.isOffered(startTab)) return
    if (!startTab.isTemporary || startTab.isModified) return
    await useWorkflowService().closeWorkflow(startTab, {
      warnIfUnsaved: false
    })
  }

  /** Leaves the start screen and opens node search on the blank canvas. */
  function addNode(): void {
    dismiss()
    const searchBox = useSearchBoxStore()
    if (!searchBox.visible) searchBox.toggleVisible()
  }

  /** Sends the prompt to the agent panel as its first message. */
  async function askAgent(text: string): Promise<boolean> {
    const prompt = text.trim()
    if (!prompt) return false
    const opened = await agentPanel.open(prompt, () => true, 'send')
    if (opened) dismiss()
    return opened
  }

  /** Adds text to the open agent panel's draft, without sending it. */
  function moveToAgentDraft(text: string): void {
    const draft = text.trim()
    if (draft) agentPanelStore.pendingCloudHandoff = draft
  }

  function browseTemplates(): void {
    templateDialog.show('new_tab')
  }

  async function openRecent(row: RecentRow): Promise<void> {
    const startTab = workflowStore.activeWorkflow
    await useWorkflowService().openWorkflow(row.workflow, { initiator: 'user' })
    await closeIfReplaced(startTab)
  }

  async function openFile(file: File): Promise<void> {
    const app = useApp()
    const startTab = workflowStore.activeWorkflow
    try {
      const outcome = await holdSidePanelWhileLoading(() =>
        app.handleFile(file, 'file_button', { initiator: 'user' })
      )
      if (outcome !== false) await closeIfReplaced(startTab)
    } catch (error) {
      if (!isGraphLoadFailurePresented(error)) app.showErrorOnFileLoad(file)
    }
  }

  const checkingTemplateId = ref<string | null>(null)
  const busyTemplateId = computed(
    () => loadingTemplateId.value ?? checkingTemplateId.value
  )

  /** Whether the templates dialog would open this template on its detail view. */
  async function prepareUnlessSetupNeeded(
    template: TemplateInfo
  ): Promise<PreparedWorkflowTemplate | 'setup' | null> {
    checkingTemplateId.value = template.name
    let prepared: PreparedWorkflowTemplate | null = null
    try {
      prepared = await prepareWorkflowTemplate(
        template.name,
        template.sourceModule ?? 'default'
      )
      if (!prepared) return null
      const models = extractTemplateModelRequirementDetails(
        prepared.data.json
      ).map(({ model }) => model)
      const [availability, inputAssets] = await Promise.all([
        resolveAvailability(models),
        resolvePreparedInputAssets(prepared)
      ])
      if (!needsTemplateAssetSetup(prepared, availability, inputAssets))
        return prepared
    } catch {
      // The dialog checks again and reports what went wrong.
    } finally {
      checkingTemplateId.value = null
    }
    discardPreparedWorkflowTemplate(prepared)
    return 'setup'
  }

  /**
   * Opens a template under the templates dialog's own rule: on its detail
   * view where assets can be chosen and a model, an input asset or sample
   * inputs are missing; otherwise straight onto the canvas. The start
   * screen stays behind the dialog until a choice is made.
   */
  async function openTemplate(template: TemplateInfo): Promise<void> {
    if (busyTemplateId.value) return
    const startTab = workflowStore.activeWorkflow
    if (!offersTemplateAssetChoice()) {
      const result = await holdSidePanelWhileLoading(() =>
        loadWorkflowTemplate(template.name, template.sourceModule ?? 'default')
      )
      if (result === 'loaded') await closeIfReplaced(startTab)
      return
    }
    const prepared = await prepareUnlessSetupNeeded(template)
    if (prepared === 'setup') {
      openTemplateDetail(template, startTab)
      return
    }
    if (!prepared) return
    // Like the dialog, a direct open here leaves asset downloads to the user.
    const result = await holdSidePanelWhileLoading(() =>
      openPreparedWorkflowTemplate(prepared, { downloadAssets: false })
    )
    if (result === 'loaded') await closeIfReplaced(startTab)
  }

  function openTemplateDetail(
    template: TemplateInfo,
    startTab: ComfyWorkflow | null
  ): void {
    fitWhenSidePanelReturns(true)
    templateDialog.show('new_tab', {
      initialTemplate: template.name,
      afterClose: () => {
        fitWhenSidePanelReturns(false)
        void closeIfReplaced(startTab)
      }
    })
  }

  return {
    canAskAgent: agentPanel.enabled,
    isOpeningAgent: agentPanel.isOpening,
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
  }
}
