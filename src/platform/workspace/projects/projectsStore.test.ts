import type { ListProjectsResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import {
  listProjectsAtLimit,
  listProjectsByRole,
  projectAsOwner
} from '@/platform/workspace/api/__fixtures__/projects'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useWorkspaceAuthStore } from '@/platform/workspace/stores/workspaceAuthStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import type { CreateEntry } from '@/platform/workspace/projects/projectsStore'
import { stubFirebaseAuthHarness } from '@/utils/__tests__/stubAccountIdentityPort'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('firebase/auth'), { spy: true })

function refusal(code: string) {
  return new WorkspaceApiError('refused', 409, code)
}

beforeEach(() => {
  stubFirebaseAuthHarness()
  vi.mocked(useFeatureFlags().flags).projectsEnabled = true
})

describe('useProjectsStore load', () => {
  it('keeps the list and quota the server sent', async () => {
    const store = useProjectsStore()

    await store.load()

    expect(store.projects).toEqual(listProjectsByRole.owner.projects)
    expect(store.projectsInUse).toBe(true)
    expect(store.quota).toEqual(listProjectsByRole.owner.quota)
  })

  it('does not call the server when projects are off', async () => {
    vi.mocked(useFeatureFlags().flags).projectsEnabled = false
    const store = useProjectsStore()

    await store.load()

    expect(projectsApi.list).not.toHaveBeenCalled()
    expect(store.projects).toEqual([])
  })

  it('reports a failed load and keeps the previous list', async () => {
    const store = useProjectsStore()
    await store.load()
    vi.mocked(projectsApi.list).mockRejectedValueOnce(new Error('offline'))

    await store.load()

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'failure_loading_projects' })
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
      })
    )
    const store = useProjectsStore()
    const older = store.load()

    await store.load()
    finishOlder(listProjectsAtLimit)
    await older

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
      })
    )
    const late = store.load()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' })
    await nextTick()
    expect(store.quota).toBeNull()
    expect(store.projects).toEqual([])
    finishLate(listProjectsAtLimit)
    await late

    expect(store.quota).toBeNull()
    expect(store.createEntry).toBe('hidden')
  })
})

describe('useProjectsStore createEntry', () => {
  it.for<[string, ListProjectsResponse, CreateEntry]>([
    ['under the limit', listProjectsByRole.owner, 'allowed'],
    ['at the limit', listProjectsAtLimit, 'limit_reached'],
    ['without permission', listProjectsByRole.runner, 'hidden']
  ])('is decided $0', async ([, response, expected]) => {
    vi.mocked(projectsApi.list).mockResolvedValue(response)
    const store = useProjectsStore()

    await store.load()

    expect(store.createEntry).toBe(expected)
  })

  it('is hidden when projects are turned off', async () => {
    const store = useProjectsStore()
    await store.load()

    vi.mocked(useFeatureFlags().flags).projectsEnabled = false

    expect(store.createEntry).toBe('hidden')
  })

  it('is hidden before the quota is known', () => {
    expect(useProjectsStore().createEntry).toBe('hidden')
  })

  it('offers the frozen state when the plan no longer includes projects', async () => {
    vi.mocked(projectsApi.list).mockResolvedValue({
      ...listProjectsAtLimit,
      quota: {
        ...listProjectsAtLimit.quota,
        denied_reasons: { can_create: 'frozen' }
      }
    })
    const store = useProjectsStore()

    await store.load()

    expect(store.createEntry).toBe('frozen')
  })
})

describe('useProjectsStore create', () => {
  it('returns the created project and refreshes the list', async () => {
    const store = useProjectsStore()

    const outcome = await store.create({ name: 'Brand' })

    expect(outcome).toEqual({
      ok: true,
      project: { ...projectAsOwner, id: 'proj-created', name: 'Brand' }
    })
    expect(projectsApi.list).toHaveBeenCalledOnce()
  })

  it('returns the limit refusal and refreshes the quota', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      refusal('project_limit_reached')
    )
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsAtLimit)
    const store = useProjectsStore()

    const outcome = await store.create({ name: 'Brand' })

    expect(outcome).toEqual({ ok: false, failure: { kind: 'limit_reached' } })
    expect(store.createEntry).toBe('limit_reached')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('returns a name clash without refreshing or reporting', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(
      refusal('project_name_taken')
    )
    const store = useProjectsStore()

    const outcome = await store.create({ name: 'Studio' })

    expect(outcome).toEqual({ ok: false, failure: { kind: 'name_taken' } })
    expect(projectsApi.list).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports an unexpected failure once', async () => {
    vi.mocked(projectsApi.create).mockRejectedValueOnce(new Error('offline'))
    const store = useProjectsStore()

    const outcome = await store.create({ name: 'Brand' })

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: 'unknown', cause: expect.any(Error) }
    })
    expect(reportError).toHaveBeenCalledTimes(1)
  })
})

describe('useProjectsStore when projects are off', () => {
  it('refuses to create or update without calling the server', async () => {
    vi.mocked(useFeatureFlags().flags).projectsEnabled = false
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
    const store = useProjectsStore()

    const outcome = await store.update('proj-studio', { name: 'Renamed' })

    expect(projectsApi.update).toHaveBeenCalledWith('proj-studio', {
      name: 'Renamed'
    })
    expect(outcome).toMatchObject({ ok: true, project: { name: 'Renamed' } })
  })

  it('returns the frozen refusal and refreshes so the project shows read-only', async () => {
    vi.mocked(projectsApi.update).mockRejectedValueOnce(
      new WorkspaceApiError('frozen', 403, 'project_frozen')
    )
    const store = useProjectsStore()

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
        ({ is_default }) => is_default
      )
    })

    await store.load()
    await nextTick()

    expect(currentProjectId()).toBeUndefined()
  })

  it('falls back to the default when projects are not available', async () => {
    const store = await loadedStore()
    store.select('proj-studio')
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('refused', 403, 'projects_not_available')
    )

    await store.load()
    await nextTick()

    expect(currentProjectId()).toBeUndefined()
  })

  it('falls back to the default when projects are turned off', async () => {
    const store = await loadedStore()
    store.select('proj-studio')

    vi.mocked(useFeatureFlags().flags).projectsEnabled = false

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

  it('falls back to the default when the workspace context is cleared', async () => {
    const authStore = useWorkspaceAuthStore()
    Object.assign(authStore, { currentWorkspace: { id: 'ws-team' } })
    const store = await loadedStore()
    store.select('proj-studio')

    Object.assign(authStore, { currentWorkspace: null })

    expect(currentProjectId()).toBeUndefined()
  })
})
