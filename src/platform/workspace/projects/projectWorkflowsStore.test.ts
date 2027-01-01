import type {
  WorkflowResponse,
  WorkflowVersionContentResponse,
  WorkflowVersionResponse,
} from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { createApp, defineComponent, nextTick } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { i18n } from '@/i18n'
import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  onProjectNotFound,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { DraftPayloadBackend } from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  draftPayloadStorage,
  hydrateDraftPayloads,
  resetDraftPayloadStoreForTests,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { useWorkflowPersistenceV2 } from '@/platform/workflow/persistence/composables/useWorkflowPersistenceV2'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { checkpointWorkflowRecovery } from '@/platform/workflow/persistence/workflowRecovery'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  clearUnrecoveredDraftPaths,
  isUnrecoveredDraftPath,
  markUnrecoveredDraftPaths,
} from '@/platform/workspace/projects/projectSwitchState'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  clearProjectWorkflowMeta,
  getProjectWorkflowMeta,
  projectWorkflowDraftKey,
  projectWorkflowRunIds,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import {
  formatProjectWorkflowError,
  projectWorkflowsApi,
} from '@/platform/workspace/projects/projectWorkflowsApi'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import { useApp } from '@/scripts/appInstance'
import { ChangeTracker } from '@/scripts/changeTracker'
import { defaultGraph } from '@/scripts/defaultGraph'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('firebase/auth'), { spy: true })
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/confirmUnsavedWorkBeforeSwitch'), {
  spy: true,
})
vi.mock(import('@/platform/workspace/projects/projectWorkflowsApi'), {
  spy: true,
})
vi.mock(import('@vueuse/router'), async () => {
  const { ref } = await import('vue')
  return { useRouteHash: () => ref('') }
})
vi.mock(
  import('@/platform/workflow/sharing/composables/useSharedWorkflowUrlLoader'),
  () => ({
    useSharedWorkflowUrlLoader: () => ({
      loadSharedWorkflowFromUrl: vi.fn().mockResolvedValue('not-present'),
    }),
  }),
)
vi.mock<unknown>(
  import('@/platform/auth/composables/useCurrentUser'),
  async () => {
    const { computed } = await import('vue')
    return {
      useCurrentUser: () => ({
        isAuthInitialized: computed(() => true),
        onUserResolved: vi.fn(),
        onUserLogout: vi.fn(),
      }),
    }
  },
)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function row(
  id: string,
  name: string,
  overrides: Partial<WorkflowResponse> = {},
): WorkflowResponse {
  return {
    id,
    name,
    latest_version: 2,
    project_id: 'proj-studio',
    created_at: '2026-01-01T00:00:00Z',
    created_by: 'u-alice',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

async function enableProjectsAndSelect(projectId?: string) {
  vi.mocked(projectsApi.list).mockResolvedValueOnce(
    structuredClone(listProjectsByRole.owner),
  )
  const projectsStore = useProjectsStore()
  await projectsStore.load()
  if (projectId) projectsStore.select(projectId)
}

function draftExtra(
  draftStore: ReturnType<typeof useWorkflowDraftStoreV2>,
  path: string,
): unknown {
  return JSON.parse(draftStore.getDraft(path)?.data ?? '{}').extra
}

function confirmEveryDialog() {
  return vi
    .spyOn(useDialogStore(), 'showDialog')
    .mockImplementation(({ props }) => {
      if (
        props &&
        'onConfirm' in props &&
        typeof props.onConfirm === 'function'
      )
        props.onConfirm(true)
      return fromPartial({})
    })
}

function createPersistenceTestHarness(
  store: ReturnType<typeof useWorkflowStore>,
  { createBlankOnEmpty = false } = {},
) {
  let currentGraph = structuredClone(defaultGraph)
  const graphChangedHandlers: Array<() => void> = []
  const apiEvents: EventTarget = api
  vi.spyOn(apiEvents, 'addEventListener').mockImplementation(
    (type, listener) => {
      if (type === 'graphChanged' && typeof listener === 'function') {
        graphChangedHandlers.push(() => listener(new Event('graphChanged')))
      }
    },
  )
  vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
    fromPartial({ serialize: () => currentGraph }),
  )
  vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
    fromPartial({ read_only: false }),
  )
  vi.spyOn(app, 'loadGraphData').mockImplementation(
    async (_graphData, _clean, _restoreView, workflow) => {
      if (typeof workflow === 'object' && workflow !== null) {
        await store.openWorkflow(workflow)
        return true
      }
      if (createBlankOnEmpty) {
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
      }
      return true
    },
  )

  let persistence!: ReturnType<typeof useWorkflowPersistenceV2>
  const PersistenceHost = defineComponent({
    setup() {
      persistence = useWorkflowPersistenceV2()
      return () => null
    },
  })
  const hostApp = createApp(PersistenceHost)
  const activePinia = getActivePinia()
  if (activePinia) hostApp.use(activePinia)
  hostApp.use(i18n)
  hostApp.mount(document.createElement('div'))

  function flushAutosave(graph: typeof defaultGraph) {
    currentGraph = graph
    for (const handler of graphChangedHandlers) handler()
    window.dispatchEvent(new Event('pagehide'))
  }

  return {
    persistence,
    flushAutosave,
    unmount: () => hostApp.unmount(),
  }
}

beforeEach(() => {
  stubFirebaseAuthHarness()
  clearProjectWorkflowMeta()
  setSelectedProjectId(undefined)
  useWorkflowStore().provideChangeTracker(ChangeTracker)
  vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])
  vi.mocked(api.getUserData).mockResolvedValue(
    new Response(null, { status: 404 }),
  )
  vi.mocked(api.storeUserData).mockResolvedValue(
    new Response(
      JSON.stringify({
        path: 'workflows/default.json',
        modified: 100,
        size: 20,
      }),
      { status: 200 },
    ),
  )
  vi.mocked(api.moveUserData).mockResolvedValue(
    new Response(
      JSON.stringify({
        path: 'workflows/renamed.json',
        modified: 200,
        size: 20,
      }),
      { status: 200 },
    ),
  )
  vi.mocked(api.deleteUserData).mockResolvedValue(
    new Response(null, { status: 204 }),
  )
  vi.mocked(projectWorkflowsApi.list).mockResolvedValue([])
})

afterEach(() => {
  clearProjectWorkflowMeta()
  setSelectedProjectId(undefined)
})

describe('project workflows panel integration', () => {
  it('uses /api/userdata when Projects is off even if a project id is set', async () => {
    setSelectedProjectId('proj-studio')
    vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
      { path: 'legacy.json', modified: 1000, size: 42 },
    ])

    const store = useWorkflowStore()
    await store.syncWorkflows()

    expect(useProjectsStore().available).toBe(false)
    expect(api.listUserDataFullInfo).toHaveBeenCalledWith('workflows')
    expect(projectWorkflowsApi.list).not.toHaveBeenCalled()
    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/legacy.json',
    ])
  })

  it('keeps using /api/userdata in the default project when Projects is available', async () => {
    await enableProjectsAndSelect()
    vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
      { path: 'default-flow.json', modified: 1000, size: 42 },
    ])

    const store = useWorkflowStore()
    await store.syncWorkflows()

    expect(useProjectsStore().available).toBe(true)
    expect(api.listUserDataFullInfo).toHaveBeenCalledWith('workflows')
    expect(projectWorkflowsApi.list).not.toHaveBeenCalled()
    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/default-flow.json',
    ])
  })

  it('lists workflows through /api/workflows in a non-default project', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'campaign/hero'),
      row('wf-2', 'portrait-app', { default_view: 'app' }),
    ])

    const store = useWorkflowStore()
    await store.syncWorkflows()

    expect(projectWorkflowsApi.list).toHaveBeenCalledOnce()
    expect(api.listUserDataFullInfo).not.toHaveBeenCalled()
    const paths = store.persistedWorkflows.map((w) => w.path)
    expect(paths).toHaveLength(2)
    expect(paths).toEqual(
      expect.arrayContaining([
        'workflows/campaign/hero.json',
        'workflows/portrait-app.app.json',
      ]),
    )
  })

  async function reopenAfterTimeout() {
    await enableProjectsAndSelect('proj-studio')
    const details = row('wf-1', 'relight', { latest_version: 1 })
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([details])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath('workflows/relight.json')
    assert.exists(workflow)

    const pending = deferred<WorkflowVersionContentResponse>()
    const initial = {
      id: 'ver-1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    }
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(details)
    vi.mocked(projectWorkflowsApi.getContent)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(initial)
    await expect(workflow.load({ contentTimeoutMs: 1 })).rejects.toThrow(
      /timed out/i,
    )
    store.activeWorkflow = await workflow.load()

    let serverVersion = 1
    vi.mocked(projectWorkflowsApi.saveVersion).mockImplementation(
      async (_, payload) => {
        if (payload.base_version !== serverVersion)
          throw new WorkspaceApiError(
            'Version conflict',
            409,
            'version_conflict',
          )
        serverVersion++
        return {
          ...initial,
          id: `ver-${serverVersion}`,
          version: serverVersion,
          latest_version: serverVersion,
        }
      },
    )
    return {
      save: () => store.saveWorkflow(workflow),
      teammateSave: () => {
        serverVersion++
      },
      async finishStartup(lateVersion: number) {
        pending.resolve({
          ...initial,
          version: lateVersion,
          id: `ver-${lateVersion}`,
        })
        await new Promise((resolve) => setTimeout(resolve, 0))
      },
    }
  }

  it('ignores late startup v1 after saving v2 and allows another save', async () => {
    const { save, finishStartup } = await reopenAfterTimeout()
    await save()
    await finishStartup(1)
    await save()
    expect(projectWorkflowsApi.saveVersion).toHaveBeenLastCalledWith(
      'wf-1',
      expect.objectContaining({ base_version: 2 }),
    )
  })

  it('ignores late startup v2 and detects a teammate edit after opening v1', async () => {
    const { save, finishStartup, teammateSave } = await reopenAfterTimeout()
    teammateSave()
    await finishStartup(2)
    await expect(save()).rejects.toThrow('Version conflict')
    expect(projectWorkflowsApi.saveVersion).toHaveBeenLastCalledWith(
      'wf-1',
      expect.objectContaining({ base_version: 1 }),
    )
  })

  describe('a late 404 for a read', () => {
    const notFound = () =>
      new WorkspaceApiError('Workflow not found', 404, 'not_found')
    const content = (version: number): WorkflowVersionContentResponse => ({
      id: `ver-${version}`,
      version,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })

    async function syncTwo(
      ...relightReads: Array<() => Promise<WorkflowVersionContentResponse>>
    ) {
      vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
        fromPartial({ read_only: false }),
      )
      await enableProjectsAndSelect('proj-studio')
      const relight = row('wf-1', 'relight')
      const other = row('wf-2', 'other')
      vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
        relight,
        other,
      ])
      const store = useWorkflowStore()
      await store.syncWorkflows()
      vi.mocked(projectWorkflowsApi.get).mockImplementation(async (id) =>
        id === 'wf-1' ? relight : other,
      )
      vi.mocked(projectWorkflowsApi.getContent).mockImplementation(
        async (id) => (id === 'wf-1' && relightReads.shift()?.()) || content(2),
      )
      const workflow = store.getWorkflowByPath('workflows/relight.json')
      const otherWorkflow = store.getWorkflowByPath('workflows/other.json')
      assert.exists(workflow)
      assert.exists(otherWorkflow)
      return { store, workflow, otherWorkflow }
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

    it('keeps an edited reopened tab when the timed-out read answers 404 after a tab switch', async () => {
      const late = deferred<WorkflowVersionContentResponse>()
      const { store, workflow, otherWorkflow } = await syncTwo(
        () => late.promise,
      )
      await expect(workflow.load({ contentTimeoutMs: 1 })).rejects.toThrow(
        /timed out/i,
      )
      const reopened = await store.openWorkflow(workflow)
      reopened.isModified = true
      await store.openWorkflow(otherWorkflow)

      late.reject(notFound())
      await settle()

      expect(store.getWorkflowByPath('workflows/relight.json')).toBe(workflow)
      expect(store.openWorkflows).toContain(workflow)
      expect(workflow.isModified).toBe(true)
      expect(store.activeWorkflow).toBe(otherWorkflow)
    })

    it('keeps a different workflow that took the path while the read was pending', async () => {
      const late = deferred<WorkflowVersionContentResponse>()
      const { store, workflow, otherWorkflow } = await syncTwo(
        () => late.promise,
      )
      const stale = workflow.load()
      vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
        row('wf-9', 'relight'),
        row('wf-2', 'other'),
      ])
      await store.syncWorkflows()
      const replacement = store.getWorkflowByPath('workflows/relight.json')
      assert.exists(replacement)
      expect(replacement).not.toBe(workflow)
      const opened = await store.openWorkflow(replacement)
      opened.isModified = true
      await store.openWorkflow(otherWorkflow)

      late.reject(notFound())
      await expect(stale).rejects.toThrow('Workflow not found')

      expect(store.getWorkflowByPath('workflows/relight.json')).toBe(
        replacement,
      )
      expect(store.openWorkflows).toContain(replacement)
      expect(getProjectWorkflowMeta(replacement.instanceId)?.id).toBe('wf-9')
    })

    it('removes a missing file when the read the user is waiting for answers 404', async () => {
      const late = deferred<WorkflowVersionContentResponse>()
      const { store, workflow, otherWorkflow } = await syncTwo(
        () => late.promise,
        () => Promise.reject(notFound()),
      )
      await expect(workflow.load({ contentTimeoutMs: 1 })).rejects.toThrow(
        /timed out/i,
      )
      await store.openWorkflow(otherWorkflow)

      await expect(store.openWorkflow(workflow)).rejects.toThrow(
        'Workflow not found',
      )

      expect(store.getWorkflowByPath('workflows/relight.json')).toBeNull()
      expect(store.openWorkflows).not.toContain(workflow)
      expect(store.activeWorkflow).toBe(otherWorkflow)
      late.resolve(content(2))
      await settle()
      expect(store.getWorkflowByPath('workflows/relight.json')).toBeNull()
    })
  })

  it('lets an untimed open finish a read that a timed caller gave up on', async () => {
    await enableProjectsAndSelect('proj-studio')
    const relight = row('wf-1', 'relight')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([relight])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath('workflows/relight.json')
    assert.exists(workflow)
    const pending = deferred<WorkflowVersionContentResponse>()
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(relight)
    vi.mocked(projectWorkflowsApi.getContent).mockReturnValueOnce(
      pending.promise,
    )

    const timed = workflow.load({ contentTimeoutMs: 1 })
    const untimed = workflow.load()
    await expect(timed).rejects.toThrow(/timed out/i)
    pending.resolve({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })

    await expect(untimed).resolves.toBe(workflow)
    expect(workflow.isLoaded).toBe(true)
    expect(projectWorkflowsApi.getContent).toHaveBeenCalledTimes(1)
    expect(getProjectWorkflowMeta(workflow.instanceId)?.loadedVersion).toBe(2)
  })

  it('opens, saves, renames, copies, and deletes a non-default project workflow through /api/workflows', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'relight', { latest_version: 2 }),
    ])

    const store = useWorkflowStore()
    await store.syncWorkflows()

    const workflow = store.getWorkflowByPath('workflows/relight.json')
    assert.exists(workflow)

    const contentResp: WorkflowVersionContentResponse = {
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    }
    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-1', 'relight', { latest_version: 2 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce(contentResp)

    await workflow.load()
    expect(projectWorkflowsApi.get).toHaveBeenCalledWith('wf-1')
    expect(projectWorkflowsApi.getContent).toHaveBeenCalledWith('wf-1')
    expect(api.getUserData).not.toHaveBeenCalled()

    const savedVersion: WorkflowVersionResponse = {
      id: 'ver-3',
      version: 3,
      latest_version: 3,
      created_at: '2026-01-02T00:00:00Z',
      created_by: 'u-alice',
    }
    vi.mocked(projectWorkflowsApi.saveVersion).mockResolvedValueOnce(
      savedVersion,
    )
    await store.saveWorkflow(workflow)
    expect(projectWorkflowsApi.saveVersion).toHaveBeenCalledWith('wf-1', {
      base_version: 2,
      workflow_json: expect.any(Object),
    })
    expect(api.storeUserData).not.toHaveBeenCalled()

    vi.mocked(projectWorkflowsApi.rename).mockResolvedValueOnce(
      row('wf-1', 'relight-final', { latest_version: 3 }),
    )
    const renamed = await store.renameWorkflow(
      workflow,
      'workflows/relight-final.json',
    )
    expect(renamed).toBe(true)
    expect(projectWorkflowsApi.rename).toHaveBeenCalledWith('wf-1', {
      name: 'relight-final',
    })
    expect(api.moveUserData).not.toHaveBeenCalled()

    vi.mocked(projectWorkflowsApi.fork).mockResolvedValueOnce(
      row('wf-copy', 'relight-final (Copy)', { latest_version: 1 }),
    )

    const forked = await store.forkProjectWorkflow(
      workflow,
      'relight-final (Copy)',
    )
    expect(forked?.path).toBe('workflows/relight-final (Copy).json')
    expect(projectWorkflowsApi.fork).toHaveBeenCalledWith(
      'wf-1',
      { source_version: 3, name: 'relight-final (Copy)' },
      'proj-studio',
    )
    expect(
      store.getWorkflowByPath('workflows/relight-final (Copy).json'),
    ).not.toBeNull()

    vi.mocked(projectWorkflowsApi.remove).mockResolvedValueOnce(undefined)
    await store.deleteWorkflow(workflow)
    expect(projectWorkflowsApi.remove).toHaveBeenCalledWith('wf-1')
    expect(api.deleteUserData).not.toHaveBeenCalled()
    expect(store.getWorkflowByPath('workflows/relight-final.json')).toBeNull()
  })

  it('creates a new workflow via POST /api/workflows when saving a temporary workflow in a non-default project', async () => {
    await enableProjectsAndSelect('proj-studio')
    const store = useWorkflowStore()
    const temp = store.createNewTemporary('brand-new.json', defaultGraph)
    await temp.load()

    vi.mocked(projectWorkflowsApi.create).mockResolvedValueOnce(
      row('wf-created', 'brand-new', { latest_version: 1 }),
    )

    await store.saveWorkflow(temp)

    expect(projectWorkflowsApi.create).toHaveBeenCalledWith({
      name: 'brand-new',
      workflow_json: expect.any(Object),
      default_view: 'workflow',
    })
    expect(api.storeUserData).not.toHaveBeenCalled()
    expect(temp.isPersisted).toBe(true)

    vi.mocked(projectWorkflowsApi.saveVersion).mockResolvedValueOnce({
      id: 'ver-2',
      version: 2,
      latest_version: 2,
      created_at: '2026-01-02T00:00:00Z',
      created_by: 'u-alice',
    })
    await store.saveWorkflow(temp)
    expect(projectWorkflowsApi.saveVersion).toHaveBeenCalledWith('wf-created', {
      base_version: 1,
      workflow_json: expect.any(Object),
    })
  })

  it.for([
    { code: 'permission_denied', message: 'Viewer cannot modify workflows' },
    { code: 'project_frozen', message: 'Project is frozen' },
  ])(
    'surfaces 403 $code through the error toast path on list and writes',
    async ({ code, message }) => {
      await enableProjectsAndSelect('proj-studio')
      const refusal = new WorkspaceApiError(message, 403, code)
      vi.mocked(projectWorkflowsApi.list).mockRejectedValueOnce(refusal)

      const store = useWorkflowStore()
      await store.syncWorkflows()

      const listToast = useToast().toasts.at(-1)
      assert.exists(listToast)
      expect(listToast.description).toBe(`${message} (${code})`)
      useToast().dismiss(listToast.id)
      vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
        row('wf-1', 'locked'),
      ])
      await store.syncWorkflows()
      const workflow = store.getWorkflowByPath('workflows/locked.json')
      assert.exists(workflow)

      vi.mocked(projectWorkflowsApi.rename).mockRejectedValueOnce(
        formatProjectWorkflowError(refusal),
      )
      const { wrapWithErrorHandlingAsync } = useErrorHandling()
      await wrapWithErrorHandlingAsync(() =>
        store.renameWorkflow(workflow, 'workflows/new-name.json'),
      )()

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: `${message} (${code})`,
        }),
      ])
    },
  )

  it('returns true from syncWorkflowsResult when current generation applies, false on error or superseding, and keeps syncWorkflows returning undefined', async () => {
    await enableProjectsAndSelect('proj-studio')
    const store = useWorkflowStore()
    const refresh: () => Promise<void> = () => store.syncWorkflows()

    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-0', 'initial'),
    ])
    expect(await refresh()).toBeUndefined()

    vi.mocked(projectWorkflowsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('Internal Server Error', 500),
    )
    expect(await store.syncWorkflowsResult()).toBe(false)

    vi.mocked(projectWorkflowsApi.list).mockRejectedValueOnce(
      new DOMException('The selected project changed', 'AbortError'),
    )
    expect(await store.syncWorkflowsResult()).toBe(false)

    const first = deferred<WorkflowResponse[]>()
    const second = deferred<WorkflowResponse[]>()
    vi.mocked(projectWorkflowsApi.list)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    const sync1 = store.syncWorkflowsResult()
    const sync2 = store.syncWorkflowsResult()
    second.resolve([row('wf-2', 'latest')])
    expect(await sync2).toBe(true)
    first.resolve([row('wf-1', 'stale')])
    expect(await sync1).toBe(false)
  })

  it('tells a failed, reported and superseded sync apart in syncWorkflowsOutcome', async () => {
    await enableProjectsAndSelect('proj-studio')
    const store = useWorkflowStore()

    vi.mocked(projectWorkflowsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('Internal Server Error', 500),
    )
    expect(await store.syncWorkflowsOutcome()).toBe('failed')

    vi.mocked(projectWorkflowsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('Viewer cannot list', 403, 'permission_denied'),
    )
    expect(await store.syncWorkflowsOutcome()).toBe('reported')

    vi.mocked(projectWorkflowsApi.list).mockRejectedValueOnce(
      new DOMException('The selected project changed', 'AbortError'),
    )
    expect(await store.syncWorkflowsOutcome()).toBe('superseded')

    const first = deferred<WorkflowResponse[]>()
    const second = deferred<WorkflowResponse[]>()
    vi.mocked(projectWorkflowsApi.list)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const sync1 = store.syncWorkflowsOutcome()
    const sync2 = store.syncWorkflowsOutcome()
    second.resolve([row('wf-2', 'latest')])
    expect(await sync2).toBe('synced')
    first.resolve([row('wf-1', 'stale')])
    expect(await sync1).toBe('superseded')
  })

  it('applies both overlapping userdata syncs and reports an error from the first when Projects is off', async () => {
    const store = useWorkflowStore()
    expect(useProjectsStore().available).toBe(false)

    const first =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    const second =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    vi.mocked(api.listUserDataFullInfo)
      .mockReturnValueOnce(fromPartial(first.promise))
      .mockReturnValueOnce(fromPartial(second.promise))

    const sync1 = store.syncWorkflows()
    const sync2 = store.syncWorkflows()

    second.resolve([{ path: 'second.json', modified: 200, size: 10 }])
    await sync2
    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/second.json',
    ])

    first.resolve([{ path: 'first.json', modified: 100, size: 10 }])
    await sync1
    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/first.json',
    ])

    vi.mocked(reportError).mockClear()
    const failingFirst =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    const succeedingSecond =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    vi.mocked(api.listUserDataFullInfo)
      .mockReturnValueOnce(fromPartial(failingFirst.promise))
      .mockReturnValueOnce(fromPartial(succeedingSecond.promise))

    const errSync1 = store.syncWorkflows()
    const errSync2 = store.syncWorkflows()

    succeedingSecond.resolve([{ path: 'ok.json', modified: 300, size: 10 }])
    await errSync2

    const firstFailure = new Error('transient userdata failure')
    failingFirst.reject(firstFailure)
    await errSync1

    expect(reportError).toHaveBeenCalledWith(firstFailure, {
      surface: 'graph',
      errorType: 'error_listing_workflows',
    })
  })

  it('handles 404 on open, rename, delete, and copy without triggering project-not-found', async () => {
    await enableProjectsAndSelect('proj-studio')
    const projectNotFound = vi.fn()
    const unsubscribe = onProjectNotFound(projectNotFound)
    try {
      vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
        row('wf-1', 'gone-open'),
        row('wf-2', 'gone-rename'),
        row('wf-3', 'gone-delete'),
        row('wf-4', 'gone-copy'),
      ])

      const store = useWorkflowStore()
      await store.syncWorkflows()

      const notFound = new WorkspaceApiError(
        'Workflow not found',
        404,
        'not_found',
      )

      const wfOpen = store.getWorkflowByPath('workflows/gone-open.json')
      assert.exists(wfOpen)
      vi.mocked(projectWorkflowsApi.get).mockRejectedValueOnce(notFound)
      vi.mocked(projectWorkflowsApi.getContent).mockRejectedValueOnce(notFound)
      await expect(wfOpen.load()).rejects.toThrow('Workflow not found')
      expect(store.getWorkflowByPath('workflows/gone-open.json')).toBeNull()

      const wfRename = store.getWorkflowByPath('workflows/gone-rename.json')
      assert.exists(wfRename)
      vi.mocked(projectWorkflowsApi.rename).mockRejectedValueOnce(notFound)
      await expect(
        store.renameWorkflow(wfRename, 'workflows/still-gone.json'),
      ).rejects.toThrow('Workflow not found')
      expect(store.getWorkflowByPath('workflows/gone-rename.json')).toBeNull()

      const wfDelete = store.getWorkflowByPath('workflows/gone-delete.json')
      assert.exists(wfDelete)
      vi.mocked(projectWorkflowsApi.remove).mockRejectedValueOnce(notFound)
      await expect(store.deleteWorkflow(wfDelete)).rejects.toThrow(
        'Workflow not found',
      )
      expect(store.getWorkflowByPath('workflows/gone-delete.json')).toBeNull()

      const wfCopy = store.getWorkflowByPath('workflows/gone-copy.json')
      assert.exists(wfCopy)
      vi.mocked(projectWorkflowsApi.fork).mockRejectedValueOnce(notFound)
      await expect(
        store.forkProjectWorkflow(wfCopy, 'gone-copy (Copy)'),
      ).rejects.toThrow('Workflow not found')
      expect(store.getWorkflowByPath('workflows/gone-copy.json')).toBeNull()

      expect(projectNotFound).not.toHaveBeenCalled()
    } finally {
      unsubscribe()
    }
  })

  it('drops stale results when switching projects while a previous list is in flight', async () => {
    const withTwoProjects = structuredClone(listProjectsByRole.owner)
    withTwoProjects.projects.push({
      ...withTwoProjects.projects[1],
      id: 'proj-brand',
      name: 'Brand',
    })
    vi.mocked(projectsApi.list).mockResolvedValueOnce(withTwoProjects)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const store = useWorkflowStore()

    const studioPending = deferred<WorkflowResponse[]>()
    vi.mocked(projectWorkflowsApi.list).mockReturnValueOnce(
      studioPending.promise,
    )
    const firstSync = store.syncWorkflows()

    projectsStore.select('proj-brand')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-brand', 'brand-flow', { project_id: 'proj-brand' }),
    ])
    await store.syncWorkflows()

    studioPending.resolve([
      row('wf-studio', 'stale-studio-flow', { project_id: 'proj-studio' }),
    ])
    await firstSync

    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/brand-flow.json',
    ])
  })

  it('drops stale userdata results when switching from default to a non-default project', async () => {
    await enableProjectsAndSelect()
    const store = useWorkflowStore()
    const projectsStore = useProjectsStore()

    const defaultPending =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    vi.mocked(api.listUserDataFullInfo).mockReturnValueOnce(
      fromPartial(defaultPending.promise),
    )
    const defaultSync = store.syncWorkflows()

    projectsStore.select('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-studio', 'studio-only'),
    ])
    await store.syncWorkflows()

    defaultPending.resolve([
      { path: 'stale-default.json', modified: 500, size: 10 },
    ])
    await defaultSync

    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/studio-only.json',
    ])
  })

  it('never POSTs an active persisted default-project workflow to /api/workflows and disambiguates a same-named project row', async () => {
    await enableProjectsAndSelect()
    vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
      { path: 'shared.json', modified: 1000, size: 42 },
    ])
    vi.mocked(api.getUserData).mockResolvedValueOnce(
      new Response(JSON.stringify(defaultGraph), { status: 200 }),
    )

    const store = useWorkflowStore()
    await store.syncWorkflows()
    const defaultWorkflow = store.getWorkflowByPath('workflows/shared.json')
    assert.exists(defaultWorkflow)
    const loadedDefault = await defaultWorkflow.load()
    store.activeWorkflow = loadedDefault

    useProjectsStore().select('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-studio-shared', 'shared', { project_id: 'proj-studio' }),
    ])
    await store.syncWorkflows()

    expect(store.getWorkflowByPath('workflows/shared.json')).toBe(
      defaultWorkflow,
    )
    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/shared (2).json',
    ])

    await store.saveWorkflow(defaultWorkflow)
    expect(projectWorkflowsApi.create).not.toHaveBeenCalled()
    expect(api.storeUserData).toHaveBeenCalledWith(
      'workflows/shared.json',
      expect.any(String),
      expect.any(Object),
    )
  })

  it('isolates drafts per project for same-named workflows and keeps flag-off draft keys unchanged', async () => {
    const withTwoProjects = structuredClone(listProjectsByRole.owner)
    withTwoProjects.projects.push({
      ...withTwoProjects.projects[1],
      id: 'proj-brand',
      name: 'Brand',
    })
    vi.mocked(projectsApi.list).mockResolvedValueOnce(withTwoProjects)
    const projectsStore = useProjectsStore()
    await projectsStore.load()

    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()

    projectsStore.select('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-studio-a', 'a', { project_id: 'proj-studio' }),
    ])
    await store.syncWorkflows()
    const studioA = store.getWorkflowByPath('workflows/a.json')
    assert.exists(studioA)
    expect(projectWorkflowDraftKey(studioA)).toBe(
      'projects/proj-studio/wf-studio-a',
    )

    const editedInStudio = {
      ...structuredClone(defaultGraph),
      extra: { editedIn: 'studio' },
    }
    draftStore.saveDraft(
      projectWorkflowDraftKey(studioA),
      JSON.stringify(editedInStudio),
      { name: studioA.key, isTemporary: false },
      { minUpdatedAt: Date.now() + 10_000 },
    )

    projectsStore.select('proj-brand')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-brand-a', 'a', { project_id: 'proj-brand' }),
    ])
    await store.syncWorkflows()
    const brandA = store.getWorkflowByPath('workflows/a.json')
    assert.exists(brandA)
    expect(projectWorkflowDraftKey(brandA)).toBe(
      'projects/proj-brand/wf-brand-a',
    )

    const brandSaved = {
      ...structuredClone(defaultGraph),
      extra: { savedIn: 'brand' },
    }
    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-brand-a', 'a', { project_id: 'proj-brand' }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce({
      id: 'ver-brand-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: brandSaved,
    })

    const loadedBrand = await brandA.load()
    expect(loadedBrand.isModified).toBe(false)
    expect(loadedBrand.activeState.extra).toEqual({ savedIn: 'brand' })

    vi.mocked(projectWorkflowsApi.saveVersion).mockResolvedValueOnce({
      id: 'ver-brand-3',
      version: 3,
      latest_version: 3,
      created_at: '2026-01-02T00:00:00Z',
      created_by: 'u-alice',
    })
    await store.saveWorkflow(brandA)
    expect(projectWorkflowsApi.saveVersion).toHaveBeenCalledWith(
      'wf-brand-a',
      expect.objectContaining({
        base_version: 2,
        workflow_json: expect.objectContaining({
          extra: { savedIn: 'brand' },
        }),
      }),
    )

    const localWorkflow = store.createNewTemporary('legacy.json', defaultGraph)
    expect(projectWorkflowDraftKey(localWorkflow)).toBe('workflows/legacy.json')
  })

  it('keeps an open project workflow separate from a same-named default userdata file on switch back', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-studio-foo', 'foo', { project_id: 'proj-studio' }),
    ])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const studioFoo = store.getWorkflowByPath('workflows/foo.json')
    assert.exists(studioFoo)
    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-studio-foo', 'foo', { project_id: 'proj-studio' }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    store.activeWorkflow = await studioFoo.load()

    useProjectsStore().select(listProjectsByRole.owner.projects[0].id)
    vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
      { path: 'foo.json', modified: 2000, size: 50 },
    ])
    await store.syncWorkflows()

    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/foo.json',
    ])
    expect(store.getWorkflowByPath('workflows/foo.json')).not.toBe(studioFoo)
    expect(store.activeWorkflow).toBe(studioFoo)
  })

  it('preserves modified background default-project tabs when switching to an empty project', async () => {
    await enableProjectsAndSelect()
    vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
      { path: 'edited.json', modified: 1000, size: 42 },
      { path: 'other.json', modified: 1000, size: 42 },
    ])
    vi.mocked(api.getUserData)
      .mockResolvedValueOnce(
        new Response(JSON.stringify(defaultGraph), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(defaultGraph), { status: 200 }),
      )

    const store = useWorkflowStore()
    await store.syncWorkflows()
    const edited = store.getWorkflowByPath('workflows/edited.json')
    const other = store.getWorkflowByPath('workflows/other.json')
    assert.exists(edited)
    assert.exists(other)

    const loadedEdited = await edited.load()
    loadedEdited.isModified = true
    store.openWorkflowsInBackground({
      right: [edited.path, other.path],
    })
    store.activeWorkflow = await other.load()

    useProjectsStore().select('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([])
    await store.syncWorkflows()

    expect(store.getWorkflowByPath('workflows/edited.json')).toBe(edited)
    expect(edited.isModified).toBe(true)
    expect(edited.changeTracker).not.toBeNull()
    expect(store.openWorkflows).toContain(edited)
  })

  it('duplicates a modified project workflow from activeState instead of forking', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'dirty-flow', { latest_version: 2 }),
    ])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath('workflows/dirty-flow.json')
    assert.exists(workflow)

    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-1', 'dirty-flow', { latest_version: 2 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    const loaded = await workflow.load()
    loaded.changeTracker.activeState = {
      ...structuredClone(defaultGraph),
      extra: { unsavedEdit: true },
    }
    loaded.isModified = true

    const loadGraphData = vi
      .spyOn(app, 'loadGraphData')
      .mockResolvedValueOnce(true)
    await useWorkflowService().duplicateWorkflow(workflow, {
      initiator: 'user',
    })

    expect(projectWorkflowsApi.fork).not.toHaveBeenCalled()
    expect(loadGraphData).toHaveBeenCalledWith(
      expect.objectContaining({ extra: { unsavedEdit: true } }),
      true,
      true,
      expect.objectContaining({ isTemporary: true }),
      { initiator: 'user' },
    )
  })

  it('keeps the save base_version pinned to the loaded version across refresh and surfaces 409 conflict', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'conflict-flow', { latest_version: 2 }),
    ])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath('workflows/conflict-flow.json')
    assert.exists(workflow)

    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-1', 'conflict-flow', { latest_version: 2 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    store.activeWorkflow = await workflow.load()

    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'conflict-flow', {
        latest_version: 3,
        updated_at: '2026-01-03T00:00:00Z',
      }),
    ])
    await store.syncWorkflows()

    const conflict = formatProjectWorkflowError(
      new WorkspaceApiError('Version conflict', 409, 'version_conflict'),
    )
    vi.mocked(projectWorkflowsApi.saveVersion).mockRejectedValueOnce(conflict)

    const { wrapWithErrorHandlingAsync } = useErrorHandling()
    await wrapWithErrorHandlingAsync(() => store.saveWorkflow(workflow))()

    expect(projectWorkflowsApi.saveVersion).toHaveBeenCalledWith('wf-1', {
      base_version: 2,
      workflow_json: expect.any(Object),
    })
    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({
        description: 'Version conflict (version_conflict)',
      }),
    )
  })

  it('tracks the loaded version id for runs across load, refresh and save', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'lineage-flow', { latest_version: 2 }),
    ])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath('workflows/lineage-flow.json')
    assert.exists(workflow)
    expect(projectWorkflowRunIds(workflow)).toEqual({
      workflowId: 'wf-1',
      workflowVersionId: undefined,
    })

    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-1', 'lineage-flow', { latest_version: 2 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    store.activeWorkflow = await workflow.load()
    expect(projectWorkflowRunIds(workflow)).toEqual({
      workflowId: 'wf-1',
      workflowVersionId: 'ver-2',
    })

    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'lineage-flow', {
        latest_version: 3,
        updated_at: '2026-01-03T00:00:00Z',
      }),
    ])
    await store.syncWorkflows()
    expect(projectWorkflowRunIds(workflow)?.workflowVersionId).toBe('ver-2')

    vi.mocked(projectWorkflowsApi.saveVersion).mockResolvedValueOnce({
      id: 'ver-4',
      version: 4,
      latest_version: 4,
      created_at: '2026-01-04T00:00:00Z',
      created_by: 'u-alice',
    })
    await store.saveWorkflow(workflow)
    expect(projectWorkflowRunIds(workflow)).toEqual({
      workflowId: 'wf-1',
      workflowVersionId: 'ver-4',
    })
  })

  it('keeps the reloaded version id when a save finishes after its content was reloaded', async () => {
    await enableProjectsAndSelect('proj-studio')
    const stored = row('wf-1', 'reload-flow', { latest_version: 2 })
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([stored])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath('workflows/reload-flow.json')
    assert.exists(workflow)
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(stored)
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    store.activeWorkflow = await workflow.load()
    const pendingSave = deferred<WorkflowVersionResponse>()
    vi.mocked(projectWorkflowsApi.saveVersion).mockReturnValueOnce(
      pendingSave.promise,
    )

    const saving = store.saveWorkflow(workflow)
    await vi.waitFor(() =>
      expect(projectWorkflowsApi.saveVersion).toHaveBeenCalledOnce(),
    )
    await workflow.load({ force: true })
    pendingSave.resolve({
      id: 'ver-3',
      version: 3,
      latest_version: 3,
      created_at: '2026-01-03T00:00:00Z',
      created_by: 'u-alice',
    })
    await saving

    expect(projectWorkflowRunIds(workflow)?.workflowVersionId).toBe('ver-2')
  })

  it.for([
    {
      order: 'the reload finishes before the save commits',
      steps: ['read', 'apply', 'commit', 'respond'],
      nextSave: { base: 2, accepted: false, latest: 3 },
    },
    {
      order: 'the reload starts before the save commits and finishes after it',
      steps: ['read', 'commit', 'respond', 'apply'],
      nextSave: { base: 2, accepted: false, latest: 3 },
    },
    {
      order: 'the reload reads the committed save before its response arrives',
      steps: ['commit', 'read', 'apply', 'respond'],
      nextSave: { base: 3, accepted: true, latest: 4 },
    },
  ] as const)(
    'saves a reopened workflow against the version it shows when $order',
    async ({ steps: [first, second, third, fourth], nextSave }) => {
      const graphWithEdit = (edit: string) => ({
        ...structuredClone(defaultGraph),
        extra: { edit },
      })
      const contentOf = (
        version: number,
        edit: string,
      ): WorkflowVersionContentResponse => ({
        id: `ver-${version}`,
        version,
        created_at: '2026-01-01T00:00:00Z',
        created_by: 'u-alice',
        workflow_json: graphWithEdit(edit),
      })
      await enableProjectsAndSelect('proj-studio')
      vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
        row('wf-1', 'reopened', { latest_version: 2 }),
      ])
      vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
        row('wf-1', 'reopened', { latest_version: 2 }),
      )
      vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce(
        contentOf(2, 'original'),
      )
      const store = useWorkflowStore()
      await store.syncWorkflows()
      const { unmount } = createPersistenceTestHarness(store, {
        createBlankOnEmpty: true,
      })
      onTestFinished(unmount)
      const service = useWorkflowService()
      const workflow = store.getWorkflowByPath('workflows/reopened.json')
      assert.exists(workflow)
      const edit = (name: string) => {
        assert.exists(workflow.changeTracker)
        vi.spyOn(workflow.changeTracker, 'prepareForSave').mockImplementation(
          () => true,
        )
        workflow.changeTracker.activeState = graphWithEdit(name)
        workflow.isModified = true
      }

      await store.openWorkflow(workflow)
      edit('first edit')
      const saveResponse = deferred<WorkflowVersionResponse>()
      vi.mocked(projectWorkflowsApi.saveVersion).mockReturnValueOnce(
        saveResponse.promise,
      )
      const pendingSave = service.saveWorkflow(workflow)
      await service.closeWorkflow(workflow, { warnIfUnsaved: false })

      const reload = deferred<WorkflowVersionContentResponse>()
      vi.mocked(projectWorkflowsApi.getContent).mockReturnValueOnce(
        reload.promise,
      )
      const reopening = store.openWorkflow(workflow)
      let latest = contentOf(2, 'original')
      let read = latest
      const run = {
        commit: () => {
          latest = contentOf(3, 'first edit')
        },
        read: () => {
          read = latest
        },
        apply: async () => {
          reload.resolve(read)
          await reopening
        },
        respond: async () => {
          saveResponse.resolve({
            id: 'ver-3',
            version: 3,
            latest_version: 3,
            created_at: '2026-01-02T00:00:00Z',
            created_by: 'u-alice',
          })
          await pendingSave
        },
      }
      await run[first]()
      await run[second]()
      await run[third]()
      await run[fourth]()

      vi.mocked(projectWorkflowsApi.saveVersion).mockImplementationOnce(
        async (_id, { base_version }) => {
          if (base_version !== latest.version) {
            throw new WorkspaceApiError(
              'version conflict',
              409,
              'WORKFLOW_VERSION_CONFLICT',
            )
          }
          return {
            id: 'ver-4',
            version: 4,
            latest_version: 4,
            created_at: '2026-01-03T00:00:00Z',
            created_by: 'u-alice',
          }
        },
      )
      edit('second edit')
      const accepted = await service.saveWorkflow(workflow).catch(() => false)

      expect(accepted).toBe(nextSave.accepted)
      expect(projectWorkflowsApi.saveVersion).toHaveBeenLastCalledWith('wf-1', {
        base_version: nextSave.base,
        workflow_json: expect.objectContaining({
          extra: { edit: 'second edit' },
        }),
      })
      expect(getProjectWorkflowMeta(workflow.instanceId)?.latestVersion).toBe(
        nextSave.latest,
      )
      expect(workflow.isModified).toBe(!nextSave.accepted)
    },
  )

  it('keeps retained modified project workflows observable while userdata sync is pending', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-studio-dirty', 'dirty', { project_id: 'proj-studio' }),
    ])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const studioDirty = store.getWorkflowByPath('workflows/dirty.json')
    assert.exists(studioDirty)
    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-studio-dirty', 'dirty', { project_id: 'proj-studio' }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    const loadedDirty = await studioDirty.load()
    loadedDirty.isModified = true

    useProjectsStore().select(listProjectsByRole.owner.projects[0].id)
    const pendingUserData =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    vi.mocked(api.listUserDataFullInfo).mockReturnValueOnce(
      fromPartial(pendingUserData.promise),
    )
    const defaultSync = store.syncWorkflows()

    expect(store.modifiedWorkflows).toContain(studioDirty)

    pendingUserData.resolve([{ path: 'dirty.json', modified: 2000, size: 50 }])
    await defaultSync

    expect(store.modifiedWorkflows).toContain(studioDirty)
    expect(store.persistedWorkflows.map((w) => w.path)).toEqual([
      'workflows/dirty.json',
    ])
    expect(store.getWorkflowByPath('workflows/dirty.json')).not.toBe(
      studioDirty,
    )
  })

  it('preserves a newer loadedVersion when an overlapping save finishes during rename', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-1', 'overlap', { latest_version: 2 }),
    ])
    const store = useWorkflowStore()
    await store.syncWorkflows()
    const workflow = store.getWorkflowByPath('workflows/overlap.json')
    assert.exists(workflow)

    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-1', 'overlap', { latest_version: 2 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce({
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    await workflow.load()

    const pendingRename = deferred<WorkflowResponse>()
    vi.mocked(projectWorkflowsApi.rename).mockReturnValueOnce(
      pendingRename.promise,
    )
    const renamePromise = store.renameWorkflow(
      workflow,
      'workflows/overlap-renamed.json',
    )

    vi.mocked(projectWorkflowsApi.saveVersion).mockResolvedValueOnce({
      id: 'ver-3',
      version: 3,
      latest_version: 3,
      created_at: '2026-01-02T00:00:00Z',
      created_by: 'u-alice',
    })
    await store.saveWorkflow(workflow)

    pendingRename.resolve(row('wf-1', 'overlap-renamed', { latest_version: 2 }))
    await renamePromise

    vi.mocked(projectWorkflowsApi.saveVersion).mockResolvedValueOnce({
      id: 'ver-4',
      version: 4,
      latest_version: 4,
      created_at: '2026-01-03T00:00:00Z',
      created_by: 'u-alice',
    })
    await store.saveWorkflow(workflow)

    expect(projectWorkflowsApi.saveVersion).toHaveBeenLastCalledWith('wf-1', {
      base_version: 3,
      workflow_json: expect.any(Object),
    })
  })

  it('removes the pre-save temporary draft key after first project save and refuses recovery checkpoint for open modified project workflows while allowing userdata', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()

    api.initialClientId = 'recovery-client'
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )

    const localWorkflow = store.createNewTemporary(
      'local-dirty.json',
      defaultGraph,
    )
    const loadedLocal = await localWorkflow.load()
    loadedLocal.isModified = true
    store.openWorkflowsInBackground({ right: [localWorkflow.path] })
    store.activeWorkflow = loadedLocal
    expect(checkpointWorkflowRecovery()).toBe(true)

    await store.closeWorkflow(localWorkflow)

    const temp = store.createNewTemporary('first-save.json', defaultGraph)
    await temp.load()
    draftStore.saveDraft(
      temp.path,
      JSON.stringify(defaultGraph),
      { name: temp.key, isTemporary: true },
      { minUpdatedAt: Date.now() + 10_000 },
    )
    expect(draftStore.getDraft('workflows/first-save.json')).not.toBeNull()

    vi.mocked(projectWorkflowsApi.create).mockResolvedValueOnce(
      row('wf-first', 'first-save', { latest_version: 1 }),
    )
    await store.saveWorkflow(temp)

    expect(draftStore.getDraft('workflows/first-save.json')).toBeNull()

    const loaded = await temp.load()
    loaded.isModified = true
    store.openWorkflowsInBackground({ right: [temp.path] })
    store.activeWorkflow = loaded
    expect(checkpointWorkflowRecovery()).toBe(false)
  })

  it('refuses the recovery checkpoint when an uncommitted IndexedDB draft cannot be rescued', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const store = useWorkflowStore()
    api.initialClientId = 'recovery-client'
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    const neverCommits: DraftPayloadBackend = {
      close: () => {},
      loadAll: async () => new Map(),
      update: () => new Promise(() => {}),
      clear: async () => {},
    }
    localStorage.setItem(
      StorageKeys.draftIndexV3('personal'),
      JSON.stringify({ v: 2, updatedAt: 1, order: [], entries: {} }),
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    onTestFinished(() => resetDraftPayloadStoreForTests())
    await hydrateDraftPayloads({ open: async () => neverCommits })
    expect(draftPayloadStorage()).toBe('indexedDB')
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith(StorageKeys.prefixes.draftPayloadRescue))
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      realSetItem(key, value)
    })

    const workflow = store.createNewTemporary('uncommitted.json', defaultGraph)
    const loaded = await workflow.load()
    loaded.isModified = true
    store.openWorkflowsInBackground({ right: [workflow.path] })
    store.activeWorkflow = loaded

    expect(checkpointWorkflowRecovery()).toBe(false)
  })

  it('preserves temporary and newly saved-then-edited workflows created while default-project userdata sync is pending', async () => {
    await enableProjectsAndSelect()
    const store = useWorkflowStore()

    const pendingUserData =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    vi.mocked(api.listUserDataFullInfo).mockReturnValueOnce(
      fromPartial(pendingUserData.promise),
    )

    const syncPromise = store.syncWorkflows()

    const temp = store.createNewTemporary('Unsaved Workflow.json', defaultGraph)
    const loadedTemp = await temp.load()
    loadedTemp.isModified = true
    store.openWorkflowsInBackground({ right: [temp.path] })
    store.activeWorkflow = loadedTemp

    const foo = store.createNewTemporary('foo.json', defaultGraph)
    const loadedFoo = await foo.load()
    store.openWorkflowsInBackground({ right: [foo.path] })
    vi.mocked(api.storeUserData).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          path: 'workflows/foo.json',
          modified: 1500,
          size: 64,
        }),
        { status: 200 },
      ),
    )
    await store.saveWorkflow(foo)
    loadedFoo.changeTracker.activeState = {
      ...structuredClone(defaultGraph),
      extra: { editedAfterSave: true },
    }
    loadedFoo.isModified = true

    pendingUserData.resolve([
      { path: 'saved-default.json', modified: 1000, size: 42 },
      { path: 'foo.json', modified: 1500, size: 64 },
    ])
    await syncPromise

    expect(store.getWorkflowByPath(temp.path)?.instanceId).toBe(temp.instanceId)
    expect(store.openWorkflows.map((w) => w.instanceId)).toContain(
      temp.instanceId,
    )
    expect(store.modifiedWorkflows.map((w) => w.instanceId)).toContain(
      temp.instanceId,
    )

    const liveFoo = store.getWorkflowByPath('workflows/foo.json')
    expect(liveFoo?.instanceId).toBe(foo.instanceId)
    expect(store.openWorkflows.map((w) => w.instanceId)).toContain(
      foo.instanceId,
    )
    expect(store.modifiedWorkflows.map((w) => w.instanceId)).toContain(
      foo.instanceId,
    )
    expect(liveFoo?.activeState?.extra).toEqual({ editedAfterSave: true })

    expect(store.persistedWorkflows.map((w) => w.path)).toEqual(
      expect.arrayContaining([
        'workflows/saved-default.json',
        'workflows/foo.json',
      ]),
    )
  })

  it('keeps discarded and renamed temporary tabs accurate when default-project userdata sync resolves', async () => {
    await enableProjectsAndSelect()
    const store = useWorkflowStore()

    const discarded = store.createNewTemporary('discard-me.json', defaultGraph)
    const renamed = store.createNewTemporary('before-rename.json', defaultGraph)
    await discarded.load()
    await renamed.load()

    const pendingUserData =
      deferred<Array<{ path: string; modified: number; size: number }>>()
    vi.mocked(api.listUserDataFullInfo).mockReturnValueOnce(
      fromPartial(pendingUserData.promise),
    )

    const syncPromise = store.syncWorkflows()

    await store.closeWorkflow(discarded)
    await store.renameWorkflow(renamed, 'workflows/after-rename.json')

    pendingUserData.resolve([
      { path: 'saved-default.json', modified: 1000, size: 42 },
    ])
    await syncPromise

    expect(store.getWorkflowByPath('workflows/discard-me.json')).toBeNull()
    expect(store.getWorkflowByPath('workflows/before-rename.json')).toBeNull()
    expect(
      store.getWorkflowByPath('workflows/after-rename.json')?.instanceId,
    ).toBe(renamed.instanceId)
    const renamedInstances = store.workflows.filter(
      (w) => w.instanceId === renamed.instanceId,
    )
    expect(renamedInstances).toHaveLength(1)
  })

  it('keeps the pre-save temporary draft when writing the replacement project draft fails on first save', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()

    const temp = store.createNewTemporary('fail-replace.json', defaultGraph)
    const loaded = await temp.load()
    draftStore.saveDraft(
      temp.path,
      JSON.stringify(defaultGraph),
      { name: temp.key, isTemporary: true },
      { minUpdatedAt: Date.now() + 10_000 },
    )
    expect(draftStore.getDraft('workflows/fail-replace.json')).not.toBeNull()

    const pendingCreate = deferred<WorkflowResponse>()
    vi.mocked(projectWorkflowsApi.create).mockReturnValueOnce(
      pendingCreate.promise,
    )
    const saveDraftSpy = vi
      .spyOn(draftStore, 'saveDraft')
      .mockReturnValue(false)

    const savePromise = store.saveWorkflow(temp)
    loaded.changeTracker.activeState = {
      ...structuredClone(defaultGraph),
      extra: { editedDuringSave: true },
    }
    pendingCreate.resolve(
      row('wf-fail-replace', 'fail-replace', { latest_version: 1 }),
    )
    await savePromise

    expect(saveDraftSpy).toHaveBeenCalledWith(
      'projects/proj-studio/wf-fail-replace',
      expect.any(String),
      expect.any(Object),
      expect.any(Object),
    )
    expect(draftStore.getDraft('workflows/fail-replace.json')).not.toBeNull()
  })

  it('preserves an unrecovered draft while writing in-flight edits to the new project key on first save of a marked holding tab', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const scope = draftStore.getScope()

    const holding = store.createNewTemporary(
      'Unsaved Workflow.json',
      defaultGraph,
    )
    const loaded = await holding.load()
    const originalDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalDraft: true },
    }
    draftStore.saveDraft(
      holding.path,
      JSON.stringify(originalDraft),
      { name: holding.key, isTemporary: true },
      { minUpdatedAt: Date.now() + 10_000 },
    )
    markUnrecoveredDraftPaths(scope, [holding.path])

    try {
      const pendingCreate = deferred<WorkflowResponse>()
      vi.mocked(projectWorkflowsApi.create).mockReturnValueOnce(
        pendingCreate.promise,
      )

      const savePromise = store.saveWorkflow(holding)
      loaded.changeTracker.activeState = {
        ...structuredClone(defaultGraph),
        extra: { editedDuringSave: true },
      }
      pendingCreate.resolve(
        row('wf-holding-saved', 'Unsaved Workflow', { latest_version: 1 }),
      )
      await savePromise

      const newDraftKey = projectWorkflowDraftKey(holding)
      expect(newDraftKey).toBe('projects/proj-studio/wf-holding-saved')
      expect(
        JSON.parse(draftStore.getDraft(holding.path)?.data ?? '{}'),
      ).toEqual(originalDraft)
      expect(
        JSON.parse(draftStore.getDraft(newDraftKey)?.data ?? '{}').extra,
      ).toEqual({ editedDuringSave: true })
      expect(isUnrecoveredDraftPath(scope, holding.path)).toBe(true)
      expect(isUnrecoveredDraftPath(scope, newDraftKey)).toBe(false)
    } finally {
      clearUnrecoveredDraftPaths(scope)
    }
  })

  it('keeps the previous draft key during post-save cleanup when the replacement write is skipped by an unrecovered-draft guard', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const scope = draftStore.getScope()

    const temp = store.createNewTemporary('guarded-skip.json', defaultGraph)
    const loaded = await temp.load()
    const preSaveDraft = {
      ...structuredClone(defaultGraph),
      extra: { preSave: true },
    }
    const targetDraftKey = 'projects/proj-studio/wf-guarded-skip'
    const originalTargetDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalTarget: true },
    }
    draftStore.saveDraft(
      temp.path,
      JSON.stringify(preSaveDraft),
      { name: temp.key, isTemporary: true },
      { minUpdatedAt: Date.now() + 10_000 },
    )
    draftStore.saveDraft(
      targetDraftKey,
      JSON.stringify(originalTargetDraft),
      { name: 'guarded-skip.json', isTemporary: false },
      { minUpdatedAt: Date.now() + 10_000 },
    )
    markUnrecoveredDraftPaths(scope, [targetDraftKey])

    try {
      const saveDraftSpy = vi.spyOn(draftStore, 'saveDraft')
      saveDraftSpy.mockClear()
      const pendingCreate = deferred<WorkflowResponse>()
      vi.mocked(projectWorkflowsApi.create).mockReturnValueOnce(
        pendingCreate.promise,
      )

      const savePromise = store.saveWorkflow(temp)
      loaded.changeTracker.activeState = {
        ...structuredClone(defaultGraph),
        extra: { editedDuringSave: true },
      }
      pendingCreate.resolve(
        row('wf-guarded-skip', 'guarded-skip', { latest_version: 1 }),
      )
      await savePromise

      expect(saveDraftSpy).not.toHaveBeenCalled()
      expect(JSON.parse(draftStore.getDraft(temp.path)?.data ?? '{}')).toEqual(
        preSaveDraft,
      )
      expect(
        JSON.parse(draftStore.getDraft(targetDraftKey)?.data ?? '{}'),
      ).toEqual(originalTargetDraft)
    } finally {
      clearUnrecoveredDraftPaths(scope)
    }
  })

  it('keeps the original temporary draft key marked after partial recovery when a same-named saved workflow appears on sync and is later renamed away', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-real-partial-recovery'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const workflowService = useWorkflowService()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const tempPath = 'workflows/Unsaved Workflow.json'
    const otherPath = 'workflows/other.json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalTempDraft: true },
    }
    const newBlankEdit = {
      ...structuredClone(defaultGraph),
      extra: { overwrittenByNewBlank: true },
    }

    let currentSerializedGraph = structuredClone(defaultGraph)
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => currentSerializedGraph }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-other', 'other', { latest_version: 1 }),
      row('wf-remote-unsaved', 'Unsaved Workflow', { latest_version: 1 }),
    ])
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-other', 'other', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-other-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    vi.mocked(projectWorkflowsApi.rename).mockResolvedValue(
      row('wf-remote-unsaved', 'Renamed Away', { latest_version: 1 }),
    )

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath, otherPath], 0)
    setSelectedProjectId(undefined)

    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    const tryMoveSpy = vi
      .spyOn(draftStore, 'tryMoveDraft')
      .mockReturnValueOnce(false)

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
      expect(tryMoveSpy).toHaveBeenCalledOnce()

      const remoteOccupant = store.getWorkflowByPath(tempPath)
      assert.exists(remoteOccupant)
      const remoteDraftKey = projectWorkflowDraftKey(remoteOccupant)
      expect(remoteDraftKey).toBe('projects/proj-studio/wf-remote-unsaved')

      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(isUnrecoveredDraftPath(studioScope, remoteDraftKey)).toBe(false)
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)

      await store.renameWorkflow(remoteOccupant, 'workflows/Renamed Away.json')
      expect(store.getWorkflowByPath(tempPath)).toBeNull()

      const reusedTemp = store.createNewTemporary(
        'Unsaved Workflow.json',
        defaultGraph,
      )
      expect(reusedTemp.path).not.toBe(tempPath)
      reusedTemp.lastModified = Date.now() + 60_000
      const loadedReused = await store.openWorkflow(reusedTemp)
      loadedReused.changeTracker.activeState = newBlankEdit
      loadedReused.isModified = true
      currentSerializedGraph = newBlankEdit

      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(checkpointWorkflowRecovery()).toBe(true)

      const otherWorkflow = store.getWorkflowByPath(otherPath)
      assert.exists(otherWorkflow)
      await workflowService.openWorkflow(otherWorkflow)

      expect(
        JSON.parse(draftStore.getDraft(tempPath)?.data ?? '{}').extra,
      ).toEqual({ originalTempDraft: true })
      expect(
        JSON.parse(draftStore.getDraft(reusedTemp.path)?.data ?? '{}').extra,
      ).toEqual({ overwrittenByNewBlank: true })
    } finally {
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('retains original draft keys in persisted pending strips across a reload when a saved workflow later occupies the same filename', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-reload-pending-keys'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const tempPath = 'workflows/Unsaved Workflow.json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { survivedReload: true },
    }

    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          return false
        }
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-remote-unsaved', 'Unsaved Workflow', { latest_version: 1 }),
    ])

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath], 0, { [tempPath]: tempPath })
    setSelectedProjectId(undefined)

    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    vi.spyOn(draftStore, 'tryMoveDraft').mockReturnValueOnce(false)

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(
        isUnrecoveredDraftPath(
          studioScope,
          'projects/proj-studio/wf-remote-unsaved',
        ),
      ).toBe(false)
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)
      expect(
        JSON.parse(draftStore.getDraft(tempPath)?.data ?? '{}').extra,
      ).toEqual({ survivedReload: true })
    } finally {
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('keeps the remembered temporary draft pending and protected from checkpointWorkflowRecovery when a saved workflow occupies its filename on retry', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-simon-checkpoint'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalTempDraft: true },
    }
    const newTempEdit = {
      ...structuredClone(defaultGraph),
      extra: { overwrittenByCheckpoint: true },
    }

    let currentSerializedGraph = structuredClone(defaultGraph)
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => currentSerializedGraph }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    ])
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-saved-occupant-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    vi.mocked(projectWorkflowsApi.rename).mockResolvedValue(
      row('wf-saved-occupant', 'Moved Saved', { latest_version: 1 }),
    )

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath], 0, { [tempPath]: tempPath })
    setSelectedProjectId(undefined)

    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

      const occupant = store.getWorkflowByPath(tempPath)
      assert.exists(occupant)
      expect(projectWorkflowDraftKey(occupant)).toBe(
        'projects/proj-studio/wf-saved-occupant',
      )
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)

      await store.renameWorkflow(occupant, 'workflows/Moved Saved.json')
      expect(store.getWorkflowByPath(tempPath)).toBeNull()

      const reusedTemp = store.createNewTemporary(
        'Unsaved Workflow (1).json',
        defaultGraph,
      )
      expect(reusedTemp.path).not.toBe(tempPath)
      reusedTemp.lastModified = Date.now() + 60_000
      const loadedReused = await store.openWorkflow(reusedTemp)
      loadedReused.changeTracker.activeState = newTempEdit
      loadedReused.isModified = true
      currentSerializedGraph = newTempEdit

      expect(checkpointWorkflowRecovery()).toBe(true)
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(
        JSON.parse(draftStore.getDraft(tempPath)?.data ?? '{}').extra,
      ).toEqual({ originalTempDraft: true })
      expect(
        JSON.parse(draftStore.getDraft(reusedTemp.path)?.data ?? '{}').extra,
      ).toEqual({ overwrittenByCheckpoint: true })
    } finally {
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('keeps the remembered temporary draft protected from autosave when a saved workflow occupies its filename on retry and is later renamed away', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-simon-autosave'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalTempDraft: true },
    }
    const newTempEdit = {
      ...structuredClone(defaultGraph),
      extra: { overwrittenByAutosave: true },
    }

    let currentSerializedGraph = structuredClone(defaultGraph)
    const graphChangedHandlers: Array<() => void> = []
    const apiEvents: EventTarget = api
    vi.spyOn(apiEvents, 'addEventListener').mockImplementation(
      (type, listener) => {
        if (type === 'graphChanged' && typeof listener === 'function') {
          graphChangedHandlers.push(() => listener(new Event('graphChanged')))
        }
      },
    )
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => currentSerializedGraph }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    ])
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-saved-occupant-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    vi.mocked(projectWorkflowsApi.rename).mockResolvedValue(
      row('wf-saved-occupant', 'Moved Saved', { latest_version: 1 }),
    )

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath], 0, { [tempPath]: tempPath })
    setSelectedProjectId(undefined)

    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    const PersistenceHost = defineComponent({
      setup() {
        useWorkflowPersistenceV2()
        return () => null
      },
    })
    const hostApp = createApp(PersistenceHost)
    const activePinia = getActivePinia()
    if (activePinia) hostApp.use(activePinia)
    hostApp.use(i18n)
    hostApp.mount(document.createElement('div'))

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

      const occupant = store.getWorkflowByPath(tempPath)
      assert.exists(occupant)
      await store.renameWorkflow(occupant, 'workflows/Moved Saved.json')

      const reusedTemp = store.createNewTemporary(
        'Unsaved Workflow (1).json',
        defaultGraph,
      )
      expect(reusedTemp.path).not.toBe(tempPath)
      reusedTemp.lastModified = Date.now() + 60_000
      const loadedReused = await store.openWorkflow(reusedTemp)
      loadedReused.changeTracker.activeState = newTempEdit
      loadedReused.isModified = true
      currentSerializedGraph = newTempEdit

      for (const handler of graphChangedHandlers) handler()
      window.dispatchEvent(new Event('pagehide'))

      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(
        JSON.parse(draftStore.getDraft(tempPath)?.data ?? '{}').extra,
      ).toEqual({ originalTempDraft: true })
      expect(
        JSON.parse(draftStore.getDraft(reusedTemp.path)?.data ?? '{}').extra,
      ).toEqual({ overwrittenByAutosave: true })
    } finally {
      hostApp.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('clears the unrecovered mark and pending strip when a retry actually recovers the original temporary draft', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-simon-retry-success'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalTempDraft: true },
    }

    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
        return true
      },
    )

    let studioRows: WorkflowResponse[] = [
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    ]
    vi.mocked(projectWorkflowsApi.list).mockImplementation(
      async () => studioRows,
    )
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-saved-occupant-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    vi.mocked(projectWorkflowsApi.rename).mockImplementation(async () => {
      const moved = row('wf-saved-occupant', 'Moved Saved', {
        latest_version: 1,
      })
      studioRows = [moved]
      return moved
    })

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath], 0, { [tempPath]: tempPath })
    setSelectedProjectId(undefined)

    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)

      const occupant = store.getWorkflowByPath(tempPath)
      assert.exists(occupant)
      await store.renameWorkflow(occupant, 'workflows/Moved Saved.json')

      expect(await projectSwitch.switchTo('proj-default')).toBe(true)
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(false)
      expect(store.activeWorkflow?.path).toBe(tempPath)
      expect(store.activeWorkflow?.activeState.extra).toEqual({
        originalTempDraft: true,
      })
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)
    } finally {
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('restores pending draft protection on startup via restoreWorkflowTabsState when a saved workflow occupies the remembered filename', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-startup-simon'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const tabState = useWorkflowTabState()
    const studioScope = draftStore.getScope()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalTempDraft: true },
    }
    const newTempEdit = {
      ...structuredClone(defaultGraph),
      extra: { overwrittenAfterReload: true },
    }

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    ])
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-saved-occupant-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    vi.mocked(projectWorkflowsApi.rename).mockResolvedValue(
      row('wf-saved-occupant', 'Moved Saved', { latest_version: 1 }),
    )

    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath], 0, { [tempPath]: tempPath })

    const harness = createPersistenceTestHarness(store)
    try {
      await harness.persistence.restoreWorkflowTabsState()
      await nextTick()

      const occupant = store.getWorkflowByPath(tempPath)
      assert.exists(occupant)
      expect(projectWorkflowDraftKey(occupant)).toBe(
        'projects/proj-studio/wf-saved-occupant',
      )
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)

      await store.renameWorkflow(occupant, 'workflows/Moved Saved.json')
      await nextTick()
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)

      const reusedTemp = store.createNewTemporary(
        'Unsaved Workflow (1).json',
        defaultGraph,
      )
      expect(reusedTemp.path).not.toBe(tempPath)
      reusedTemp.lastModified = Date.now() + 60_000
      const loadedReused = await store.openWorkflow(reusedTemp)
      await nextTick()
      loadedReused.changeTracker.activeState = newTempEdit
      loadedReused.isModified = true

      harness.flushAutosave(newTempEdit)
      expect(checkpointWorkflowRecovery()).toBe(true)

      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)
      expect(draftExtra(draftStore, tempPath)).toEqual({
        originalTempDraft: true,
      })
      expect(draftExtra(draftStore, reusedTemp.path)).toEqual({
        overwrittenAfterReload: true,
      })
    } finally {
      harness.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('clears the unrecovered mark and drops remembered draftKeys on startup when the original temporary draft is recovered', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-startup-recovered'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const tabState = useWorkflowTabState()
    const studioScope = draftStore.getScope()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { originalTempDraft: true },
    }

    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([])

    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath], 0, { [tempPath]: tempPath })
    markUnrecoveredDraftPaths(studioScope, [tempPath])

    let persistence!: ReturnType<typeof useWorkflowPersistenceV2>
    const PersistenceHost = defineComponent({
      setup() {
        persistence = useWorkflowPersistenceV2()
        return () => null
      },
    })
    const hostApp = createApp(PersistenceHost)
    const activePinia = getActivePinia()
    if (activePinia) hostApp.use(activePinia)
    hostApp.use(i18n)
    hostApp.mount(document.createElement('div'))

    try {
      await persistence.restoreWorkflowTabsState()
      await nextTick()

      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(false)
      expect(store.activeWorkflow?.path).toBe(tempPath)
      expect(store.activeWorkflow?.activeState.extra).toEqual({
        originalTempDraft: true,
      })
      expect(tabState.getOpenPathDraftKeys()).toBeUndefined()
    } finally {
      hostApp.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('writes the exact main open-paths pointer shape without draftKeys when Projects is off', async () => {
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-flag-off-pointer'
    const store = useWorkflowStore()
    const tabState = useWorkflowTabState()
    const path = 'workflows/flag-off.json'

    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        return true
      },
    )
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue([
      { path: 'flag-off.json', modified: 1000, size: 42 },
    ])
    vi.mocked(api.getUserData).mockResolvedValue(
      new Response(JSON.stringify(defaultGraph), { status: 200 }),
    )

    tabState.setOpenPaths([path], 0)

    let persistence!: ReturnType<typeof useWorkflowPersistenceV2>
    const PersistenceHost = defineComponent({
      setup() {
        persistence = useWorkflowPersistenceV2()
        return () => null
      },
    })
    const hostApp = createApp(PersistenceHost)
    const activePinia = getActivePinia()
    if (activePinia) hostApp.use(activePinia)
    hostApp.use(i18n)
    hostApp.mount(document.createElement('div'))

    try {
      await persistence.restoreWorkflowTabsState()
      await nextTick()

      const another = store.createNewTemporary('extra.json', defaultGraph)
      await store.openWorkflow(another)
      await nextTick()

      expect(useProjectsStore().available).toBe(false)
      expect(
        sessionStorage.getItem(StorageKeys.openPaths(api.initialClientId)),
      ).toBe(
        JSON.stringify({
          workspaceId: 'personal',
          paths: [path, another.path],
          activeIndex: 1,
        }),
      )
      expect(tabState.getOpenPathDraftKeys()).toBeUndefined()
    } finally {
      hostApp.unmount()
    }
  })

  it('clears the mark for a previously failed temporary on full retry so subsequent edits autosave', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-retry-a-recovers'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const pathA = 'workflows/Unsaved Workflow.json'
    const pathB = 'workflows/Temp B.json'
    const draftA = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'draft-a' },
    }
    const draftB = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'draft-b' },
    }
    const editedA = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'edited-a-after-retry' },
    }

    let currentSerializedGraph = structuredClone(defaultGraph)
    const graphChangedHandlers: Array<() => void> = []
    const apiEvents: EventTarget = api
    vi.spyOn(apiEvents, 'addEventListener').mockImplementation(
      (type, listener) => {
        if (type === 'graphChanged' && typeof listener === 'function') {
          graphChangedHandlers.push(() => listener(new Event('graphChanged')))
        }
      },
    )
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => currentSerializedGraph }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
        return true
      },
    )

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(pathA, JSON.stringify(draftA), {
      name: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    draftStore.saveDraft(pathB, JSON.stringify(draftB), {
      name: 'Temp B.json',
      isTemporary: true,
    })
    tabState.setOpenPaths([pathA, pathB], 0, {
      [pathA]: pathA,
      [pathB]: pathB,
    })
    setSelectedProjectId(undefined)

    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    const PersistenceHost = defineComponent({
      setup() {
        useWorkflowPersistenceV2()
        return () => null
      },
    })
    const hostApp = createApp(PersistenceHost)
    const activePinia = getActivePinia()
    if (activePinia) hostApp.use(activePinia)
    hostApp.use(i18n)
    hostApp.mount(document.createElement('div'))

    const tryMoveSpy = vi
      .spyOn(draftStore, 'tryMoveDraft')
      .mockReturnValueOnce(false)

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
      expect(tryMoveSpy).toHaveBeenCalledOnce()
      expect(isUnrecoveredDraftPath(studioScope, pathA)).toBe(true)
      expect(isUnrecoveredDraftPath(studioScope, pathB)).toBe(false)

      vi.mocked(confirmUnsavedWorkBeforeSwitch)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(true)
      expect(await projectSwitch.switchTo('proj-default')).toBe(true)
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

      const active = store.activeWorkflow
      assert.exists(active)
      expect(isUnrecoveredDraftPath(studioScope, pathA)).toBe(false)
      expect(isUnrecoveredDraftPath(studioScope, active.path)).toBe(false)

      active.changeTracker.activeState = editedA
      active.isModified = true
      currentSerializedGraph = editedA

      for (const handler of graphChangedHandlers) handler()
      window.dispatchEvent(new Event('pagehide'))

      expect(
        JSON.parse(draftStore.getDraft(active.path)?.data ?? '{}').extra,
      ).toEqual({ marker: 'edited-a-after-retry' })
    } finally {
      hostApp.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('clears the recovered temporary mark while keeping a newly failed sibling marked on partial retry', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-partial-retry-a-ok-b-fail'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const pathA = 'workflows/Unsaved Workflow.json'
    const pathB = 'workflows/Temp B.json'
    const draftA = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'draft-a' },
    }
    const draftB = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'draft-b-protected' },
    }
    const editedA = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'edited-a-on-partial-retry' },
    }
    const editedB = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'should-not-overwrite-b' },
    }

    let studioRows: WorkflowResponse[] = []
    vi.mocked(projectWorkflowsApi.list).mockImplementation(
      async () => studioRows,
    )

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(pathA, JSON.stringify(draftA), {
      name: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    draftStore.saveDraft(pathB, JSON.stringify(draftB), {
      name: 'Temp B.json',
      isTemporary: true,
    })
    tabState.setOpenPaths([pathA, pathB], 0, {
      [pathA]: pathA,
      [pathB]: pathB,
    })
    setSelectedProjectId(undefined)

    const harness = createPersistenceTestHarness(store, {
      createBlankOnEmpty: true,
    })
    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    const tryMoveSpy = vi
      .spyOn(draftStore, 'tryMoveDraft')
      .mockReturnValueOnce(false)

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
      expect(tryMoveSpy).toHaveBeenCalledOnce()
      expect(isUnrecoveredDraftPath(studioScope, pathA)).toBe(true)
      expect(isUnrecoveredDraftPath(studioScope, pathB)).toBe(false)

      vi.mocked(confirmUnsavedWorkBeforeSwitch)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(true)
      expect(await projectSwitch.switchTo('proj-default')).toBe(true)

      studioRows = [row('wf-occupies-b', 'Temp B', { latest_version: 1 })]
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

      const activeA = store.activeWorkflow
      assert.exists(activeA)
      expect(isUnrecoveredDraftPath(studioScope, pathA)).toBe(false)
      expect(isUnrecoveredDraftPath(studioScope, activeA.path)).toBe(false)
      expect(isUnrecoveredDraftPath(studioScope, pathB)).toBe(true)

      activeA.changeTracker.activeState = editedA
      activeA.isModified = true
      harness.flushAutosave(editedA)
      expect(checkpointWorkflowRecovery()).toBe(true)
      expect(draftExtra(draftStore, activeA.path)).toEqual({
        marker: 'edited-a-on-partial-retry',
      })

      vi.mocked(projectWorkflowsApi.rename).mockResolvedValueOnce(
        row('wf-occupies-b', 'Temp B Moved', { latest_version: 1 }),
      )
      const occupantB = store.getWorkflowByPath(pathB)
      assert.exists(occupantB)
      await store.renameWorkflow(occupantB, 'workflows/Temp B Moved.json')

      const reusedB = store.createNewTemporary('Temp B.json', defaultGraph)
      expect(reusedB.path).not.toBe(pathB)
      reusedB.lastModified = Date.now() + 60_000
      const loadedReusedB = await store.openWorkflow(reusedB)
      loadedReusedB.changeTracker.activeState = editedB
      loadedReusedB.isModified = true

      harness.flushAutosave(editedB)
      expect(checkpointWorkflowRecovery()).toBe(true)

      expect(isUnrecoveredDraftPath(studioScope, pathB)).toBe(true)
      expect(draftExtra(draftStore, pathB)).toEqual({
        marker: 'draft-b-protected',
      })
      expect(draftExtra(draftStore, reusedB.path)).toEqual({
        marker: 'should-not-overwrite-b',
      })
    } finally {
      harness.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('clears a previously marked temporary on cached reopen without relying on markDraftUsed', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-cached-reopen-unmarks'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const tabState = useWorkflowTabState()
    const studioScope = draftStore.getScope()

    const pathA = 'workflows/Temp A.json'
    const pathB = 'workflows/Temp B.json'
    const draftA = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'cached-a' },
    }
    const draftB = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'draft-b' },
    }
    const editedA = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'edited-cached-a' },
    }

    let currentSerializedGraph = structuredClone(defaultGraph)
    const graphChangedHandlers: Array<() => void> = []
    const apiEvents: EventTarget = api
    vi.spyOn(apiEvents, 'addEventListener').mockImplementation(
      (type, listener) => {
        if (type === 'graphChanged' && typeof listener === 'function') {
          graphChangedHandlers.push(() => listener(new Event('graphChanged')))
        }
      },
    )
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => currentSerializedGraph }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-occupies-b', 'Temp B', { latest_version: 1 }),
    ])

    const preloadedA = store.createNewTemporary('Temp A.json', draftA)
    await preloadedA.load()
    draftStore.saveDraft(pathA, JSON.stringify(draftA), {
      name: 'Temp A.json',
      isTemporary: true,
    })
    draftStore.saveDraft(pathB, JSON.stringify(draftB), {
      name: 'Temp B.json',
      isTemporary: true,
    })
    tabState.setOpenPaths([pathA, pathB], 0, {
      [pathA]: pathA,
      [pathB]: pathB,
    })
    markUnrecoveredDraftPaths(studioScope, [pathA])

    const markDraftUsedSpy = vi.spyOn(draftStore, 'markDraftUsed')
    markDraftUsedSpy.mockClear()

    let persistence!: ReturnType<typeof useWorkflowPersistenceV2>
    const PersistenceHost = defineComponent({
      setup() {
        persistence = useWorkflowPersistenceV2()
        return () => null
      },
    })
    const hostApp = createApp(PersistenceHost)
    const activePinia = getActivePinia()
    if (activePinia) hostApp.use(activePinia)
    hostApp.use(i18n)
    hostApp.mount(document.createElement('div'))

    try {
      await persistence.restoreWorkflowTabsState()
      await nextTick()

      expect(markDraftUsedSpy).not.toHaveBeenCalled()
      expect(isUnrecoveredDraftPath(studioScope, pathA)).toBe(false)
      expect(isUnrecoveredDraftPath(studioScope, pathB)).toBe(true)

      const active = store.activeWorkflow
      assert.exists(active)
      active.changeTracker.activeState = editedA
      active.isModified = true
      currentSerializedGraph = editedA

      for (const handler of graphChangedHandlers) handler()
      window.dispatchEvent(new Event('pagehide'))

      expect(
        JSON.parse(draftStore.getDraft(pathA)?.data ?? '{}').extra,
      ).toEqual({ marker: 'edited-cached-a' })
    } finally {
      hostApp.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('reopens a pending orphan temporary draft as a background tab on startup reload after the saved occupant is renamed away', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-orphan-startup-reopen'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const tabState = useWorkflowTabState()
    const studioScope = draftStore.getScope()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const movedPath = 'workflows/Moved Saved.json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'orphan-original-payload' },
    }

    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        return true
      },
    )

    let studioRows: WorkflowResponse[] = [
      row('wf-saved-occupant', 'Unsaved Workflow (1)', { latest_version: 1 }),
    ]
    vi.mocked(projectWorkflowsApi.list).mockImplementation(
      async () => studioRows,
    )
    vi.mocked(projectWorkflowsApi.get).mockImplementation(
      async () => studioRows[0],
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-saved-occupant-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    vi.mocked(projectWorkflowsApi.rename).mockImplementation(async () => {
      const moved = row('wf-saved-occupant', 'Moved Saved', {
        latest_version: 1,
      })
      studioRows = [moved]
      return moved
    })

    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([tempPath], 0, { [tempPath]: tempPath })

    let persistence1!: ReturnType<typeof useWorkflowPersistenceV2>
    const Host1 = defineComponent({
      setup() {
        persistence1 = useWorkflowPersistenceV2()
        return () => null
      },
    })
    const hostApp1 = createApp(Host1)
    const activePinia = getActivePinia()
    if (activePinia) hostApp1.use(activePinia)
    hostApp1.use(i18n)
    hostApp1.mount(document.createElement('div'))

    let hostApp2: ReturnType<typeof createApp> | null = null
    try {
      await persistence1.restoreWorkflowTabsState()
      await nextTick()

      const occupant = store.getWorkflowByPath(tempPath)
      assert.exists(occupant)
      await store.renameWorkflow(occupant, movedPath)
      await nextTick()

      expect(tabState.getOpenPaths()).toEqual({
        paths: [movedPath],
        activeIndex: 0,
      })
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)

      hostApp1.unmount()
      store.activeWorkflow = null
      for (const open of store.openWorkflows.slice()) {
        await store.closeWorkflow(open, { keepDraft: true })
      }
      clearUnrecoveredDraftPaths(studioScope)

      let persistence2!: ReturnType<typeof useWorkflowPersistenceV2>
      const Host2 = defineComponent({
        setup() {
          persistence2 = useWorkflowPersistenceV2()
          return () => null
        },
      })
      hostApp2 = createApp(Host2)
      if (activePinia) hostApp2.use(activePinia)
      hostApp2.use(i18n)
      hostApp2.mount(document.createElement('div'))

      await persistence2.restoreWorkflowTabsState()
      await nextTick()

      expect(useWorkflowStore().activeWorkflow?.path).toBe(movedPath)
      expect(store.openWorkflows.map((w) => w.path)).toEqual([
        movedPath,
        tempPath,
      ])
      const restoredTemp = store.getWorkflowByPath(tempPath)
      assert.exists(restoredTemp)
      const loadedTemp = await restoredTemp.load()
      expect(loadedTemp.activeState.extra).toEqual({
        marker: 'orphan-original-payload',
      })
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(false)
      expect(tabState.getOpenPaths()).toEqual({
        paths: [movedPath, tempPath],
        activeIndex: 0,
      })
      expect(tabState.getOpenPathDraftKeys()).toBeUndefined()
    } finally {
      hostApp1.unmount()
      hostApp2?.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('reopens a pending orphan temporary draft as a background tab on project switch back when its filename is now free', async () => {
    await enableProjectsAndSelect()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-orphan-switch-reopen'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const projectSwitch = useProjectSwitchStore()
    const tabState = useWorkflowTabState()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const movedPath = 'workflows/Moved Saved.json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'orphan-switch-payload' },
    }

    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        const blank = store.createTemporary(
          'Unsaved Workflow.json',
          defaultGraph,
        )
        await store.openWorkflow(blank)
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-moved', 'Moved Saved', { latest_version: 1 }),
    ])
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-moved', 'Moved Saved', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-moved-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })

    setSelectedProjectId('proj-studio')
    const studioScope = draftStore.getScope()
    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([movedPath], 0, { [tempPath]: tempPath })
    markUnrecoveredDraftPaths(studioScope, [tempPath])
    setSelectedProjectId(undefined)

    const defaultTab = store.createNewTemporary(
      'default-tab.json',
      defaultGraph,
    )
    await store.openWorkflow(defaultTab)

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

      expect(store.activeWorkflow?.path).toBe(movedPath)
      expect(store.openWorkflows.map((w) => w.path)).toEqual([
        movedPath,
        tempPath,
      ])
      const restoredTemp = store.getWorkflowByPath(tempPath)
      assert.exists(restoredTemp)
      const loadedTemp = await restoredTemp.load()
      expect(loadedTemp.activeState.extra).toEqual({
        marker: 'orphan-switch-payload',
      })
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(false)
    } finally {
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('keeps an orphan temporary draft protected and unopened on startup reload when its filename is still occupied', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    api.initialClientId = 'client-orphan-still-occupied'
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const tabState = useWorkflowTabState()
    const studioScope = draftStore.getScope()

    const tempPath = 'workflows/Unsaved Workflow (1).json'
    const otherPath = 'workflows/Active Saved.json'
    const originalTempDraft = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'orphan-still-occupied-payload' },
    }

    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(
      fromPartial({ serialize: () => structuredClone(defaultGraph) }),
    )
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(app, 'loadGraphData').mockImplementation(
      async (_graphData, _clean, _restoreView, workflow) => {
        if (typeof workflow === 'object' && workflow !== null) {
          await store.openWorkflow(workflow)
          return true
        }
        return true
      },
    )

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-active', 'Active Saved', { latest_version: 1 }),
      row('wf-still-occupies', 'Unsaved Workflow (1)', { latest_version: 1 }),
    ])
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-active', 'Active Saved', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-active-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })

    draftStore.saveDraft(tempPath, JSON.stringify(originalTempDraft), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    tabState.setOpenPaths([otherPath], 0, { [tempPath]: tempPath })

    let persistence!: ReturnType<typeof useWorkflowPersistenceV2>
    const PersistenceHost = defineComponent({
      setup() {
        persistence = useWorkflowPersistenceV2()
        return () => null
      },
    })
    const hostApp = createApp(PersistenceHost)
    const activePinia = getActivePinia()
    if (activePinia) hostApp.use(activePinia)
    hostApp.use(i18n)
    hostApp.mount(document.createElement('div'))

    try {
      await persistence.restoreWorkflowTabsState()
      await nextTick()

      expect(store.activeWorkflow?.path).toBe(otherPath)
      expect(store.openWorkflows.map((w) => w.path)).toEqual([otherPath])
      expect(isUnrecoveredDraftPath(studioScope, tempPath)).toBe(true)
      expect(tabState.getOpenPathDraftKeys()?.[tempPath]).toBe(tempPath)
      expect(
        JSON.parse(draftStore.getDraft(tempPath)?.data ?? '{}').extra,
      ).toEqual({ marker: 'orphan-still-occupied-payload' })
    } finally {
      hostApp.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('skips unmarked stored drafts when allocation skips a protected path so both drafts survive', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const studioScope = draftStore.getScope()

    const protectedPath = 'workflows/Unsaved Workflow.json'
    const otherTabPath = 'workflows/Unsaved Workflow (2).json'
    const protectedDraft = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'protected-original' },
    }
    const otherTabDraft = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'other-tab-unmarked' },
    }
    const newTabEdit = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'new-tab-3' },
    }

    draftStore.saveDraft(protectedPath, JSON.stringify(protectedDraft), {
      name: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    draftStore.saveDraft(otherTabPath, JSON.stringify(otherTabDraft), {
      name: 'Unsaved Workflow (2).json',
      isTemporary: true,
    })
    markUnrecoveredDraftPaths(studioScope, [protectedPath])

    const harness = createPersistenceTestHarness(store)
    try {
      const created = store.createNewTemporary(
        'Unsaved Workflow.json',
        defaultGraph,
      )
      expect(created.path).toBe('workflows/Unsaved Workflow (3).json')

      created.lastModified = Date.now() + 60_000
      const loaded = await store.openWorkflow(created)
      loaded.changeTracker.activeState = newTabEdit
      loaded.isModified = true
      harness.flushAutosave(newTabEdit)

      expect(draftExtra(draftStore, protectedPath)).toEqual({
        marker: 'protected-original',
      })
      expect(draftExtra(draftStore, otherTabPath)).toEqual({
        marker: 'other-tab-unmarked',
      })
      expect(draftExtra(draftStore, created.path)).toEqual({
        marker: 'new-tab-3',
      })
    } finally {
      harness.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('rejects renaming a workflow onto a protected draft path so later edits continue to autosave', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const studioScope = draftStore.getScope()

    const protectedPath = 'workflows/Unsaved Workflow.json'
    const protectedDraft = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'protected-original' },
    }
    const laterEdit = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'still-autosaved-on-old-path' },
    }

    draftStore.saveDraft(protectedPath, JSON.stringify(protectedDraft), {
      name: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    markUnrecoveredDraftPaths(studioScope, [protectedPath])

    const harness = createPersistenceTestHarness(store)
    try {
      const temp = store.createNewTemporary('my-temp.json', defaultGraph)
      const loaded = await store.openWorkflow(temp)

      expect(await store.renameWorkflow(loaded, protectedPath)).toBe(false)
      expect(loaded.path).toBe('workflows/my-temp.json')

      loaded.changeTracker.activeState = laterEdit
      loaded.isModified = true
      harness.flushAutosave(laterEdit)

      expect(draftExtra(draftStore, protectedPath)).toEqual({
        marker: 'protected-original',
      })
      expect(draftExtra(draftStore, loaded.path)).toEqual({
        marker: 'still-autosaved-on-old-path',
      })
    } finally {
      harness.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('keeps allocator and rename behavior identical to main when Projects is off even with a stored draft at (2)', async () => {
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()

    const secondPath = 'workflows/Unsaved Workflow (2).json'
    const secondDraft = {
      ...structuredClone(defaultGraph),
      extra: { marker: 'existing-draft-2' },
    }
    draftStore.saveDraft(secondPath, JSON.stringify(secondDraft), {
      name: 'Unsaved Workflow (2).json',
      isTemporary: true,
    })

    const created = store.createNewTemporary(
      'Unsaved Workflow.json',
      defaultGraph,
    )
    expect(useProjectsStore().available).toBe(false)
    expect(created.path).toBe('workflows/Unsaved Workflow.json')
    expect(draftExtra(draftStore, secondPath)).toEqual({
      marker: 'existing-draft-2',
    })

    const renamed = await store.renameWorkflow(
      created,
      'workflows/Renamed Flag Off.json',
    )
    expect(renamed).toBe(true)
    expect(created.path).toBe('workflows/Renamed Flag Off.json')
  })

  it('refuses Save As of a temporary workflow onto a protected path before deleting its saved occupant', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const service = useWorkflowService()
    const studioScope = draftStore.getScope()
    const protectedPath = 'workflows/Unsaved Workflow.json'

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-occupant', 'Unsaved Workflow', { latest_version: 1 }),
    ])
    await store.syncWorkflows()
    const occupant = store.getWorkflowByPath(protectedPath)
    assert.exists(occupant)

    draftStore.saveDraft(
      protectedPath,
      JSON.stringify({
        ...structuredClone(defaultGraph),
        extra: { marker: 'protected-temp' },
      }),
      { name: 'Unsaved Workflow.json', isTemporary: true },
    )
    markUnrecoveredDraftPaths(studioScope, [protectedPath])

    const harness = createPersistenceTestHarness(store)
    const toastErrorSpy = vi.spyOn(useToast(), 'error')
    const deleteSpy = vi.spyOn(store, 'deleteWorkflow')
    const dialogSpy = confirmEveryDialog()

    try {
      const otherTemp = store.createNewTemporary(
        'other-temp.json',
        defaultGraph,
      )
      await store.openWorkflow(otherTemp)

      const saved = await service.saveWorkflowAs(otherTemp, {
        filename: 'Unsaved Workflow.json',
      })

      expect(saved).toBe(false)
      expect(dialogSpy).not.toHaveBeenCalled()
      expect(deleteSpy).not.toHaveBeenCalled()
      expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()
      expect(store.getWorkflowByPath(protectedPath)?.instanceId).toBe(
        occupant.instanceId,
      )
      expect(toastErrorSpy).toHaveBeenCalledOnce()
      expect(draftExtra(draftStore, protectedPath)).toEqual({
        marker: 'protected-temp',
      })
    } finally {
      harness.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('refuses Save As of a saved workflow onto a protected path before deleting its saved occupant', async () => {
    await enableProjectsAndSelect('proj-studio')
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const draftStore = useWorkflowDraftStoreV2()
    const store = useWorkflowStore()
    const service = useWorkflowService()
    const studioScope = draftStore.getScope()
    const protectedPath = 'workflows/Unsaved Workflow.json'

    vi.mocked(projectWorkflowsApi.list).mockResolvedValue([
      row('wf-occupant', 'Unsaved Workflow', { latest_version: 1 }),
      row('wf-source', 'Source Saved', { latest_version: 1 }),
    ])
    vi.mocked(projectWorkflowsApi.get).mockResolvedValue(
      row('wf-source', 'Source Saved', { latest_version: 1 }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValue({
      id: 'wf-source-v1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: structuredClone(defaultGraph),
    })
    await store.syncWorkflows()
    const occupant = store.getWorkflowByPath(protectedPath)
    const source = store.getWorkflowByPath('workflows/Source Saved.json')
    assert.exists(occupant)
    assert.exists(source)

    draftStore.saveDraft(
      protectedPath,
      JSON.stringify({
        ...structuredClone(defaultGraph),
        extra: { marker: 'protected-temp' },
      }),
      { name: 'Unsaved Workflow.json', isTemporary: true },
    )
    markUnrecoveredDraftPaths(studioScope, [protectedPath])

    const harness = createPersistenceTestHarness(store)
    const toastErrorSpy = vi.spyOn(useToast(), 'error')
    const deleteSpy = vi.spyOn(store, 'deleteWorkflow')

    try {
      await store.openWorkflow(source)

      const saved = await service.saveWorkflowAs(source, {
        filename: 'Unsaved Workflow.json',
      })

      expect(saved).toBe(false)
      expect(deleteSpy).not.toHaveBeenCalled()
      expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()
      expect(store.getWorkflowByPath(protectedPath)?.instanceId).toBe(
        occupant.instanceId,
      )
      expect(toastErrorSpy).toHaveBeenCalledOnce()
    } finally {
      harness.unmount()
      clearUnrecoveredDraftPaths(studioScope)
    }
  })

  it('overwrites an existing saved workflow on confirmed Save As when Projects is off', async () => {
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    const store = useWorkflowStore()
    const service = useWorkflowService()
    const targetPath = 'workflows/existing.json'

    vi.mocked(api.listUserDataFullInfo).mockResolvedValue([
      { path: 'existing.json', modified: 1000, size: 42 },
    ])
    vi.mocked(api.getUserData).mockResolvedValue(
      new Response(JSON.stringify(defaultGraph), { status: 200 }),
    )
    vi.mocked(api.storeUserData).mockResolvedValue(
      new Response(
        JSON.stringify({ path: targetPath, modified: 2000, size: 64 }),
        { status: 200 },
      ),
    )
    await store.syncWorkflows()

    const harness = createPersistenceTestHarness(store)
    const deleteSpy = vi.spyOn(store, 'deleteWorkflow')
    confirmEveryDialog()

    try {
      const temp = store.createNewTemporary('replacement.json', defaultGraph)
      await store.openWorkflow(temp)

      expect(useProjectsStore().available).toBe(false)
      const saved = await service.saveWorkflowAs(temp, {
        filename: 'existing.json',
      })

      expect(saved).toBe(true)
      expect(deleteSpy).toHaveBeenCalledOnce()
      expect(store.getWorkflowByPath(targetPath)?.instanceId).toBe(
        temp.instanceId,
      )
    } finally {
      harness.unmount()
    }
  })

  it('opens a workflow file as a temporary workflow and saves it into the selected non-default project via POST /api/workflows', async () => {
    await enableProjectsAndSelect('proj-studio')
    const store = useWorkflowStore()
    const service = useWorkflowService()
    const importedGraph = {
      ...structuredClone(defaultGraph),
      extra: { importedMarker: 'from-local-file' },
    }
    const sourceSnapshot = structuredClone(importedGraph)
    const mockGraph = fromPartial<typeof app.rootGraph>({
      id: importedGraph.id,
      extra: {},
      serialize: () => importedGraph,
    })
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(mockGraph)
    vi.spyOn(useApp(), 'rootGraphOrUndefined', 'get').mockReturnValue(mockGraph)
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(useDialogStore(), 'showDialog').mockImplementation(({ props }) => {
      if (
        props &&
        'onConfirm' in props &&
        typeof props.onConfirm === 'function'
      ) {
        props.onConfirm('defaultValue' in props ? props.defaultValue : '')
      }
      return fromPartial({})
    })

    await service.afterLoadNewGraph({
      value: 'imported-portrait',
      workflowData: importedGraph,
      graph: mockGraph,
    })

    const opened = store.activeWorkflow
    assert(opened)
    expect(opened.isTemporary).toBe(true)
    expect(opened.isPersisted).toBe(false)
    expect(opened.path).toBe('workflows/imported-portrait.json')
    expect(projectWorkflowsApi.create).not.toHaveBeenCalled()
    expect(api.storeUserData).not.toHaveBeenCalled()

    vi.mocked(projectWorkflowsApi.create).mockResolvedValueOnce(
      row('wf-imported', 'imported-portrait', {
        latest_version: 1,
        project_id: 'proj-studio',
      }),
    )

    const saved = await service.saveWorkflow(opened)

    expect(saved).toBe(true)
    expect(currentProjectId()).toBe('proj-studio')
    expect(projectWorkflowsApi.create).toHaveBeenCalledWith({
      name: 'imported-portrait',
      workflow_json: expect.objectContaining({
        extra: { importedMarker: 'from-local-file' },
      }),
      default_view: 'workflow',
    })
    expect(api.storeUserData).not.toHaveBeenCalled()
    expect(opened.isPersisted).toBe(true)
    expect(getProjectWorkflowMeta(opened.instanceId)).toMatchObject({
      id: 'wf-imported',
      projectId: 'proj-studio',
      latestVersion: 1,
    })
    expect(importedGraph).toEqual(sourceSnapshot)
  })

  it('saves an opened workflow file to userdata when Projects is off', async () => {
    const store = useWorkflowStore()
    const service = useWorkflowService()
    const importedGraph = {
      ...structuredClone(defaultGraph),
      extra: { importedMarker: 'from-local-file-projects-off' },
    }
    const mockGraph = fromPartial<typeof app.rootGraph>({
      id: importedGraph.id,
      extra: {},
      serialize: () => importedGraph,
    })
    vi.spyOn(useApp(), 'rootGraph', 'get').mockReturnValue(mockGraph)
    vi.spyOn(useApp(), 'rootGraphOrUndefined', 'get').mockReturnValue(mockGraph)
    vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(
      fromPartial({ read_only: false }),
    )
    vi.spyOn(useDialogStore(), 'showDialog').mockImplementation(({ props }) => {
      if (
        props &&
        'onConfirm' in props &&
        typeof props.onConfirm === 'function'
      ) {
        props.onConfirm('defaultValue' in props ? props.defaultValue : '')
      }
      return fromPartial({})
    })
    vi.mocked(api.storeUserData).mockResolvedValue(
      new Response(
        JSON.stringify({
          path: 'workflows/imported-portrait.json',
          modified: 2000,
          size: 64,
        }),
        { status: 200 },
      ),
    )

    await service.afterLoadNewGraph({
      value: 'imported-portrait',
      workflowData: importedGraph,
      graph: mockGraph,
    })

    const opened = store.activeWorkflow
    assert(opened)
    expect(useProjectsStore().available).toBe(false)

    const saved = await service.saveWorkflow(opened)

    expect(saved).toBe(true)
    expect(api.storeUserData).toHaveBeenCalledOnce()
    const [storedPath, storedContent] = vi.mocked(api.storeUserData).mock
      .calls[0]
    expect(storedPath).toBe('workflows/imported-portrait.json')
    expect(typeof storedContent).toBe('string')
    assert(typeof storedContent === 'string')
    expect(JSON.parse(storedContent)).toMatchObject({
      extra: { importedMarker: 'from-local-file-projects-off' },
    })
    expect(projectWorkflowsApi.create).not.toHaveBeenCalled()
  })
})
