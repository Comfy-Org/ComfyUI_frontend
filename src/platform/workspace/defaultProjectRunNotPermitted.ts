import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { t } from '@/i18n'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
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

function explainRefusal(): void {
  const projectsStore = useProjectsStore()
  const hasProject = projectsStore.runnableNamedProject !== undefined
  // No switcher is mounted in focus mode, and app mode hides it.
  const canOpenSwitcher =
    hasProject &&
    projectsStore.switcherMounts > 0 &&
    !useAppMode().isAppMode.value
  useToast().warning(
    t(
      hasProject
        ? 'projects.defaultRunRestricted.message'
        : 'projects.defaultRunRestricted.noProjectMessage',
    ),
    {
      id: TOAST_ID,
      ...(canOpenSwitcher && {
        action: {
          label: t('projects.defaultRunRestricted.switchProject'),
          onClick: projectsStore.requestSwitcherOpen,
        },
      }),
    },
  )
}

/** Explains a run refused in the default project and offers the project switcher. */
export function handledDefaultProjectRunNotPermitted(error: unknown): boolean {
  if (!isDefaultProjectRunRefusal(error)) return false
  explainRefusal()
  // The refusal can mean the loaded list is out of date.
  void useProjectsStore()
    .load()
    .then((outcome) => {
      const stillShown = useToast().toasts.some(({ id }) => id === TOAST_ID)
      if (outcome === 'loaded' && stillShown) explainRefusal()
    })
  return true
}
