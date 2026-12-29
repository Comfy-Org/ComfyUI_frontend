import type { ListProjectsResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import { clearPreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  notifyProjectNotFound,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import {
  listProjectsAtLimit,
  listProjectsByRole,
  projectAsOwner,
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import {
  BOOT_PROJECT_WAIT_MS,
  useProjectsStore,
} from '@/platform/workspace/projects/projectsStore'
import type { CreateEntry } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

async function availableStore() {
  const store = useProjectsStore()
  await store.load()
  vi.mocked(projectsApi.list).mockClear()
  return store
}

function refusal(code: string) {
  return new WorkspaceApiError('refused', 409, code)
}

beforeEach(() => {
  setSelectedProjectId(undefined)
})

describe('useProjectsStore load', () => {
  it('keeps the list and quota the server sent', async () => {
    const store = useProjectsStore()

    await store.load()

    expect(store.projects).toEqual(listProjectsByRole.owner.projects)
    expect(store.projectsInUse).toBe(true)
    expect(store.quota).toEqual(listProjectsByRole.owner.quota)
  })

  it('is available after the server lists projects', async () => {
    const store = useProjectsStore()
    expect(store.available).toBe(false)

    await expect(store.load()).resolves.toBe('loaded')

    expect(store.available).toBe(true)
  })

  it('is unavailable, with nothing reported, when the server says projects are off', async () => {
    const store = useProjectsStore()
    await store.load()
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('refused', 403, 'projects_not_available'),
    )

    await expect(store.load()).resolves.toBe('not_available')

    expect(store.available).toBe(false)
    expect(store.projects).toEqual([])
    expect(store.createEntry).toBe('hidden')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not report a load refused because the account is scheduled for deletion', async () => {
    const store = useProjectsStore()
    await store.load()
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError(
        'Account has been scheduled for deletion',
        403,
        'FORBIDDEN',
      ),
    )

    await expect(store.load()).resolves.toBe('failed')

    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports a failed load and keeps the previous list', async () => {
    const store = useProjectsStore()
    await store.load()
    vi.mocked(projectsApi.list).mockRejectedValueOnce(new Error('offline'))

    await expect(store.load()).resolves.toBe('failed')

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'failure_loading_projects' }),
    )
    expect(store.projects).toEqual(listProjectsByRole.owner.projects)
  })
})

describe('useProjectsStore across requests and workspaces', () => {
  it('keeps the newest response when an older one arrives late', async () => {
    let finishOlder: (response: ListProjectsResponse) => void = () => {}
    vi.mocked(projectsApi.list).mockReturnValueOnce(
      new Promise<ListProjectsResponse>((resolve) => {
        finishOlder = resolve
      }),
    )
    const store = useProjectsStore()
    const older = store.load()

    await expect(store.load()).resolves.toBe('loaded')
    finishOlder(listProjectsAtLimit)
    await expect(older).resolves.toBe('loaded')

    expect(store.quota).toEqual(listProjectsByRole.owner.quota)
  })

  it('forgets the previous workspace and ignores its late response', async () => {
    let finishLate: (response: ListProjectsResponse) => void = () => {}
    const store = useProjectsStore()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })
    await store.load()
    vi.mocked(projectsApi.list).mockReturnValueOnce(
      new Promise<ListProjectsResponse>((resolve) => {
        finishLate = resolve
      }),
    )
    const late = store.load()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' })
    await nextTick()
    expect(store.quota).toBeNull()
    expect(store.projects).toEqual([])
    finishLate(listProjectsAtLimit)
    await expect(late).resolves.toBe('superseded')

    expect(store.quota).toBeNull()
    expect(store.createEntry).toBe('hidden')
  })

  it('keeps the new workspace available when the old one answers off late', async () => {
    let refuseLate: (cause: unknown) => void = () => {}
    const store = useProjectsStore()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })
    vi.mocked(projectsApi.list).mockReturnValueOnce(
      new Promise<ListProjectsResponse>((_, reject) => {
        refuseLate = reject
      }),
    )
    const late = store.load()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' })
    await store.load()
    refuseLate(new WorkspaceApiError('refused', 403, 'projects_not_available'))
    await expect(late).resolves.toBe('superseded')

    expect(store.available).toBe(true)
  })

  it.for(['success', 'error'] as const)(
    'adopts a pending replacement load when an older request settles with %s first',
    async (olderOutcome) => {
      let resolveOlder: (response: ListProjectsResponse) => void = () => {}
      let rejectOlder: (cause: unknown) => void = () => {}
      let resolveNewer: (response: ListProjectsResponse) => void = () => {}
      vi.mocked(projectsApi.list)
        .mockReturnValueOnce(
          new Promise<ListProjectsResponse>((resolve, reject) => {
            resolveOlder = resolve
            rejectOlder = reject
          }),
        )
        .mockReturnValueOnce(
          new Promise<ListProjectsResponse>((resolve) => {
            resolveNewer = resolve
          }),
        )
      const store = useProjectsStore()
      const older = store.load()
      const newer = store.load()

      if (olderOutcome === 'success') {
        resolveOlder(listProjectsAtLimit)
      } else {
        rejectOlder(
          new WorkspaceApiError(
            'service unavailable',
            503,
            'service_unavailable',
          ),
        )
      }
      resolveNewer(listProjectsByRole.owner)

      await expect(older).resolves.toBe('loaded')
      await expect(newer).resolves.toBe('loaded')
      expect(reportError).not.toHaveBeenCalled()
      expect(store.available).toBe(true)
      expect(store.quota).toEqual(listProjectsByRole.owner.quota)
    },
  )

  it('asks again only after a workspace switch once Projects answered off', async () => {
    const store = useProjectsStore()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('refused', 403, 'projects_not_available'),
    )
    await store.load()
    vi.mocked(projectsApi.list).mockClear()

    await expect(store.load()).resolves.toBe('not_available')
    expect(projectsApi.list).not.toHaveBeenCalled()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' })
    await store.load()
    expect(projectsApi.list).toHaveBeenCalledOnce()
    expect(store.available).toBe(true)

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })
    await store.load()
    expect(projectsApi.list).toHaveBeenCalledTimes(2)
  })

  it('is unavailable again after a workspace switch until the server answers', async () => {
    const store = useProjectsStore()
    await store.load()
    expect(store.available).toBe(true)

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    await nextTick()

    expect(store.available).toBe(false)
  })
})

describe('useProjectsStore createEntry', () => {
  it.for<[string, ListProjectsResponse, CreateEntry]>([
    ['under the limit', listProjectsByRole.owner, 'allowed'],
    ['at the limit', listProjectsAtLimit, 'limit_reached'],
    ['without permission', listProjectsByRole.runner, 'hidden'],
  ])('is decided $0', async ([, response, expected]) => {
    vi.mocked(projectsApi.list).mockResolvedValue(response)
    const store = useProjectsStore()

    await store.load()

    expect(store.createEntry).toBe(expected)
  })

  it('is hidden before the quota is known', () => {
    expect(useProjectsStore().createEntry).toBe('hidden')
  })

  it('offers the frozen state when the plan no longer includes projects', async () => {
    vi.mocked(projectsApi.list).mockResolvedValue({
      ...listProjectsAtLimit,
      quota: {
        ...listProjectsAtLimit.quota,
        denied_reasons: { can_create: 'frozen' },
      },
    })
    const store = useProjectsStore()

    await store.load()

    expect(store.createEntry).toBe('frozen')
  })
})

describe('useProjectsStore create', () => {
  it('returns the created project and refreshes the list', async () => {
    const store = await availableStore()

    const outcome = await store.create({ name: 'Brand' })

    expect(outcome).toEqual({
      ok: true,
      project: { ...projectAsOwner, id: 'proj-created', name: 'Brand' },
    })
    expect(projectsApi.list).toHaveBeenCalledOnce()
  })

  it('returns the limit refusal and refreshes the quota', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      refusal('project_limit_reached'),
    )
    const store = await availableStore()
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsAtLimit)

    const outcome = await store.create({ name: 'Brand' })

    expect(outcome).toEqual({ ok: false, failure: { kind: 'limit_reached' } })
    expect(store.createEntry).toBe('limit_reached')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('returns a name clash without refreshing or reporting', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      refusal('project_name_taken'),
    )
    const store = await availableStore()

    const outcome = await store.create({ name: 'Studio' })

    expect(outcome).toEqual({ ok: false, failure: { kind: 'name_taken' } })
    expect(projectsApi.list).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not report a save refused because the account is scheduled for deletion', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      new WorkspaceApiError(
        'Account has been scheduled for deletion',
        403,
        'FORBIDDEN',
      ),
    )
    const store = await availableStore()

    const outcome = await store.create({ name: 'Brand' })

    expect(outcome.ok).toBe(false)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports an unexpected failure once', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(new Error('offline'))
    const store = await availableStore()

    const outcome = await store.create({ name: 'Brand' })

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: 'unknown', cause: expect.any(Error) },
    })
    expect(reportError).toHaveBeenCalledTimes(1)
  })
})

describe('useProjectsStore when projects are off', () => {
  it('refuses to create or update without calling the server', async () => {
    const store = useProjectsStore()

    const created = await store.create({ name: 'Brand' })
    const updated = await store.update('proj-studio', { name: 'x' })

    expect(created).toEqual({ ok: false, failure: { kind: 'not_available' } })
    expect(updated).toEqual(created)
    expect(projectsApi.create).not.toHaveBeenCalled()
    expect(projectsApi.update).not.toHaveBeenCalled()
  })
})

describe('useProjectsStore update', () => {
  it('sends only the changed fields to that project', async () => {
    const store = await availableStore()

    const outcome = await store.update('proj-studio', { name: 'Renamed' })

    expect(projectsApi.update).toHaveBeenCalledWith('proj-studio', {
      name: 'Renamed',
    })
    expect(outcome).toMatchObject({ ok: true, project: { name: 'Renamed' } })
  })

  it('returns the frozen refusal and refreshes so the project shows read-only', async () => {
    vi.mocked(projectsApi.update).mockRejectedValueOnce(
      new WorkspaceApiError('frozen', 403, 'project_frozen'),
    )
    const store = await availableStore()

    const outcome = await store.update('proj-frozen', { name: 'x' })

    expect(outcome).toEqual({ ok: false, failure: { kind: 'project_frozen' } })
    expect(projectsApi.list).toHaveBeenCalledOnce()
  })
})

describe('useProjectsStore selection', () => {
  async function loadedStore() {
    const store = useProjectsStore()
    await store.load()
    return store
  }

  it('starts in the default project and sends no project', async () => {
    const store = await loadedStore()

    expect(store.selectedProject?.id).toBe('proj-default')
    expect(currentProjectId()).toBeUndefined()
  })

  it('sends the project chosen, and none again for the default', async () => {
    const store = await loadedStore()

    store.select('proj-studio')
    await nextTick()
    expect(store.selectedProject?.id).toBe('proj-studio')
    expect(currentProjectId()).toBe('proj-studio')

    store.select('proj-default')
    await nextTick()
    expect(store.selectedProject?.id).toBe('proj-default')
    expect(currentProjectId()).toBeUndefined()
  })

  it('ignores a project that is not in the list', async () => {
    const store = await loadedStore()

    store.select('proj-unknown')
    await nextTick()

    expect(currentProjectId()).toBeUndefined()
  })

  it('falls back to the default when the project leaves the list', async () => {
    const store = await loadedStore()
    store.select('proj-studio')
    vi.mocked(projectsApi.list).mockResolvedValueOnce({
      ...listProjectsByRole.owner,
      projects: listProjectsByRole.owner.projects.filter(
        ({ is_default }) => is_default,
      ),
    })

    await store.load()
    await nextTick()

    expect(currentProjectId()).toBeUndefined()
  })

  it('reloads projects and falls back to default when the selected project returns 404', async () => {
    const store = await loadedStore()
    store.select('proj-studio')
    vi.mocked(projectsApi.list).mockClear()
    vi.mocked(projectsApi.list).mockResolvedValueOnce({
      ...listProjectsByRole.owner,
      projects: listProjectsByRole.owner.projects.filter(
        ({ is_default }) => is_default,
      ),
    })

    notifyProjectNotFound('proj-studio')
    notifyProjectNotFound('proj-studio')
    await vi.waitFor(() => {
      expect(currentProjectId()).toBeUndefined()
    })

    expect(projectsApi.list).toHaveBeenCalledOnce()
    expect(store.selectedProject?.id).toBe('proj-default')
  })

  it('keeps the selected project on 404 when it is still in the reloaded list', async () => {
    const store = await loadedStore()
    store.select('proj-studio')
    vi.mocked(projectsApi.list).mockClear()
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.owner)

    notifyProjectNotFound('proj-studio')
    await vi.waitFor(() => {
      expect(projectsApi.list).toHaveBeenCalledOnce()
    })

    expect(currentProjectId()).toBe('proj-studio')
    expect(store.selectedProject?.id).toBe('proj-studio')
  })

  it('falls back to the default when projects are not available', async () => {
    const store = await loadedStore()
    store.select('proj-studio')
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('refused', 403, 'projects_not_available'),
    )

    await store.load()
    await nextTick()

    expect(currentProjectId()).toBeUndefined()
  })

  it('sends the project as soon as it is chosen', async () => {
    const store = await loadedStore()

    store.select('proj-studio')

    expect(currentProjectId()).toBe('proj-studio')
  })

  it('falls back to the default on a workspace switch', async () => {
    const store = await loadedStore()
    store.select('proj-studio')

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })

    expect(currentProjectId()).toBeUndefined()
  })
})

describe('useProjectsStore when the caller may not run in the default project', () => {
  const restricted: ListProjectsResponse = {
    ...listProjectsByRole.editor,
    can_run_in_default_project: false,
    members_run_in_default_project: false,
  }

  beforeEach(() => {
    sessionStorage.clear()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    window.history.replaceState(null, '', '/')
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID)
  })

  async function loadWith(response: ListProjectsResponse) {
    const store = useProjectsStore()
    vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
    await store.load()
    return store
  }

  async function reloadWith(response: ListProjectsResponse) {
    useProjectsStore().$dispose()
    setSelectedProjectId(undefined)
    return loadWith(response)
  }

  it('starts them in their first writable named project', async () => {
    const [defaultProject, studio] = restricted.projects
    const frozen = { ...studio, id: 'proj-frozen', writable: false }

    const store = await loadWith({
      ...restricted,
      projects: [defaultProject, frozen, studio],
    })

    expect(currentProjectId()).toBe('proj-studio')
    expect(store.isDefaultProjectRunRestricted).toBe(false)
  })

  it('does not move them into another project when theirs leaves the list', async () => {
    const [defaultProject, studio] = restricted.projects
    const other = { ...studio, id: 'proj-other' }
    const store = await loadWith(restricted)

    vi.mocked(projectsApi.list).mockResolvedValueOnce({
      ...restricted,
      projects: [defaultProject, other],
    })
    await store.load()

    expect(currentProjectId()).toBeUndefined()
    expect(store.isDefaultProjectRunRestricted).toBe(true)
  })

  it('leaves them in a default project they opened themselves', async () => {
    const store = await loadWith(restricted)
    store.select('proj-default')

    vi.mocked(projectsApi.list).mockResolvedValueOnce(restricted)
    await store.load()

    expect(currentProjectId()).toBeUndefined()
    expect(store.isDefaultProjectRunRestricted).toBe(true)
  })

  it('skips a project they can write to but not run in', async () => {
    const [defaultProject, studio] = restricted.projects
    const viewOnly = {
      ...studio,
      id: 'proj-view',
      permissions: {
        ...studio.permissions,
        'project.queue': 'read' as const,
      },
    }

    await loadWith({
      ...restricted,
      projects: [defaultProject, viewOnly, studio],
    })

    expect(currentProjectId()).toBe('proj-studio')
  })

  it('keeps a default project they chose before a reload', async () => {
    const store = await loadWith(restricted)
    store.select('proj-default')

    await reloadWith(restricted)

    expect(currentProjectId()).toBeUndefined()
  })

  it('returns to the project they last picked after a reload', async () => {
    const [, studio] = restricted.projects
    const both = {
      ...restricted,
      projects: [...restricted.projects, { ...studio, id: 'proj-second' }],
    }
    const store = await loadWith(both)
    store.select('proj-second')

    await reloadWith(both)

    expect(currentProjectId()).toBe('proj-second')
  })

  it('returns to the project they started in when another now comes first', async () => {
    const [defaultProject, studio] = restricted.projects
    await loadWith(restricted)

    await reloadWith({
      ...restricted,
      projects: [defaultProject, { ...studio, id: 'proj-new' }, studio],
    })

    expect(currentProjectId()).toBe('proj-studio')
  })

  it('starts elsewhere when they can no longer run in their last project', async () => {
    const [defaultProject, studio] = restricted.projects
    const second = { ...studio, id: 'proj-second' }
    const store = await loadWith({
      ...restricted,
      projects: [defaultProject, second, studio],
    })
    store.select('proj-second')

    await reloadWith({
      ...restricted,
      projects: [defaultProject, { ...second, writable: false }, studio],
    })

    expect(currentProjectId()).toBe('proj-studio')
  })

  it.for([
    { url: '/?workflowId=wf-1', expected: undefined },
    { url: '/?workflowId=wf-1&project=proj-studio', expected: 'proj-studio' },
  ])('starts in $expected when opened at $url', async ({ url, expected }) => {
    window.history.replaceState(null, '', url)

    await loadWith(restricted)

    expect(currentProjectId()).toBe(expected)
  })

  it('does not move them when the projects answer after boot moved on', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    let answer: (response: ListProjectsResponse) => void = () => {}
    vi.mocked(projectsApi.list).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const store = useProjectsStore()
    const loading = store.load()

    const settled = store.settleBootProject()
    await vi.advanceTimersByTimeAsync(BOOT_PROJECT_WAIT_MS)
    await settled
    answer(restricted)
    await loading

    expect(currentProjectId()).toBeUndefined()
  })

  it('holds a later boot step only until the first deadline', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    vi.mocked(projectsApi.list).mockReturnValueOnce(new Promise(() => {}))
    const store = useProjectsStore()
    void store.load()
    void store.settleBootProject()
    await vi.advanceTimersByTimeAsync(BOOT_PROJECT_WAIT_MS - 1)
    const continued = vi.fn()

    void store.settleBootProject()?.then(continued)
    expect(continued).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(continued).toHaveBeenCalledOnce()
  })

  it('leaves a member who may run in the default project where they are', async () => {
    await loadWith({ ...restricted, can_run_in_default_project: true })

    expect(currentProjectId()).toBeUndefined()
  })

  it('restricts nobody when the server does not send the fact', async () => {
    const { can_run_in_default_project, ...older } = restricted

    const store = await loadWith(older as ListProjectsResponse)

    expect(currentProjectId()).toBeUndefined()
    expect(store.isDefaultProjectRunRestricted).toBe(false)
  })

  it('keeps them in the default project when they have no named project', async () => {
    const store = await loadWith({
      ...restricted,
      projects: [restricted.projects[0]],
    })

    expect(currentProjectId()).toBeUndefined()
    expect(store.isDefaultProjectRunRestricted).toBe(true)
  })
})
