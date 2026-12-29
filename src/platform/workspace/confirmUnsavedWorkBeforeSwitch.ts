import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { t } from '@/i18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { trackUnsavedDialogResolved } from '@/platform/workspace/projects/projectsTelemetry'
import { showUnsavedWorkDialog } from '@/platform/workspace/showUnsavedWorkDialog'

/** Open workflows with changes a switch reload would leave unsaved. */
export function unsavedWorkflows(): ComfyWorkflow[] {
  return useWorkflowStore().modifiedWorkflows.filter(
    (workflow) => workflow.isLoaded,
  )
}

const PROMPT_KEYS = {
  switch: {
    title: 'deploymentSwitcher.unsaved.title',
    message: 'deploymentSwitcher.unsaved.message',
    deny: 'deploymentSwitcher.unsaved.switchWithoutSaving',
    confirm: 'deploymentSwitcher.unsaved.saveAndSwitch',
  },
  reload: {
    title: 'deploymentSwitcher.unsaved.reloadTitle',
    message: 'deploymentSwitcher.unsaved.reloadMessage',
    deny: 'deploymentSwitcher.unsaved.reloadWithoutSaving',
    confirm: 'deploymentSwitcher.unsaved.saveAndReload',
  },
  project: {
    title: 'deploymentSwitcher.unsaved.title',
    message: 'projects.switcher.unsaved.message',
    secondaryMessage: 'projects.switcher.unsaved.tabsStayWithProject',
    deny: 'deploymentSwitcher.unsaved.switchWithoutSaving',
    confirm: 'deploymentSwitcher.unsaved.saveAndSwitch',
  },
}

export interface UnsavedWorkPrompt {
  reload?: boolean
  project?: boolean
  onDiscard?: (workflows: ComfyWorkflow[]) => void
  onSaveFailed?: () => void
}

function promptKind({ reload, project }: UnsavedWorkPrompt) {
  if (reload) return 'reload'
  return project ? 'project' : 'switch'
}

function tabsReturnHint(kind: keyof typeof PROMPT_KEYS): string | undefined {
  if (kind === 'project') return undefined
  return useSettingStore().get('Comfy.Workflow.Persist')
    ? t('deploymentSwitcher.unsaved.tabsReturn')
    : undefined
}

let askInFlight: Promise<boolean> | null = null

/** Asks to save unsaved workflows before a switch or reload; false to stay put. */
export function confirmUnsavedWorkBeforeSwitch(
  deployment: string,
  prompt: UnsavedWorkPrompt = {},
): Promise<boolean> {
  if (askInFlight) return Promise.resolve(false)
  askInFlight = withToastsHeld(() => askThenSave(deployment, prompt)).finally(
    () => {
      askInFlight = null
    },
  )
  return askInFlight
}

async function withToastsHeld<T>(ask: () => Promise<T>): Promise<T> {
  if (unsavedWorkflows().length === 0) return ask()
  const release = useToast().hold()
  try {
    return await ask()
  } finally {
    release()
  }
}

async function saveUnsavedWorkflows(
  workflows: ComfyWorkflow[],
  onSaveFailed?: () => void,
): Promise<boolean> {
  const workflowService = useWorkflowService()
  const save = useErrorHandling().wrapWithErrorHandlingAsync(
    (workflow: ComfyWorkflow) => workflowService.saveWorkflow(workflow),
  )
  for (const workflow of workflows) {
    const saved = await save(workflow)
    if (saved !== true) {
      if (saved === undefined) onSaveFailed?.()
      return false
    }
  }
  return true
}

async function askThenSave(
  target: string,
  prompt: UnsavedWorkPrompt,
): Promise<boolean> {
  const workflows = unsavedWorkflows()
  if (workflows.length === 0) return true
  const kind = promptKind(prompt)
  const keys = PROMPT_KEYS[kind]
  const confirmed = await showUnsavedWorkDialog({
    title: t(keys.title),
    message: t(
      keys.message,
      { deployment: target },
      { escapeParameter: false },
    ),
    secondaryMessage:
      'secondaryMessage' in keys ? t(keys.secondaryMessage) : undefined,
    itemList: workflows.map((workflow) => workflow.path),
    hint: tabsReturnHint(kind),
    denyLabel: t(keys.deny),
    confirmLabel: t(keys.confirm),
  })
  if (kind === 'project') {
    const choice =
      confirmed === null
        ? 'stay'
        : confirmed
          ? 'save_and_switch'
          : 'switch_without_saving'
    trackUnsavedDialogResolved(choice, workflows.length)
  }
  if (confirmed === null) return false
  if (!confirmed) {
    prompt.onDiscard?.(workflows)
    return true
  }
  return saveUnsavedWorkflows(workflows, prompt.onSaveFailed)
}

export function switchReloadNote(): string {
  return useSettingStore().get('Comfy.Workflow.Persist')
    ? t('deploymentSwitcher.switchingNote')
    : t('deploymentSwitcher.switchingNoteWithoutDrafts')
}
