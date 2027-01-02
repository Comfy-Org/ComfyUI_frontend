import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { i18n } from '@/i18n'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { handledDefaultProjectRunNotPermitted } from '@/platform/workspace/defaultProjectRunNotPermitted'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'

vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/composables/useAppMode'))
vi.mock(import('firebase/auth'))

const { t } = i18n.global

function refusal(code: string, status = 403) {
  return new PromptExecutionError(
    {
      error: {
        type: 'DEFAULT_PROJECT_RUN_NOT_PERMITTED',
        code,
        message: 'refused',
      },
    },
    status,
  )
}

const NOT_PERMITTED = 'default_project_run_not_permitted'

describe('handledDefaultProjectRunNotPermitted', () => {
  beforeEach(async () => {
    setSelectedProjectId(undefined)
    vi.mocked(useAppMode, { partial: true }).mockReturnValue({
      isAppMode: computed(() => false),
      setMode: vi.fn(),
    })
    await useProjectsStore().load()
    useProjectsStore().switcherMounts = 1
  })

  const defaultOnly = {
    ...listProjectsByRole.editor,
    projects: [listProjectsByRole.editor.projects[0]],
  }

  it.for([
    ['another code', refusal('permission_denied')],
    ['another status', refusal(NOT_PERMITTED, 400)],
    ['another error', new Error('offline')],
  ] as const)('ignores %s', ([, error]) => {
    expect(handledDefaultProjectRunNotPermitted(error)).toBe(false)
    expect(useToast().toasts).toEqual([])
  })

  it('explains the refusal, offers the switcher and reloads projects', async () => {
    vi.mocked(projectsApi.list).mockClear()

    expect(handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))).toBe(
      true,
    )

    const [toast] = useToast().toasts
    expect(toast.title).toBe(t('projects.defaultRunRestricted.message'))
    await toast.actions[0].onClick()
    expect(useProjectsStore().switcherOpenAsks).toBe(1)
    expect(projectsApi.list).toHaveBeenCalledOnce()
  })

  it('clears the warning once the member switches project', async () => {
    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))
    expect(useToast().toasts).toHaveLength(1)

    useProjectsStore().select('proj-studio')
    await nextTick()

    expect(useToast().toasts).toEqual([])
  })

  it('offers no switch in app mode, where the switcher is not on screen', () => {
    vi.mocked(useAppMode, { partial: true }).mockReturnValue({
      isAppMode: computed(() => true),
    })

    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))

    const [toast] = useToast().toasts
    expect(toast.title).toBe(t('projects.defaultRunRestricted.message'))
    expect(toast.actions).toEqual([])
  })

  it('leaves focus mode to open the switcher from a warning shown earlier', async () => {
    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))
    useWorkspaceStore().focusMode = true

    await useToast().toasts[0].actions[0].onClick()

    expect(useWorkspaceStore().focusMode).toBe(false)
    expect(useProjectsStore().switcherOpenAsks).toBe(1)
  })

  it('keeps the same warning instance when the reload refreshes it', async () => {
    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))
    const [{ instance }] = useToast().toasts
    const update = vi.spyOn(useToast(), 'update')

    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledOnce()
    })

    expect(useToast().toasts[0].instance).toBe(instance)
  })

  it('offers no switch when no switcher is mounted, as in focus mode', () => {
    useProjectsStore().switcherMounts = 0

    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))

    expect(useToast().toasts[0].actions).toEqual([])
  })

  it('updates the shown warning from the reloaded list', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(defaultOnly)

    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))

    await vi.waitFor(() => {
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          title: t('projects.defaultRunRestricted.noProjectMessage'),
          actions: [],
        }),
      ])
    })
  })

  it('does not bring back a warning closed during the reload', async () => {
    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))
    useToast().dismissAll()

    await useProjectsStore().ensureLoaded()
    await vi.waitFor(() => {
      expect(projectsApi.list).toHaveBeenCalledTimes(2)
    })

    expect(useToast().toasts).toEqual([])
  })

  it('offers no switch to a member with no named project', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(defaultOnly)
    await useProjectsStore().load()

    handledDefaultProjectRunNotPermitted(refusal(NOT_PERMITTED))

    const [toast] = useToast().toasts
    expect(toast.title).toBe(
      t('projects.defaultRunRestricted.noProjectMessage'),
    )
    expect(toast.actions).toEqual([])
  })
})
