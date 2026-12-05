import { storeToRefs } from 'pinia'
import { computed, ref, toRaw } from 'vue'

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
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useOpenAgentPanel } from '@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'
import { hasAgentPromptDraftContent } from '@/workbench/extensions/agent/types/agentPromptDraft'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import type { RecentRow } from './search/useRecentWorkflows'
import {
  fitWhenSidePanelReturns,
  holdSidePanelWhileLoading
} from './useStartScreenSidePanel'

/** What the start screen's actions do. */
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

  function dismiss(): void {
    startStore.dismiss(workflowStore.activeWorkflow)
  }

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

  async function askAgent(draft: AgentPromptDraft): Promise<boolean> {
    const trimmed = { ...draft, text: draft.text.trim() }
    if (!hasAgentPromptDraftContent(trimmed)) return false
    const startTab = workflowStore.activeWorkflow
    const opened = await agentPanel.open(
      trimmed,
      () => toRaw(workflowStore.activeWorkflow) === toRaw(startTab),
      'send'
    )
    if (opened) startStore.dismiss(startTab)
    return opened
  }

  async function openAgentSkills(): Promise<void> {
    if (await agentPanel.open()) agentPanelStore.view = { screen: 'skills' }
  }

  async function withAgentConsent(onAccept: () => void): Promise<void> {
    await useAgentConsent().withConsent('button_click', onAccept)
  }

  function isAgentConsented(): boolean {
    return useAgentConsent().accepted.value
  }

  function showTemplateDialog(
    startTab: ComfyWorkflow | null,
    initialTemplate?: string
  ): void {
    fitWhenSidePanelReturns(true)
    templateDialog.show('new_tab', {
      initialTemplate,
      afterClose: () => {
        if (toRaw(workflowStore.activeWorkflow) === toRaw(startTab))
          fitWhenSidePanelReturns(false)
        void closeIfReplaced(startTab)
      }
    })
  }

  function browseTemplates(): void {
    showTemplateDialog(workflowStore.activeWorkflow)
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

  async function needsSetup(
    prepared: PreparedWorkflowTemplate
  ): Promise<boolean> {
    const models = extractTemplateModelRequirementDetails(
      prepared.data.json
    ).map(({ model }) => model)
    const [availability, inputAssets] = await Promise.all([
      resolveAvailability(models),
      resolvePreparedInputAssets(prepared)
    ])
    return needsTemplateAssetSetup(prepared, availability, inputAssets)
  }

  async function prepareUnlessSetupNeeded(
    template: TemplateInfo
  ): Promise<PreparedWorkflowTemplate | 'setup' | null> {
    checkingTemplateId.value = template.name
    try {
      const prepared = await prepareWorkflowTemplate(
        template.name,
        template.sourceModule ?? 'default'
      )
      if (!prepared) return null
      if (!(await needsSetup(prepared).catch(() => true))) return prepared
      discardPreparedWorkflowTemplate(prepared)
      return 'setup'
    } finally {
      checkingTemplateId.value = null
    }
  }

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
      showTemplateDialog(startTab, template.name)
      return
    }
    if (!prepared) return
    const result = await holdSidePanelWhileLoading(() =>
      openPreparedWorkflowTemplate(prepared, { downloadAssets: false })
    )
    if (result === 'loaded') await closeIfReplaced(startTab)
  }

  return {
    canAskAgent: agentPanel.enabled,
    isOpeningAgent: agentPanel.isOpening,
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
  }
}
