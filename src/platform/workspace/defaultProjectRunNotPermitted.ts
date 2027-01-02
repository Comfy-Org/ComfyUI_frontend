import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { nextTick, watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { t } from '@/i18n'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { createToastId } from '@/types/toastId'

const TOAST_ID = createToastId()

function isDefaultProjectRunRefusal(error: unknown): boolean {
  if (!(error instanceof PromptExecutionError) || error.status !== 403) {
    return false
  }
  const body: unknown = error.response.error
  return (
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    body.code === 'default_project_run_not_permitted'
  )
}

/** The user may have entered focus or app mode since the warning was shown. */
async function openSwitcher(): Promise<void> {
  const { isAppMode, setMode } = useAppMode()
  if (isAppMode.value) setMode('graph')
  useWorkspaceStore().focusMode = false
  await nextTick()
  useProjectsStore().requestSwitcherOpen()
}

function guidance() {
  const projectsStore = useProjectsStore()
  const hasProject = projectsStore.runnableNamedProject !== undefined
  // No switcher is mounted in focus mode, and app mode hides it.
  const canOpenSwitcher =
    hasProject &&
    projectsStore.switcherMounts > 0 &&
    !useAppMode().isAppMode.value
  return {
    title: t(
      hasProject
        ? 'projects.defaultRunRestricted.message'
        : 'projects.defaultRunRestricted.noProjectMessage',
    ),
    actions: canOpenSwitcher
      ? [
          {
            label: t('projects.defaultRunRestricted.switchProject'),
            onClick: openSwitcher,
          },
        ]
      : [],
  }
}

/** Explains a run refused in the default project and offers the project switcher. */
export function handledDefaultProjectRunNotPermitted(error: unknown): boolean {
  if (!isDefaultProjectRunRefusal(error)) return false
  const { title, actions } = guidance()
  useToast().warning(title, { id: TOAST_ID, actions })
  watch(currentProjectId, () => useToast().dismiss(TOAST_ID), { once: true })
  // The refusal can mean the loaded list is out of date.
  void useProjectsStore()
    .load()
    .then((outcome) => {
      if (outcome === 'loaded') useToast().update(TOAST_ID, guidance())
    })
  return true
}
