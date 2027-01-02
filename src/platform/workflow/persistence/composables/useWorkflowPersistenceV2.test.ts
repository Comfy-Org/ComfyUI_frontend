import { reportError } from '@comfyorg/telemetry/reportError'
import {
  assert,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { computed, createApp, defineComponent, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { endGraphLoad, beginGraphLoad } from '@/core/graph/graphLoadState'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  invalidateCanvasTracker,
  resetCanvasTrackerForTest,
} from '@/platform/workflow/core/canvasTrackerOwnership'
import type { useWorkflowLinkUrlLoader } from '@/platform/workflow/management/composables/useWorkflowLinkUrlLoader'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { DRAFT_PAYLOAD_BUDGET_BYTES } from '@/platform/workflow/persistence/base/draftPayloadStore'
import { MAX_DRAFTS } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import * as storageIO from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { createIndexedDbDraftHarness } from '@/platform/workflow/persistence/stores/__tests__/workflowDraftIndexedDb'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import {
  clearUnrecoveredDraftPaths,
  isUnrecoveredDraftPath,
  markUnrecoveredDraftPaths,
} from '@/platform/workspace/projects/projectSwitchState'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { ChangeTracker } from '@/scripts/changeTracker'
import { blankGraph } from '@/scripts/defaultGraph'
import { useNewUserService } from '@/services/useNewUserService'
import { isValidUuid } from '@/utils/formatUtil'

import { useWorkflowPersistenceV2 } from './useWorkflowPersistenceV2'

const apiEvents: EventTarget = api

function draftScope(subject: string, workspaceId: string): string {
  return `${encodeURIComponent(subject)}:${workspaceId}`
}

vi.mock(
  import('@/platform/workflow/sharing/composables/useSharedWorkflowUrlLoader'),
  () => ({
    useSharedWorkflowUrlLoader: () => ({
      loadSharedWorkflowFromUrl: vi.fn().mockResolvedValue('not-present'),
    }),
  }),
)

const openWorkflowMock = vi.fn()
const loadBlankWorkflowMock = vi.fn()
vi.mock<unknown>(
  import('@/platform/workflow/management/services/workflowService'),
  () => ({
    useWorkflowService: () => ({
      openWorkflow: openWorkflowMock,
      loadBlankWorkflow: loadBlankWorkflowMock,
    }),
  }),
)

vi.mock(
  import('@/platform/workflow/templates/composables/useTemplateUrlLoader'),
  () => ({
    useTemplateUrlLoader: () => ({
      loadTemplateFromUrl: vi.fn(),
      clearTemplateUrlIntent: vi.fn(),
    }),
  }),
)

const workflowLinkUrlLoader = vi.hoisted(() => ({
  openWorkflowLinkFromUrl: vi.fn<
    ReturnType<typeof useWorkflowLinkUrlLoader>['openWorkflowLinkFromUrl']
  >(async () => 'absent'),
  isLinkSettled: vi.fn<
    ReturnType<typeof useWorkflowLinkUrlLoader>['isLinkSettled']
  >(() => false),
  hasLinkInFlight: vi.fn<
    ReturnType<typeof useWorkflowLinkUrlLoader>['hasLinkInFlight']
  >(() => false),
}))

vi.mock(
  import('@/platform/workflow/management/composables/useWorkflowLinkUrlLoader'),
  () => ({ useWorkflowLinkUrlLoader: () => workflowLinkUrlLoader }),
)

const folderWorkflowsUrlLoader = vi.hoisted(() => ({
  openFolderWorkflowsFromUrl: vi.fn(async () => false),
}))

vi.mock(
  import('@/platform/workflow/management/composables/useFolderWorkflowsUrlLoader'),
  () => ({
    useFolderWorkflowsUrlLoader: () => folderWorkflowsUrlLoader,
  }),
)

const routeMocks = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
}))

vi.mock<unknown>(import('vue-router'), () => ({
  useRoute: () => ({
    get query() {
      return routeMocks.query
    },
  }),
  useRouter: () => ({
    replace: vi.fn(),
  }),
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

const preservedQueryMocks = vi.hoisted(() => ({
  payloads: {} as Record<string, Record<string, string> | undefined>,
}))

vi.mock<unknown>(import('@/platform/navigation/preservedQueryManager'), () => ({
  hydratePreservedQuery: vi.fn(),
  mergePreservedQueryIntoQuery: vi.fn(
    (namespace: string, query: Record<string, unknown> = {}) => {
      const payload = preservedQueryMocks.payloads[namespace]
      if (!payload) return undefined
      const next: Record<string, unknown> = { ...query }
      let changed = false
      for (const [key, value] of Object.entries(payload)) {
        if (typeof next[key] === 'string') continue
        next[key] = value
        changed = true
      }
      return changed ? next : undefined
    },
  ),
}))

vi.mock<unknown>(
  import('@/platform/navigation/preservedQueryNamespaces'),
  () => ({
    PRESERVED_QUERY_NAMESPACES: {
      TEMPLATE: 'template',
      SHARE: 'share',
      LOCAL_HANDOFF: 'local_handoff',
    },
  }),
)

const distributionMocks = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distributionMocks.isCloud
  },
}))

const mocks = vi.hoisted(() => {
  const state = {
    currentGraph: {} as Record<string, unknown>,
  }
  const serializeMock = vi.fn(() => state.currentGraph)
  const loadGraphDataMock = vi.fn()
  return { state, serializeMock, loadGraphDataMock }
})

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    graph: {
      serialize: () => mocks.serializeMock(),
    },
    rootGraph: {
      serialize: () => mocks.serializeMock(),
    },
    loadGraphData: (...args: unknown[]) => mocks.loadGraphDataMock(...args),
    canvas: {},
  },
}))

vi.mock(import('@/scripts/api'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const refreshRemoteConfigMock = vi.hoisted(() => vi.fn<() => Promise<void>>())
vi.mock(import('@/platform/remoteConfig/refreshRemoteConfig'), () => ({
  refreshRemoteConfig: refreshRemoteConfigMock,
}))

type WorkflowPersistence = ReturnType<typeof useWorkflowPersistenceV2>

beforeEach(() => {
  useWorkflowStore().provideChangeTracker(ChangeTracker)
  vi.mocked(useCommandStore().execute).mockResolvedValue(undefined)
  openWorkflowMock.mockResolvedValue(true)
})

describe('useWorkflowPersistenceV2', () => {
  const mountedApps: Array<{
    app: ReturnType<typeof createApp>
    container: HTMLElement
  }> = []

  beforeEach(() => {
    storageIO.resetStorageAvailable()
    useSettingStore().settingValues['Comfy.Workflow.Persist'] = true
    mocks.state.currentGraph = { initial: true }
    mocks.serializeMock.mockImplementation(() => mocks.state.currentGraph)
    api.clientId = 'test-client'
    api.initialClientId = 'test-client'
    routeMocks.query = {}
    folderWorkflowsUrlLoader.openFolderWorkflowsFromUrl.mockResolvedValue(false)
    preservedQueryMocks.payloads = {}
    distributionMocks.isCloud = false
    vi.mocked(useCurrentUser()).isAuthInitialized = computed(() => true)
    Object.assign(useTeamWorkspaceStore(), { initState: 'uninitialized' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
  })

  afterEach(() => {
    for (const { app, container } of mountedApps.splice(0)) {
      app.unmount()
      container.remove()
    }
  })

  function mountWorkflowPersistence(): WorkflowPersistence {
    let persistence: WorkflowPersistence | undefined
    const HostComponent = defineComponent({
      setup() {
        persistence = useWorkflowPersistenceV2()
        return () => null
      },
    })
    const app = createApp(HostComponent)
    app.use(
      createI18n({
        // Empty messages make t(key) return the key, matching the old i18n mock.
        legacy: false,
        locale: 'en',
        messages: { en: {} },
        missingWarn: false,
        fallbackWarn: false,
      }),
    )
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      app.mount(container)
      mountedApps.push({ app, container })
    } catch (error) {
      container.remove()
      throw error
    }

    if (!persistence) {
      throw new Error('Failed to mount workflow persistence composable')
    }

    return persistence
  }

  function writeTabState(paths: string[], activeIndex: number) {
    const pointer = {
      workspaceId: 'personal',
      paths,
      activeIndex,
    }
    sessionStorage.setItem(
      `Comfy.Workflow.OpenPaths:test-client`,
      JSON.stringify(pointer),
    )
  }

  function writeActivePath(path: string) {
    const pointer = {
      workspaceId: 'personal',
      path,
    }
    sessionStorage.setItem(
      `Comfy.Workflow.ActivePath:test-client`,
      JSON.stringify(pointer),
    )
  }

  async function loadBlankIntoActiveWorkflow() {
    const workflowStore = useWorkflowStore()
    const blank = workflowStore.createTemporary('unsaved-workflow.json')
    await workflowStore.openWorkflow(blank)
  }

  function createDeferred<T = void>() {
    let resolve!: (value: T | PromiseLike<T>) => void
    const promise = new Promise<T>((res) => {
      resolve = res
    })
    return { promise, resolve }
  }

  describe('IndexedDB retention retry', () => {
    const { createMemoryBackend, hydrateWith } =
      createIndexedDbDraftHarness(localStorage)

    it('does not save after reclaiming space while canvas capture is blocked', async () => {
      await hydrateWith(createMemoryBackend().backend)
      const store = useWorkflowStore()
      const workflow = await store.createTemporary('Draft.json').load()
      await store.openWorkflow(workflow)
      mountWorkflowPersistence()
      await nextTick()
      const drafts = useWorkflowDraftStoreV2()
      let finishReclaim: (reclaimed: boolean) => void = () => {}
      vi.spyOn(drafts, 'reclaimDraftSpace').mockReturnValue(
        new Promise<boolean>((resolve) => {
          finishReclaim = resolve
        }),
      )
      const save = vi.spyOn(drafts, 'saveDraft').mockReturnValueOnce(false)
      mocks.state.currentGraph = { ...blankGraph, extra: { marker: 'idle' } }
      apiEvents.dispatchEvent(new Event('graphChanged'))
      await vi.advanceTimersByTimeAsync(512)
      expect(save).toHaveBeenCalledOnce()

      invalidateCanvasTracker()
      try {
        finishReclaim(true)
        await vi.advanceTimersByTimeAsync(0)
      } finally {
        resetCanvasTrackerForTest()
      }
      expect(save).toHaveBeenCalledOnce()
    })

    it('retries at the later deadline when a second refusal extends the backoff', async () => {
      await hydrateWith(createMemoryBackend().backend)
      const store = useWorkflowStore()
      const workflow = await store.createTemporary('Draft.json').load()
      await store.openWorkflow(workflow)
      mountWorkflowPersistence()
      await nextTick()
      const drafts = useWorkflowDraftStoreV2()
      let finishReclaim: (reclaimed: boolean) => void = () => {}
      vi.spyOn(drafts, 'reclaimDraftSpace').mockReturnValue(
        new Promise<boolean>((resolve) => {
          finishReclaim = resolve
        }),
      )
      const save = vi
        .spyOn(drafts, 'saveDraft')
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(false)
      mocks.state.currentGraph = { ...blankGraph, extra: { marker: 'idle' } }
      apiEvents.dispatchEvent(new Event('graphChanged'))
      await vi.advanceTimersByTimeAsync(512)
      expect(save).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(1_000)
      finishReclaim(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(save).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(12_000)
      expect(save).toHaveBeenCalledTimes(3)
    })

    async function prepareFullDraftStorage() {
      const workflowStore = useWorkflowStore()
      const draftStore = useWorkflowDraftStoreV2()
      draftStore.setAuthSubject(distributionMocks.isCloud ? null : undefined)
      const scope = draftStore.getScope()
      const payloadId = (path: string) => `${scope}:${hashPath(path)}`
      const closed = new ComfyWorkflow({
        path: 'workflows/SavedClosed.json',
        modified: 1,
        size: 1,
      })
      vi.mocked(api.getUserData).mockResolvedValueOnce(
        Response.json({
          ...blankGraph,
          extra: { padding: 'x'.repeat(DRAFT_PAYLOAD_BUDGET_BYTES / 2 - 1024) },
        }),
      )
      await closed.load()
      workflowStore.attachWorkflow(closed)
      const savedJson = JSON.stringify(closed.initialState)
      const { backend, data, holdNextWrite } = createMemoryBackend({
        seed: [[payloadId(closed.path), { data: savedJson, updatedAt: 1 }]],
      })
      await hydrateWith(backend)
      expect(
        draftStore.saveDraft(closed.path, savedJson, {
          name: closed.key,
          isTemporary: false,
        }),
      ).toBe(true)
      await vi.runAllTimersAsync()
      const workflow = await workflowStore
        .createTemporary('Current.json')
        .load()
      await workflowStore.openWorkflow(workflow)
      mountWorkflowPersistence()
      await nextTick()
      const edit = {
        ...blankGraph,
        extra: { marker: 'first-edit', padding: 'y'.repeat(2048) },
      }
      mocks.state.currentGraph = edit
      return {
        workflow,
        closed,
        draftStore,
        data,
        holdNextWrite,
        edit,
        payloadId,
      }
    }

    it('persists a refused edit automatically after reclaiming a loaded saved-identical closed draft', async () => {
      const { workflow, closed, draftStore, data, edit, payloadId } =
        await prepareFullDraftStorage()

      apiEvents.dispatchEvent(new Event('graphChanged'))
      await vi.runAllTimersAsync()

      expect(data.has(payloadId(closed.path))).toBe(false)
      expect(data.get(payloadId(workflow.path))?.data).toBe(
        JSON.stringify(edit),
      )
      expect(draftStore.getDraft(workflow.path)?.data).toBe(
        JSON.stringify(edit),
      )
    })

    it('retries fresh graph content after held reclamation without another graphChanged event', async () => {
      const { workflow, closed, data, holdNextWrite, payloadId } =
        await prepareFullDraftStorage()
      const held = holdNextWrite()
      apiEvents.dispatchEvent(new Event('graphChanged'))
      await vi.runAllTimersAsync()
      expect(held.started()).toBe(true)
      expect(data.has(payloadId(workflow.path))).toBe(false)

      const latest = { ...blankGraph, extra: { marker: 'latest-edit' } }
      mocks.state.currentGraph = latest
      held.release()
      await vi.runAllTimersAsync()

      expect(data.has(payloadId(closed.path))).toBe(false)
      expect(data.get(payloadId(workflow.path))?.data).toBe(
        JSON.stringify(latest),
      )
    })

    it('does not resurrect a refused edit after signout during reclamation', async () => {
      distributionMocks.isCloud = true
      const { workflow, draftStore, data, holdNextWrite, payloadId } =
        await prepareFullDraftStorage()
      const held = holdNextWrite()
      apiEvents.dispatchEvent(new Event('graphChanged'))
      await vi.runAllTimersAsync()
      expect(held.started()).toBe(true)

      vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]()
      held.release()
      await vi.runAllTimersAsync()

      expect(data.has(payloadId(workflow.path))).toBe(false)
      expect(draftStore.getDraft(workflow.path)).toBeNull()
    })

    it.for([
      {
        name: 'active workflow change',
        invalidate: async () => {
          useWorkflowStore().activeWorkflow = null
          await nextTick()
        },
      },
      {
        name: 'project scope change',
        invalidate: async () => {
          onTestFinished(() => setSelectedProjectId(undefined))
          setSelectedProjectId('another-project')
          await nextTick()
        },
      },
      {
        name: 'draft discard',
        invalidate: async (workflow: ComfyWorkflow) => {
          await useWorkflowStore().closeWorkflow(workflow)
          await nextTick()
        },
      },
      {
        name: 'composable disposal',
        invalidate: async () => {
          const [mounted] = mountedApps.splice(-1)
          mounted.app.unmount()
          mounted.container.remove()
          await nextTick()
        },
      },
    ])(
      'does not resurrect a refused edit after $name during reclamation',
      async ({ invalidate }) => {
        const { workflow, draftStore, data, holdNextWrite, payloadId } =
          await prepareFullDraftStorage()
        const held = holdNextWrite()
        apiEvents.dispatchEvent(new Event('graphChanged'))
        await vi.runAllTimersAsync()
        expect(held.started()).toBe(true)
        expect(draftStore.getDraft(workflow.path)).toBeNull()

        await invalidate(workflow)
        held.release()
        await vi.runAllTimersAsync()

        expect(data.has(payloadId(workflow.path))).toBe(false)
        expect(draftStore.getDraft(workflow.path)).toBeNull()
      },
    )
  })

  describe('persistence toggle', () => {
    it('resets the V2 draft store only after workflow persistence is disabled', async () => {
      const draftStore = useWorkflowDraftStoreV2()
      const resetSpy = vi.spyOn(draftStore, 'reset')

      mountWorkflowPersistence()
      expect(resetSpy).not.toHaveBeenCalled()

      useSettingStore().settingValues['Comfy.Workflow.Persist'] = false
      await nextTick()

      expect(resetSpy).toHaveBeenCalledOnce()
    })
  })

  it('keeps one save-failure notification across workflow transitions until recovery', async () => {
    await loadBlankIntoActiveWorkflow()
    const workflowStore = useWorkflowStore()
    const draftStore = useWorkflowDraftStoreV2()
    const saveDraftSpy = vi
      .spyOn(draftStore, 'saveDraft')
      .mockReturnValue(false)
    const toastSpy = vi.spyOn(useToast(), 'error')

    mountWorkflowPersistence()
    mocks.state.currentGraph = { nodes: [{ id: 1 }] }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)
    expect(toastSpy).toHaveBeenCalledOnce()

    const second = workflowStore.createTemporary('second-workflow.json')
    await workflowStore.openWorkflow(second)
    await nextTick()
    await vi.advanceTimersByTimeAsync(512)
    expect(saveDraftSpy).toHaveBeenCalledTimes(2)
    expect(toastSpy).toHaveBeenCalledOnce()

    saveDraftSpy.mockReturnValueOnce(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(saveDraftSpy).toHaveBeenCalledTimes(3)
    mocks.state.currentGraph = { nodes: [{ id: 3 }] }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)

    mocks.state.currentGraph = { nodes: [{ id: 4 }] }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)
    expect(toastSpy).toHaveBeenCalledTimes(2)
  })

  describe('loadPreviousWorkflowFromStorage', () => {
    it('waits for cloud authentication before restoring a workflow', async () => {
      distributionMocks.isCloud = true
      const authInitialized = ref(false)
      vi.mocked(useCurrentUser()).isAuthInitialized = computed(
        () => authInitialized.value,
      )
      const loadWorkflowsSpy = vi
        .spyOn(useWorkflowStore(), 'loadWorkflows')
        .mockResolvedValue()

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()
      await Promise.resolve()

      expect(loadWorkflowsSpy).not.toHaveBeenCalled()

      const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      onUserResolved({ id: 'user-a' })
      authInitialized.value = true
      await nextTick()
      await pending

      expect(loadWorkflowsSpy).toHaveBeenCalledOnce()
    })

    it('does not restore the active workflow early when open tab state exists', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const workflowA = workflowStore.createTemporary('WorkflowA.json')
      const workflowB = workflowStore.createTemporary('WorkflowB.json')

      writeTabState([workflowA.path, workflowB.path], 0)
      writeActivePath(workflowB.path)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(openWorkflowMock).not.toHaveBeenCalled()
      expect(mocks.loadGraphDataMock).not.toHaveBeenCalled()
    })

    it('waits for workflow metadata before restoring the session workflow', async () => {
      const workflowStore = useWorkflowStore()
      const loadWorkflowsSpy = vi.spyOn(workflowStore, 'loadWorkflows')
      const savedWorkflow = workflowStore.createTemporary('SavedWorkflow.json')
      writeActivePath(savedWorkflow.path)

      const gate = createDeferred()
      loadWorkflowsSpy.mockReturnValue(gate.promise)

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()

      await vi.waitFor(() => expect(loadWorkflowsSpy).toHaveBeenCalledOnce())
      expect(openWorkflowMock).not.toHaveBeenCalled()
      expect(mocks.loadGraphDataMock).not.toHaveBeenCalled()

      gate.resolve()
      await pending

      expect(openWorkflowMock).toHaveBeenCalledWith(savedWorkflow, {
        isCurrent: expect.any(Function),
      })
    })

    it('loads saved workflow when draft is missing for session path', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const savedWorkflow = workflowStore.createTemporary('SavedWorkflow.json')

      // Set session path to the saved workflow but do NOT create a draft
      writeActivePath(savedWorkflow.path)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      // Should call workflowService.openWorkflow with the saved workflow
      expect(openWorkflowMock).toHaveBeenCalledWith(savedWorkflow, {
        isCurrent: expect.any(Function),
      })
      // Should NOT fall through to loadGraphData (fallbackToLatestDraft)
      expect(mocks.loadGraphDataMock).not.toHaveBeenCalled()
    })

    it('falls back to the latest draft when the session workflow does not open', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const savedWorkflow = workflowStore.createTemporary('Unreadable.json')
      writeActivePath(savedWorkflow.path)
      openWorkflowMock.mockResolvedValue(false)
      const draftStore = useWorkflowDraftStoreV2()
      const fallback = vi
        .spyOn(draftStore, 'loadPersistedWorkflow')
        .mockResolvedValue(false)

      const { initializeWorkflow } = mountWorkflowPersistence()
      const outcome = await initializeWorkflow()

      expect(fallback).toHaveBeenLastCalledWith(
        expect.objectContaining({ fallbackToLatestDraft: true }),
      )
      expect(outcome).not.toBe('restored')
    })

    it('keeps the newer session when a stale restore rejects after logout', async () => {
      distributionMocks.isCloud = true
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const savedWorkflow = workflowStore.createTemporary('SavedWorkflow.json')
      writeActivePath(savedWorkflow.path)
      let rejectOpen!: (error: Error) => void
      openWorkflowMock.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectOpen = reject
          }),
      )

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()
      await vi.waitFor(() => expect(openWorkflowMock).toHaveBeenCalledOnce())

      vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]()
      rejectOpen(new Error('request aborted'))

      await expect(pending).resolves.toBe('restored')
      expect(loadBlankWorkflowMock).not.toHaveBeenCalled()
      expect(mocks.loadGraphDataMock).not.toHaveBeenCalled()
    })

    it('prefers draft over saved workflow when draft exists', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const draftStore = useWorkflowDraftStoreV2()

      const workflow = workflowStore.createTemporary('DraftWorkflow.json')
      const draftData = JSON.stringify({ nodes: [], title: 'draft' })
      draftStore.saveDraft(workflow.path, draftData, {
        name: 'DraftWorkflow.json',
        isTemporary: true,
      })
      writeActivePath(workflow.path)

      mocks.loadGraphDataMock.mockResolvedValue(undefined)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      // Should load draft via loadGraphData, not via workflowService.openWorkflow
      expect(mocks.loadGraphDataMock).toHaveBeenCalled()
      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('falls back to latest draft only when no session path exists', async () => {
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      const draftStore = useWorkflowDraftStoreV2()

      // No session path set, but a draft exists
      const draftData = JSON.stringify({ nodes: [], title: 'latest' })
      draftStore.saveDraft('workflows/Other.json', draftData, {
        name: 'Other.json',
        isTemporary: true,
      })

      mocks.loadGraphDataMock.mockResolvedValue(undefined)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      // Should load via fallbackToLatestDraft
      expect(mocks.loadGraphDataMock).toHaveBeenCalled()
      expect(openWorkflowMock).not.toHaveBeenCalled()
    })
  })

  describe('latest saved workflow fallback (BE-30101)', () => {
    function publishWorkspaceAnswer(enabled: boolean) {
      Object.assign(useFeatureFlags().flags, {
        openLatestSavedWorkflowEnabled: enabled,
      })
      useRemoteConfigStore().acceptConfig(
        { open_latest_saved_workflow_enabled: enabled },
        true,
      )
    }

    beforeEach(() => {
      Object.assign(useTeamWorkspaceStore(), {
        initState: 'ready',
        activeWorkspaceId: 'ws-personal',
      })
      useRemoteConfigStore().invalidate()
      Object.assign(useFeatureFlags().flags, {
        openLatestSavedWorkflowEnabled: false,
      })
      refreshRemoteConfigMock.mockImplementation(async () =>
        publishWorkspaceAnswer(true),
      )
    })

    function attachSaved(name: string, modified: number) {
      const workflow = new ComfyWorkflow({
        path: `workflows/${name}`,
        modified,
        size: 1,
      })
      useWorkflowStore().attachWorkflow(workflow)
      return workflow
    }

    it('opens the most recently saved workflow on Cloud when nothing is stored locally', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Older.json', 1_000)
      const latest = attachSaved('Latest.json', 3_000)
      attachSaved('Middle.json', 2_000)

      const { initializeWorkflow } = mountWorkflowPersistence()
      const outcome = await initializeWorkflow()

      expect(openWorkflowMock).toHaveBeenCalledTimes(1)
      expect(openWorkflowMock).toHaveBeenCalledWith(latest, {
        contentTimeoutMs: expect.any(Number),
        isCurrent: expect.any(Function),
      })
      expect(outcome).toBe('restored')
    })

    it('keeps a local draft ahead of the latest saved workflow', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)
      vi.spyOn(
        useWorkflowDraftStoreV2(),
        'loadPersistedWorkflow',
      ).mockResolvedValue(true)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('leaves a link that opens its own workflow alone', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)
      routeMocks.query = { template: 'default' }

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('decides on the workspace-scoped answer, not the startup config', async () => {
      distributionMocks.isCloud = true
      Object.assign(useFeatureFlags().flags, {
        openLatestSavedWorkflowEnabled: true,
      })
      refreshRemoteConfigMock.mockImplementation(async () =>
        publishWorkspaceAnswer(false),
      )
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(refreshRemoteConfigMock).toHaveBeenCalledOnce()
      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('falls back to a fresh workflow when no newer answer ever arrives', async () => {
      vi.useFakeTimers()
      try {
        distributionMocks.isCloud = true
        refreshRemoteConfigMock.mockResolvedValue()
        vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
        attachSaved('Latest.json', 3_000)

        const { initializeWorkflow } = mountWorkflowPersistence()
        const pending = initializeWorkflow()
        await vi.advanceTimersByTimeAsync(6_000)

        await expect(pending).resolves.toBe('fresh')
        expect(refreshRemoteConfigMock).toHaveBeenCalledOnce()
        expect(openWorkflowMock).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('joins the authenticated config load already in progress', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      const latest = attachSaved('Latest.json', 3_000)
      useRemoteConfigStore().beginAuthenticatedLoad()

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()
      await vi.waitFor(() =>
        expect(useRemoteConfigStore().authenticatedLoadState).toBe('loading'),
      )

      expect(refreshRemoteConfigMock).not.toHaveBeenCalled()
      useRemoteConfigStore().acceptConfig({}, true)

      await expect(pending).resolves.toBe('restored')
      expect(refreshRemoteConfigMock).toHaveBeenCalledOnce()
      expect(openWorkflowMock).toHaveBeenCalledWith(latest, {
        contentTimeoutMs: expect.any(Number),
        isCurrent: expect.any(Function),
      })
    })

    it('preserves first-run onboarding when a new user can see saved workflows', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useNewUserService(), 'isNewUser').mockReturnValue(true)
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('TeamWorkflow.json', 3_000)

      const { initializeWorkflow } = mountWorkflowPersistence()

      await expect(initializeWorkflow()).resolves.toBe('fresh')
      expect(openWorkflowMock).not.toHaveBeenCalled()
      expect(refreshRemoteConfigMock).not.toHaveBeenCalled()
    })

    it('does not open a saved workflow after the composable is disposed', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)
      let finishRefresh!: () => void
      refreshRemoteConfigMock.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finishRefresh = resolve
          }),
      )

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()
      await vi.waitFor(() =>
        expect(refreshRemoteConfigMock).toHaveBeenCalledOnce(),
      )
      const draftStore = useWorkflowDraftStoreV2()
      expect(draftStore.isPersistencePaused()).toBe(true)
      const mounted = mountedApps.pop()
      assert.exists(mounted, 'Failed to find mounted persistence app')
      mounted.app.unmount()
      mounted.container.remove()
      publishWorkspaceAnswer(true)
      finishRefresh()

      await expect(pending).resolves.toBe('restored')
      expect(draftStore.isPersistencePaused()).toBe(false)
      expect(openWorkflowMock).not.toHaveBeenCalled()
      expect(loadBlankWorkflowMock).not.toHaveBeenCalled()
    })

    it('reads the workspace-scoped answer even when the gate already loaded an authenticated config', async () => {
      distributionMocks.isCloud = true
      useRemoteConfigStore().acceptConfig(
        { open_latest_saved_workflow_enabled: false },
        true,
      )
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      const latest = attachSaved('Latest.json', 3_000)

      const { initializeWorkflow } = mountWorkflowPersistence()

      await expect(initializeWorkflow()).resolves.toBe('restored')
      expect(refreshRemoteConfigMock).toHaveBeenCalledOnce()
      expect(openWorkflowMock).toHaveBeenCalledWith(latest, {
        contentTimeoutMs: expect.any(Number),
        isCurrent: expect.any(Function),
      })
    })

    it('falls back to a fresh workflow when the workspace config answer is slow', async () => {
      vi.useFakeTimers()
      try {
        distributionMocks.isCloud = true
        refreshRemoteConfigMock.mockImplementation(
          () => new Promise<void>(() => {}),
        )
        vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
        attachSaved('Latest.json', 3_000)

        const { initializeWorkflow } = mountWorkflowPersistence()
        const pending = initializeWorkflow()
        await vi.advanceTimersByTimeAsync(6_000)

        await expect(pending).resolves.toBe('fresh')
        expect(openWorkflowMock).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('waits for the answer of a newer refresh that replaced its own', async () => {
      distributionMocks.isCloud = true
      refreshRemoteConfigMock.mockResolvedValue()
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      const latest = attachSaved('Latest.json', 3_000)

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()
      await vi.waitFor(() =>
        expect(refreshRemoteConfigMock).toHaveBeenCalledOnce(),
      )
      publishWorkspaceAnswer(true)

      await expect(pending).resolves.toBe('restored')
      expect(openWorkflowMock).toHaveBeenCalledWith(latest, {
        contentTimeoutMs: expect.any(Number),
        isCurrent: expect.any(Function),
      })
    })

    it('stops waiting for a newer refresh when the config load fails', async () => {
      distributionMocks.isCloud = true
      refreshRemoteConfigMock.mockResolvedValue()
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()
      await vi.waitFor(() =>
        expect(refreshRemoteConfigMock).toHaveBeenCalledOnce(),
      )
      useRemoteConfigStore().failLoad(true)

      await expect(pending).resolves.toBe('fresh')
      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('skips the config refresh when there is no saved workflow', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(refreshRemoteConfigMock).not.toHaveBeenCalled()
    })

    it('stays off on Cloud while the flag is off', async () => {
      distributionMocks.isCloud = true
      refreshRemoteConfigMock.mockImplementation(async () =>
        publishWorkspaceAnswer(false),
      )
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('tries the next saved workflow when the newest one fails to open', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('notes.txt', 9_000)
      const newest = attachSaved('Deleted.json', 3_000)
      const next = attachSaved('Next.json', 2_000)
      openWorkflowMock.mockImplementation(async (workflow: ComfyWorkflow) => {
        if (workflow.path === newest.path) throw new Error('not found')
        return true
      })

      const { initializeWorkflow } = mountWorkflowPersistence()
      const outcome = await initializeWorkflow()

      expect(
        openWorkflowMock.mock.calls.map(([workflow]) => workflow.path),
      ).toEqual([newest.path, next.path])
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        surface: 'graph',
        errorType: 'failure_opening_latest_saved_workflow',
        level: 'warning',
      })
      expect(outcome).toBe('restored')
    })

    it('stops when the restore is invalidated before a pending open rejects', async () => {
      distributionMocks.isCloud = true
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)
      attachSaved('Older.json', 1_000)
      let rejectOpen!: (error: Error) => void
      openWorkflowMock.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectOpen = reject
          }),
      )

      const { initializeWorkflow } = mountWorkflowPersistence()
      const pending = initializeWorkflow()
      await vi.waitFor(() => expect(openWorkflowMock).toHaveBeenCalledOnce())

      vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]()
      rejectOpen(new Error('request aborted'))

      await expect(pending).resolves.toBe('restored')
      expect(openWorkflowMock).toHaveBeenCalledOnce()
      expect(loadBlankWorkflowMock).not.toHaveBeenCalled()
    })

    it.for([
      { asset: 'a-1' },
      { project: 'project-b' },
      { workspace: 'workspace-b' },
      { workspace: 'workspace-b', deployment: 'deployment-b' },
    ])(
      'leaves a workflow-opening or scope-switching link alone (%o)',
      async (query) => {
        distributionMocks.isCloud = true
        vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
        attachSaved('Latest.json', 3_000)
        routeMocks.query = query

        const { initializeWorkflow } = mountWorkflowPersistence()
        await initializeWorkflow()

        expect(openWorkflowMock).not.toHaveBeenCalled()
      },
    )

    it('does not change startup outside Cloud', async () => {
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      attachSaved('Latest.json', 3_000)

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(openWorkflowMock).not.toHaveBeenCalled()
    })
  })

  describe('restoreWorkflowTabsState', () => {
    it('waits for cloud authentication before restoring tabs', async () => {
      distributionMocks.isCloud = true
      const authInitialized = ref(false)
      vi.mocked(useCurrentUser()).isAuthInitialized = computed(
        () => authInitialized.value,
      )
      const loadWorkflowsSpy = vi
        .spyOn(useWorkflowStore(), 'loadWorkflows')
        .mockResolvedValue()

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      const pending = restoreWorkflowTabsState()
      await Promise.resolve()

      expect(loadWorkflowsSpy).not.toHaveBeenCalled()

      const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      onUserResolved({ id: 'user-a' })
      authInitialized.value = true
      await nextTick()
      await pending

      expect(loadWorkflowsSpy).toHaveBeenCalledOnce()
    })

    it('drops unreachable unscoped drafts after the new-user check', async () => {
      distributionMocks.isCloud = true
      const newUserService = useNewUserService()
      newUserService.reset()
      localStorage.setItem('Comfy.Workflow.Draft.v2:personal:abc', '{}')
      localStorage.setItem('Comfy.Workflow.Draft.v2:user-a:personal:abc', '{}')

      mountWorkflowPersistence()
      const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      onUserResolved({ id: 'user-a' })
      await nextTick()

      expect(localStorage.getItem('Comfy.Workflow.Draft.v2:personal:abc')).toBe(
        '{}',
      )

      await newUserService.initializeIfNewUser()
      await nextTick()

      expect(localStorage.getItem('Comfy.Workflow.Draft.v2:personal:abc')).toBe(
        null,
      )
      expect(
        localStorage.getItem('Comfy.Workflow.Draft.v2:user-a:personal:abc'),
      ).toBe('{}')
    })

    it('drops unread V1 drafts off cloud after the new-user check', async () => {
      const newUserService = useNewUserService()
      newUserService.reset()
      localStorage.setItem('Comfy.Workflow.Drafts', '{}')
      localStorage.setItem('Comfy.Workflow.Draft.v2:personal:abc', '{}')

      mountWorkflowPersistence()
      await nextTick()

      expect(localStorage.getItem('Comfy.Workflow.Drafts')).toBe('{}')

      await newUserService.initializeIfNewUser()
      await nextTick()

      expect(localStorage.getItem('Comfy.Workflow.Drafts')).toBe(null)
      expect(localStorage.getItem('Comfy.Workflow.Draft.v2:personal:abc')).toBe(
        '{}',
      )
    })

    it('waits for workflow metadata before restoring tab pointers', async () => {
      const workflowStore = useWorkflowStore()
      const loadWorkflowsSpy = vi.spyOn(workflowStore, 'loadWorkflows')
      const workflowA = workflowStore.createTemporary('WorkflowA.json')
      const workflowB = workflowStore.createTemporary('WorkflowB.json')
      writeTabState([workflowA.path, workflowB.path], 1)

      const gate = createDeferred()
      loadWorkflowsSpy.mockReturnValue(gate.promise)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      const pending = restoreWorkflowTabsState()

      await Promise.resolve()

      expect(loadWorkflowsSpy).toHaveBeenCalledOnce()
      expect(openWorkflowMock).not.toHaveBeenCalled()

      expect(workflowStore.tabsRestored).toBe(false)

      gate.resolve()
      await pending

      expect(openWorkflowMock).toHaveBeenCalledWith(workflowB, {
        isCurrent: expect.any(Function),
      })
      expect(workflowStore.tabsRestored).toBe(true)
    })

    it('does not open the previous account tabs after a switch during metadata loading', async () => {
      distributionMocks.isCloud = true
      Object.assign(useTeamWorkspaceStore(), {
        initState: 'ready',
        activeWorkspaceId: 'personal',
      })
      const workflowStore = useWorkflowStore()
      const loadWorkflowsSpy = vi.spyOn(workflowStore, 'loadWorkflows')
      const accountAWorkflow = workflowStore.createTemporary('AccountA.json')
      localStorage.setItem(
        StorageKeys.lastOpenPaths('personal'),
        JSON.stringify({
          workspaceId: 'personal',
          paths: [accountAWorkflow.path],
          activeIndex: 0,
        }),
      )
      const gate = createDeferred()
      loadWorkflowsSpy.mockReturnValue(gate.promise)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      onUserResolved({ id: 'user-a' })
      const pending = restoreWorkflowTabsState()
      await vi.waitFor(() => expect(loadWorkflowsSpy).toHaveBeenCalledOnce())

      onUserResolved({ id: 'user-b' })
      gate.resolve()
      await pending
      await vi.runAllTimersAsync()
      localStorage.removeItem(StorageKeys.lastOpenPaths('personal'))

      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('falls back to the default workflow when metadata loading fails', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockRejectedValue(
        new Error('metadata failed'),
      )
      writeTabState(['workflows/WorkflowA.json'], 0)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      expect(loadBlankWorkflowMock).toHaveBeenCalled()
      expect(openWorkflowMock).not.toHaveBeenCalled()
      expect(workflowStore.tabsRestored).toBe(true)
    })

    it('activates the correct workflow at storedActiveIndex', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const draftStore = useWorkflowDraftStoreV2()

      // Create two temporary workflows with drafts
      const workflowA = workflowStore.createTemporary('WorkflowA.json')
      const workflowB = workflowStore.createTemporary('WorkflowB.json')

      draftStore.saveDraft(workflowA.path, JSON.stringify({ title: 'A' }), {
        name: 'WorkflowA.json',
        isTemporary: true,
      })
      draftStore.saveDraft(workflowB.path, JSON.stringify({ title: 'B' }), {
        name: 'WorkflowB.json',
        isTemporary: true,
      })

      // storedActiveIndex = 1 → WorkflowB should be activated
      writeTabState([workflowA.path, workflowB.path], 1)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      expect(openWorkflowMock).toHaveBeenCalledWith(workflowB, {
        isCurrent: expect.any(Function),
      })
    })

    it.for(['reject', 'false'])(
      'falls back to another surviving tab when the last open fails (%s)',
      async (failure) => {
        const workflowStore = useWorkflowStore()
        const draftStore = useWorkflowDraftStoreV2()
        vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
        const workflowA = workflowStore.createTemporary('WorkflowA.json')
        const workflowB = workflowStore.createTemporary('WorkflowB.json')
        draftStore.saveDraft(workflowA.path, JSON.stringify({ title: 'A' }), {
          name: 'WorkflowA.json',
          isTemporary: true,
        })
        draftStore.saveDraft(workflowB.path, JSON.stringify({ title: 'B' }), {
          name: 'WorkflowB.json',
          isTemporary: true,
        })
        // Active path has no workflow, so the fallback walks surviving tabs.
        writeTabState(
          [workflowA.path, 'workflows/Lost.json', workflowB.path],
          1,
        )
        openWorkflowMock.mockImplementation(async (w) => {
          if (w.path === workflowB.path) {
            if (failure === 'reject') throw new Error('content request failed')
            return false
          }
          return true
        })

        const { restoreWorkflowTabsState } = mountWorkflowPersistence()
        await expect(restoreWorkflowTabsState()).resolves.toBeUndefined()

        expect(openWorkflowMock.mock.calls.map(([w]) => w.path)).toEqual([
          workflowB.path,
          workflowA.path,
        ])
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26147#discussion_r5077456666
    it.for(['reject', 'false'])(
      'stops restoring surviving tabs across an account switch (%s)',
      async (failure) => {
        distributionMocks.isCloud = true
        Object.assign(useTeamWorkspaceStore(), {
          initState: 'ready',
          activeWorkspaceId: 'personal',
        })
        const workflowStore = useWorkflowStore()
        vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
        const { restoreWorkflowTabsState } = mountWorkflowPersistence()
        const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
          .calls[0][0]
        onUserResolved({ id: 'user-a' })
        const first = workflowStore.createTemporary('First.json')
        const last = workflowStore.createTemporary('Last.json')
        writeTabState([first.path, 'workflows/Lost.json', last.path], 1)
        const gate = createDeferred()
        openWorkflowMock.mockImplementationOnce(async () => {
          await gate.promise
          if (failure === 'reject') throw new Error('content request failed')
          return false
        })

        const pending = restoreWorkflowTabsState()
        await vi.waitFor(() => expect(openWorkflowMock).toHaveBeenCalledOnce())
        onUserResolved({ id: 'user-b' })
        gate.resolve()
        await pending
        await vi.runAllTimersAsync()

        expect(openWorkflowMock.mock.calls.map(([w]) => w.path)).toEqual([
          last.path,
        ])
        expect(openWorkflowMock.mock.calls[0][1].isCurrent()).toBe(false)
      },
    )

    it('continues startup when every surviving tab fails to open', async () => {
      const workflowStore = useWorkflowStore()
      const draftStore = useWorkflowDraftStoreV2()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const workflowA = workflowStore.createTemporary('WorkflowA.json')
      draftStore.saveDraft(workflowA.path, JSON.stringify({ title: 'A' }), {
        name: 'WorkflowA.json',
        isTemporary: true,
      })
      writeTabState([workflowA.path, 'workflows/Lost.json'], 1)
      openWorkflowMock.mockRejectedValue(new Error('content request failed'))

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await expect(restoreWorkflowTabsState()).resolves.toBeUndefined()
    })

    it('keeps the draft of an unsaved background tab when it is first loaded', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const draftStore = useWorkflowDraftStoreV2()
      const draftPath = 'workflows/Background.json'
      const draftGraph = JSON.stringify({
        ...blankGraph,
        id: '6f1e9a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b',
        extra: { a: 1 },
      })
      draftStore.saveDraft(draftPath, draftGraph, {
        name: 'Background.json',
        isTemporary: true,
      })
      const active = workflowStore.createTemporary('Active.json')
      writeTabState([draftPath, active.path], 1)
      vi.advanceTimersByTime(60_000)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()
      const background = workflowStore.getWorkflowByPath(draftPath)
      expect(background?.isLoaded).toBe(false)

      await background!.load()

      expect(draftStore.getDraft(draftPath)?.data).toBe(draftGraph)
    })

    it.for([
      ['no id', {}, undefined],
      ['a legacy id', { id: 'legacy-workflow-id' }, 'legacy-workflow-id'],
      ['a non-string id', { id: 42 }, undefined],
    ] as const)(
      'keeps the draft of an unsaved background tab with %s when it is first loaded',
      async ([, idFields, legacyId]) => {
        vi.useFakeTimers({ toFake: ['Date'] })
        onTestFinished(() => {
          vi.useRealTimers()
        })
        const workflowStore = useWorkflowStore()
        vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
        const draftStore = useWorkflowDraftStoreV2()
        const draftPath = 'workflows/Background.json'
        draftStore.saveDraft(
          draftPath,
          JSON.stringify({ ...blankGraph, ...idFields, extra: { a: 1 } }),
          { name: 'Background.json', isTemporary: true },
        )
        const stored = draftStore.getDraft(draftPath)
        const active = workflowStore.createTemporary('Active.json')
        writeTabState([draftPath, active.path], 1)
        vi.advanceTimersByTime(60_000)

        const { restoreWorkflowTabsState } = mountWorkflowPersistence()
        await restoreWorkflowTabsState()
        const background = workflowStore.getWorkflowByPath(draftPath)
        expect(background?.isLoaded).toBe(false)
        expect(draftStore.getDraft(draftPath)).toMatchObject({
          data: stored!.data,
          updatedAt: stored!.updatedAt,
        })

        await background!.load()

        expect(JSON.parse(draftStore.getDraft(draftPath)!.data).extra).toEqual({
          a: 1,
        })
        expect(background!.activeState?.extra).toEqual({ a: 1 })
        const tabId = background!.initialState?.id
        expect(isValidUuid(tabId)).toBe(true)
        expect(background!.activeState?.id).toBe(tabId)
        expect(background!.legacyId).toBe(legacyId)
      },
    )

    it('leaves a reused workflow outside the workflows folder unstamped', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const draftStore = useWorkflowDraftStoreV2()
      const id = '7a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
      const graph = { ...blankGraph, id }
      const outside = new ComfyWorkflow({
        path: 'templates/Shared.json',
        modified: Date.now(),
        size: -1,
      })
      outside.originalContent = outside.content = JSON.stringify(graph)
      await outside.load()
      workflowStore.attachWorkflow(outside)
      const outsideModified = outside.lastModified
      vi.advanceTimersByTime(60_000)
      draftStore.saveDraft('workflows/Shared.json', JSON.stringify(graph), {
        name: 'Shared.json',
        isTemporary: true,
      })
      const active = workflowStore.createTemporary('Active.json')
      writeTabState(['workflows/Shared.json', active.path], 1)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      expect(outside.lastModified).toBe(outsideModified)
    })

    it('activates first tab when storedActiveIndex is 0', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const draftStore = useWorkflowDraftStoreV2()

      const workflowA = workflowStore.createTemporary('WorkflowA.json')
      const workflowB = workflowStore.createTemporary('WorkflowB.json')

      draftStore.saveDraft(workflowA.path, JSON.stringify({ title: 'A' }), {
        name: 'WorkflowA.json',
        isTemporary: true,
      })
      draftStore.saveDraft(workflowB.path, JSON.stringify({ title: 'B' }), {
        name: 'WorkflowB.json',
        isTemporary: true,
      })

      writeTabState([workflowA.path, workflowB.path], 0)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      expect(openWorkflowMock).toHaveBeenCalledWith(workflowA, {
        isCurrent: expect.any(Function),
      })
    })

    it('does not call openWorkflow when no restorable state', async () => {
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
      // No tab state written to sessionStorage
      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('does not restore tab state with an out-of-range activeIndex', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const openInBackgroundSpy = vi.spyOn(
        workflowStore,
        'openWorkflowsInBackground',
      )
      const workflowA = workflowStore.createTemporary('WorkflowA.json')

      writeTabState([workflowA.path], 1)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      expect(openInBackgroundSpy).not.toHaveBeenCalled()
      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('restores temporary workflows and adds them to tabs', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const draftStore = useWorkflowDraftStoreV2()

      // Save a draft for a workflow that doesn't exist in the store yet
      const path = 'workflows/Unsaved.json'
      draftStore.saveDraft(path, JSON.stringify({ title: 'Unsaved' }), {
        name: 'Unsaved.json',
        isTemporary: true,
      })

      writeTabState([path], 0)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      const restored = workflowStore.getWorkflowByPath(path)
      expect(restored).toBeTruthy()
      expect(restored?.isTemporary).toBe(true)
      expect(workflowStore.openWorkflows.map((w) => w.path)).toContain(path)
    })

    it('uses a default temporary workflow for a schema-invalid draft with a legacy id', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()

      const draftStore = useWorkflowDraftStoreV2()
      const path = 'workflows/invalid-draft.json'
      expect(
        draftStore.saveDraft(
          path,
          JSON.stringify({ id: 'legacy-workflow-id', title: 'not-a-workflow' }),
          {
            name: 'invalid-draft.json',
            isTemporary: true,
          },
        ),
      ).toBe(true)
      writeTabState([path], 0)

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      const restored = workflowStore.getWorkflowByPath(path)
      expect(restored).toBeDefined()
      assert.exists(restored?.content)
      const restoredData = JSON.parse(restored.content) as {
        version?: unknown
        title?: unknown
      }
      expect(typeof restoredData.version).toBe('number')
      expect(restoredData.title).toBeUndefined()
      expect(draftStore.getDraft(path)).toBeNull()
    })

    it('skips activation when persistence is disabled', async () => {
      useSettingStore().settingValues['Comfy.Workflow.Persist'] = false
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()

      const { restoreWorkflowTabsState } = mountWorkflowPersistence()
      await restoreWorkflowTabsState()

      expect(openWorkflowMock).not.toHaveBeenCalled()
    })
  })

  describe('loadDefaultWorkflow', () => {
    it('reports a fresh start for first-time users', async () => {
      const { initializeWorkflow } = mountWorkflowPersistence()

      await expect(initializeWorkflow()).resolves.toBe('fresh')
      expect(loadBlankWorkflowMock).toHaveBeenCalled()
    })

    it('does not mark the tutorial completed on a reload before the user chose anything', async () => {
      loadBlankWorkflowMock.mockImplementation(loadBlankIntoActiveWorkflow)

      await mountWorkflowPersistence().initializeWorkflow()
      await nextTick()
      await mountWorkflowPersistence().initializeWorkflow()

      expect(
        useSettingStore().settingValues['Comfy.TutorialCompleted'],
        'Startup must not mark the tutorial completed; deciding that is the onboarding entry point’s job, not the graph loader’s',
      ).toBeUndefined()
    })

    it('still reports fresh on a reload before the user touched anything', async () => {
      loadBlankWorkflowMock.mockImplementation(loadBlankIntoActiveWorkflow)

      await mountWorkflowPersistence().initializeWorkflow()
      await nextTick()

      await expect(
        mountWorkflowPersistence().initializeWorkflow(),
        'Persisting the blank canvas startup opened would make boot 2 report restored, stranding a first-run user as a returning one',
      ).resolves.toBe('fresh')
    })

    it('keeps working on the blank canvas the user then edits', async () => {
      loadBlankWorkflowMock.mockImplementation(loadBlankIntoActiveWorkflow)

      await mountWorkflowPersistence().initializeWorkflow()
      await nextTick()

      mocks.state.currentGraph = { nodes: [{ id: 1, type: 'KSampler' }] }
      apiEvents.dispatchEvent(new Event('graphChanged'))
      await vi.runAllTimersAsync()

      await expect(
        mountWorkflowPersistence().initializeWorkflow(),
        'Dropping the startup blank must not stop the user’s own edits to it from being saved',
      ).resolves.toBe('restored')
    })

    it('restores a workflow the user opened after startup', async () => {
      loadBlankWorkflowMock.mockImplementation(loadBlankIntoActiveWorkflow)
      const workflowStore = useWorkflowStore()

      await mountWorkflowPersistence().initializeWorkflow()
      await nextTick()

      mocks.state.currentGraph = { nodes: [{ id: 1, type: 'KSampler' }] }
      await workflowStore.openWorkflow(
        workflowStore.createTemporary('single_ksampler.json'),
      )
      await nextTick()

      await expect(
        mountWorkflowPersistence().initializeWorkflow(),
        'A workflow the user opened must survive a reload',
      ).resolves.toBe('restored')
    })

    it('persists a modified temporary startup workflow synchronously only once', async () => {
      loadBlankWorkflowMock.mockImplementation(async () => {
        await loadBlankIntoActiveWorkflow()
        const workflow = useWorkflowStore().activeWorkflow
        if (workflow) workflow.isModified = true
      })

      const draftStore = useWorkflowDraftStoreV2()
      const saveDraftSpy = vi.spyOn(draftStore, 'saveDraft')
      vi.spyOn(draftStore, 'getDraft').mockReturnValue(null)

      const { initializeWorkflow } = mountWorkflowPersistence()

      await initializeWorkflow()
      expect(saveDraftSpy).toHaveBeenCalledOnce()

      await vi.runAllTimersAsync()
      expect(saveDraftSpy).toHaveBeenCalledOnce()
    })

    it('persists a temporary workflow once the user has modified it', async () => {
      loadBlankWorkflowMock.mockImplementation(async () => {
        const workflowStore = useWorkflowStore()
        const blank = workflowStore.createTemporary('unsaved-workflow.json')
        blank.isModified = true
        await workflowStore.openWorkflow(blank)
      })

      await mountWorkflowPersistence().initializeWorkflow()
      await nextTick()

      await expect(
        mountWorkflowPersistence().initializeWorkflow(),
        'Real unsaved work must survive a reload',
      ).resolves.toBe('restored')
    })

    it('reports restored for a user who already completed the tutorial', async () => {
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = true

      const { initializeWorkflow } = mountWorkflowPersistence()

      await expect(
        initializeWorkflow(),
        'Reporting fresh here would drop the full-screen onboarding takeover onto a returning user',
      ).resolves.toBe('restored')
      expect(loadBlankWorkflowMock).not.toHaveBeenCalled()
    })

    it('reports restored when saved tabs drive startup', async () => {
      writeTabState(['workflows/a.json'], 0)
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()

      const { initializeWorkflow } = mountWorkflowPersistence()

      await expect(
        initializeWorkflow(),
        'Restoring tabs is a returning user; reporting fresh would take the screen over their restored session',
      ).resolves.toBe('restored')
    })

    it.for([
      ['share param in URL', () => (routeMocks.query = { share: 'id' })],
      [
        'share intent preserved across /user-select redirect',
        () => (preservedQueryMocks.payloads.share = { share: 'id' }),
      ],
      ['template param in URL', () => (routeMocks.query = { template: 'id' })],
      [
        'template intent preserved across /user-select redirect',
        () => (preservedQueryMocks.payloads.template = { template: 'id' }),
      ],
    ] as const)(
      'reports url-intent, not fresh, with %s',
      async ([, applyIntent]) => {
        applyIntent()

        const { initializeWorkflow } = mountWorkflowPersistence()

        await expect(initializeWorkflow()).resolves.toBe('url-intent')
        expect(loadBlankWorkflowMock).toHaveBeenCalled()
      },
    )

    it.for(
      [
        {
          name: 'local handoff param in URL',
          applyIntent: () => (routeMocks.query = { from_local: 'nonce' }),
        },
        {
          name: 'local handoff preserved across the sign-in redirect',
          applyIntent: () =>
            (preservedQueryMocks.payloads.local_handoff = {
              from_local: 'nonce',
            }),
        },
      ].flatMap((intent) => [
        { ...intent, openOnCloudEnabled: true, outcome: 'url-intent' },
        { ...intent, openOnCloudEnabled: false, outcome: 'fresh' },
      ]),
    )(
      'reports $outcome with $name while Open on Cloud is $openOnCloudEnabled',
      async ({ applyIntent, openOnCloudEnabled, outcome }) => {
        Object.assign(useFeatureFlags().flags, { openOnCloudEnabled })
        applyIntent()

        const { initializeWorkflow } = mountWorkflowPersistence()

        await expect(initializeWorkflow()).resolves.toBe(outcome)
      },
    )
  })

  describe('a workflow-id link', () => {
    it('defers Getting Started while a workflow-id link waits for navigation', async () => {
      workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValue('pending')
      vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()

      await expect(
        mountWorkflowPersistence().initializeWorkflow(),
      ).resolves.toBe('url-intent')
    })

    it.for(['opened', 'failed', 'pending'] as const)(
      'does not fall back to a folder when the workflow-id link result is %s',
      async (status) => {
        workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValue(status)
        vi.spyOn(useWorkflowStore(), 'loadWorkflows').mockResolvedValue()
        const { initializeWorkflow } = mountWorkflowPersistence()

        await initializeWorkflow()

        expect(
          folderWorkflowsUrlLoader.openFolderWorkflowsFromUrl,
        ).not.toHaveBeenCalled()
      },
    )

    it('keeps restored tabs behind the linked workflow without replacing the active tab', async () => {
      const store = useWorkflowStore()
      vi.spyOn(store, 'loadWorkflows').mockResolvedValue()
      const previous = store.createTemporary('Previous.json')
      writeTabState([previous.path], 0)
      workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValue('opened')
      const { initializeWorkflow, restoreWorkflowTabsState } =
        mountWorkflowPersistence()

      await initializeWorkflow()
      await restoreWorkflowTabsState()

      expect(store.openWorkflows).toEqual([previous])
      expect(openWorkflowMock).not.toHaveBeenCalled()
    })
  })

  describe('a link that names a workflows folder', () => {
    it('opens the folder instead of restoring the last workflow', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const lastWorkflow = workflowStore.createTemporary('Last.json')
      writeActivePath(lastWorkflow.path)
      folderWorkflowsUrlLoader.openFolderWorkflowsFromUrl.mockResolvedValue(
        true,
      )

      const { initializeWorkflow } = mountWorkflowPersistence()

      await expect(initializeWorkflow()).resolves.toBe('restored')
      expect(openWorkflowMock).not.toHaveBeenCalled()
      expect(mocks.loadGraphDataMock).not.toHaveBeenCalled()
    })

    it('keeps the saved tabs open behind the folder without bringing the last one to front', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const workflowA = workflowStore.createTemporary('WorkflowA.json')
      const workflowB = workflowStore.createTemporary('WorkflowB.json')
      writeTabState([workflowA.path, workflowB.path], 1)
      folderWorkflowsUrlLoader.openFolderWorkflowsFromUrl.mockResolvedValue(
        true,
      )

      const { initializeWorkflow, restoreWorkflowTabsState } =
        mountWorkflowPersistence()
      await initializeWorkflow()
      await restoreWorkflowTabsState()

      expect(workflowStore.openWorkflows).toEqual([workflowA, workflowB])
      expect(openWorkflowMock).not.toHaveBeenCalled()
    })

    it('restores the last workflow as before when the folder opened nothing', async () => {
      const workflowStore = useWorkflowStore()
      vi.spyOn(workflowStore, 'loadWorkflows').mockResolvedValue()
      const lastWorkflow = workflowStore.createTemporary('Last.json')
      writeActivePath(lastWorkflow.path)
      folderWorkflowsUrlLoader.openFolderWorkflowsFromUrl.mockResolvedValue(
        false,
      )

      const { initializeWorkflow } = mountWorkflowPersistence()
      await initializeWorkflow()

      expect(openWorkflowMock).toHaveBeenCalledWith(lastWorkflow, {
        isCurrent: expect.any(Function),
      })
    })
  })

  it.for([false, true])(
    'flushes a pending draft with preview active: %s',
    async (hasPreview) => {
      const workflowStore = useWorkflowStore()
      const workflow = await workflowStore.createTemporary('Draft.json').load()
      workflowStore.activeWorkflow = workflow
      mountWorkflowPersistence()
      await nextTick()

      const finishPreview = hasPreview
        ? workflow.changeTracker.beginPreview(() => {})
        : undefined
      workflow.changeTracker.activeState = {
        ...blankGraph,
        extra: { marker: 'final-edit' },
      }
      apiEvents.dispatchEvent(new Event('graphChanged'))
      mocks.state.currentGraph = { ...blankGraph, extra: { marker: 'live' } }

      const payloadKey = StorageKeys.draftPayload(workflow.path, 'personal')
      expect(localStorage.getItem(payloadKey)).toBeNull()

      window.dispatchEvent(new PageTransitionEvent('pagehide'))
      finishPreview?.()

      const payload = JSON.parse(localStorage.getItem(payloadKey)!)
      expect(JSON.parse(payload.data)).toEqual({
        ...blankGraph,
        extra: { marker: hasPreview ? 'final-edit' : 'live' },
      })
    },
  )

  it('skips a cyclic graph without throwing and keeps the last good draft', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore.createTemporary('Draft.json').load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()
    await nextTick()

    const goodEdit = { ...blankGraph, extra: { marker: 'good' } }
    mocks.state.currentGraph = goodEdit
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    const node: Record<string, unknown> = { id: 1 }
    const cyclic = { ...blankGraph, nodes: [node] }
    node.mode = { 0: { graph: cyclic } }
    mocks.state.currentGraph = cyclic
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await expect(vi.runAllTimersAsync()).resolves.not.toThrow()

    expect(useWorkflowDraftStoreV2().getDraft(workflow.path)?.data).toBe(
      JSON.stringify(goodEdit),
    )
  })

  it('keeps the last saved edit after an index write fails during a newer edit', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore.createTemporary('Draft.json').load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()
    await nextTick()

    const firstEdit = { ...blankGraph, extra: { marker: 1 } }
    mocks.state.currentGraph = firstEdit
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    const indexKey = StorageKeys.draftIndex('personal')
    const realSetItem = localStorage.setItem.bind(localStorage)
    let indexFailureInjected = false
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === indexKey && !indexFailureInjected) {
        indexFailureInjected = true
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      }
      return realSetItem(key, value)
    })

    mocks.state.currentGraph = { ...blankGraph, extra: { marker: 2 } }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    mocks.state.currentGraph = firstEdit
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    expect(indexFailureInjected).toBe(true)
    expect(useWorkflowDraftStoreV2().getDraft(workflow.path)?.data).toBe(
      JSON.stringify(firstEdit),
    )
  })

  async function refuseDraftOnce() {
    const store = useWorkflowStore()
    const workflow = await store.createTemporary('Draft.json').load()
    await store.openWorkflow(workflow)
    mountWorkflowPersistence()
    await nextTick()
    const drafts = useWorkflowDraftStoreV2()
    const save = vi.spyOn(drafts, 'saveDraft').mockReturnValueOnce(false)
    const edit = { ...blankGraph, extra: { marker: 'idle' } }
    mocks.state.currentGraph = edit
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)
    expect(save).toHaveBeenCalledOnce()

    return { store, workflow, save, drafts, edit }
  }

  it('persists a refused draft after recovery without another edit', async () => {
    const { workflow, save, drafts, edit } = await refuseDraftOnce()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(save).toHaveBeenCalledTimes(2)
    expect(drafts.getDraft(workflow.path)?.data).toBe(JSON.stringify(edit))
  })

  it('retries the latest edit made during backoff only once', async () => {
    const { save } = await refuseDraftOnce()
    save.mockReturnValue(false)
    const latest = { ...blankGraph, extra: { marker: 'latest' } }
    mocks.state.currentGraph = latest
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)
    expect(save).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1][1]).toBe(JSON.stringify(latest))
  })

  it('skips the idle retry while the canvas graph is loading', async () => {
    const { workflow, save, drafts, edit } = await refuseDraftOnce()
    const graph = useApp().rootGraph
    beginGraphLoad(graph)
    await vi.advanceTimersByTimeAsync(12_000)
    endGraphLoad(graph)
    expect(save).toHaveBeenCalledOnce()
    expect(drafts.getDraft(workflow.path)?.data).not.toBe(JSON.stringify(edit))
  })

  it('skips the idle retry while canvas capture is blocked', async () => {
    const { workflow, save, drafts, edit } = await refuseDraftOnce()
    invalidateCanvasTracker()
    try {
      await vi.advanceTimersByTimeAsync(12_000)
    } finally {
      resetCanvasTrackerForTest()
    }
    expect(save).toHaveBeenCalledOnce()
    expect(drafts.getDraft(workflow.path)?.data).not.toBe(JSON.stringify(edit))
  })

  it('drops the idle retry after switching workflows', async () => {
    const { store, save } = await refuseDraftOnce()
    const other = await store.createTemporary('Other.json').load()
    await store.openWorkflow(other)
    await nextTick()
    save.mockClear()
    await vi.advanceTimersByTimeAsync(12_000)
    // Opening the new temporary workflow schedules its own debounced save.
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0]).toBe(other.path)
  })

  it('drops the idle retry after closing the workflow', async () => {
    const { store, workflow, save } = await refuseDraftOnce()
    await store.closeWorkflow(workflow)
    await nextTick()
    save.mockClear()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(save).not.toHaveBeenCalled()
  })

  it('backs off repeated quota writes and reports one toast per failure episode', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore.createTemporary('Draft.json').load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()
    await nextTick()

    const setItem = localStorage.setItem.bind(localStorage)
    const write = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key.startsWith(StorageKeys.prefixes.draftPayload))
          throw new DOMException('Full', 'QuotaExceededError')
        setItem(key, value)
      })
    const toastError = vi.spyOn(useToast(), 'error')
    const payloadWrites = () =>
      write.mock.calls.filter(([key]) =>
        key.startsWith(StorageKeys.prefixes.draftPayload),
      )

    mocks.state.currentGraph = { ...blankGraph, extra: { marker: 1 } }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)

    mocks.state.currentGraph = { ...blankGraph, extra: { marker: 2 } }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)

    expect(payloadWrites()).toHaveLength(1)
    expect(toastError.mock.calls[0]?.[0]).toBe(workflow.key)
    expect(toastError).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(5_000)
    mocks.state.currentGraph = { ...blankGraph, extra: { marker: 3 } }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.advanceTimersByTimeAsync(512)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(payloadWrites()).toHaveLength(2)
    expect(toastError).toHaveBeenCalledOnce()
  })

  it('keeps a legacy draft for its original file when the path is reused', async () => {
    const path = 'workflows/Saved.json'
    const file = { ...blankGraph, id: 'legacy-x' }
    const open = (data: typeof file) => {
      vi.mocked(api.getUserData).mockResolvedValueOnce(Response.json(data))
      return new ComfyWorkflow({ path, modified: 1, size: 1 }).load()
    }
    const store = useWorkflowStore()
    const workflow = await open(file)
    store.activeWorkflow = workflow
    mountWorkflowPersistence()
    await nextTick()
    workflow.isModified = true
    mocks.state.currentGraph = { ...file, extra: { marker: 'edit' } }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    const replacement = await open({ ...file, id: 'legacy-y' })
    expect(replacement.activeState.extra?.marker).toBeUndefined()
    expect(replacement.isModified).toBe(false)
    store.activeWorkflow = replacement
    await nextTick()
    mocks.state.currentGraph = replacement.activeState
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    const restored = await open(file)
    expect(restored.activeState.extra?.marker).toBe('edit')
    expect(restored.isModified).toBe(true)
  })

  it('removes the replacement draft after undo back to clean', async () => {
    const path = 'workflows/Saved.json'
    const file = { ...blankGraph, id: 'legacy-x' }
    vi.mocked(api.getUserData).mockResolvedValueOnce(Response.json(file))
    const workflow = await new ComfyWorkflow({
      path,
      modified: 1,
      size: 1,
    }).load()
    workflow.hasForeignDraft = true
    useWorkflowStore().activeWorkflow = workflow
    mountWorkflowPersistence()
    await nextTick()
    workflow.isModified = true
    mocks.state.currentGraph = { ...blankGraph, extra: { marker: 'edit' } }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()
    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toContain('marker')
    workflow.isModified = false
    mocks.state.currentGraph = blankGraph
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()
    expect(useWorkflowDraftStoreV2().getDraft(path)).toBeNull()
    vi.mocked(api.getUserData).mockResolvedValueOnce(Response.json(file))
    const reopened = await new ComfyWorkflow({
      path,
      modified: 1,
      size: 1,
    }).load()
    expect(reopened.activeState.extra?.marker).toBeUndefined()
  })

  it('keeps a pending edit recoverable when the server clock is ahead', async () => {
    const path = 'workflows/Saved.json'
    const modified = Date.now() + 60_000
    vi.mocked(api.getUserData).mockResolvedValueOnce(Response.json(blankGraph))
    const workflow = await new ComfyWorkflow({
      path,
      modified,
      size: 1,
    }).load()
    workflow.isModified = true
    useWorkflowStore().activeWorkflow = workflow
    mountWorkflowPersistence()
    await nextTick()

    mocks.state.currentGraph = {
      ...blankGraph,
      extra: { marker: 'new edit' },
    }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    window.dispatchEvent(new PageTransitionEvent('pagehide'))

    vi.mocked(api.getUserData).mockResolvedValueOnce(Response.json(blankGraph))
    const reopened = await new ComfyWorkflow({
      path,
      modified,
      size: 1,
    }).load()
    expect(reopened.activeState.extra?.marker).toBe('new edit')
  })

  it('checkpoints the active draft beyond the former capacity on pagehide', async () => {
    const draftStore = useWorkflowDraftStoreV2()
    const names = Array.from(
      { length: MAX_DRAFTS },
      (_, index) => `Inactive-${index}.json`,
    )
    expect(
      names.map((name) =>
        draftStore.saveDraft(`workflows/${name}`, '{}', {
          name,
          isTemporary: true,
        }),
      ),
    ).toEqual(names.map(() => true))
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore.createTemporary('Active.json').load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()
    mocks.state.currentGraph = { nodes: [], extra: { marker: 'active edit' } }
    apiEvents.dispatchEvent(new Event('graphChanged'))

    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    await vi.runAllTimersAsync()

    expect(draftStore.getDraft(workflow.path, { fresh: true })?.data).toContain(
      'active edit',
    )
    expect(
      names.map(
        (name) =>
          draftStore.getDraft(`workflows/${name}`, { fresh: true })?.data,
      ),
    ).toEqual(names.map(() => '{}'))
  })

  it('does not flush a pending workflow edit after disposal', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore.createTemporary('Draft.json').load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()

    mocks.state.currentGraph = { nodes: [] }
    expect(api.addEventListener).toHaveBeenCalledWith(
      'graphChanged',
      expect.any(Function),
    )
    apiEvents.dispatchEvent(new Event('graphChanged'))

    const mounted = mountedApps.pop()
    assert.exists(mounted, 'Failed to find mounted persistence app')
    mounted.app.unmount()
    mounted.container.remove()

    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    await vi.runAllTimersAsync()

    expect(
      localStorage.getItem(StorageKeys.draftPayload(workflow.path, 'personal')),
    ).toBeNull()
  })

  it('recovers a mounted pending edit when logout is aborted', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore
      .createTemporary('LogoutAborted.json')
      .load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()
    await nextTick()

    mocks.state.currentGraph = {
      nodes: [],
      extra: { marker: 'recovered-after-abort' },
    }
    apiEvents.dispatchEvent(new Event('graphChanged'))

    const payloadKey = StorageKeys.draftPayload(workflow.path, 'personal')
    const transition = storageIO.prepareWorkflowLogoutTransition()
    await vi.runAllTimersAsync()
    expect(localStorage.getItem(payloadKey)).toBeNull()

    transition.releaseAndResumePersistence()

    const stored =
      localStorage.getItem(payloadKey) ??
      expect.unreachable('aborted logout did not persist the draft')
    const payload = JSON.parse(stored)
    expect(JSON.parse(payload.data)).toEqual({
      nodes: [],
      extra: { marker: 'recovered-after-abort' },
    })
  })

  it('drops the outgoing pending edit when the logout fence completes', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore
      .createTemporary('LogoutCompleted.json')
      .load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()

    mocks.state.currentGraph = { nodes: [], extra: { marker: 'outgoing' } }
    apiEvents.dispatchEvent(new Event('graphChanged'))

    const transition = storageIO.prepareWorkflowLogoutTransition()
    transition.release()
    await vi.runAllTimersAsync()

    expect(
      localStorage.getItem(StorageKeys.draftPayload(workflow.path, 'personal')),
    ).toBeNull()
  })

  it('does not show a save error for edits fenced during logout', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore
      .createTemporary('LogoutInFlight.json')
      .load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()

    storageIO.prepareWorkflowLogoutTransition()
    mocks.state.currentGraph = { marker: 'during-logout' }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    expect(useToast().toasts).toEqual([])
  })

  it('releases an auth-state fence started before the graph mounts', () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    storageIO.fenceWorkflowStorageForAuthState()
    mountWorkflowPersistence()

    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })

    expect(storageIO.isStorageAvailable()).toBe(true)
  })

  it('releases a logout fence after the persistence composable remounts', () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    mountWorkflowPersistence()
    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    onLogout()

    const [mounted] = mountedApps.splice(-1)
    mounted.app.unmount()
    mounted.container.remove()
    mountWorkflowPersistence()
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[1][0]
    onUserResolved({ id: 'user-b' })

    expect(storageIO.isStorageAvailable()).toBe(true)
  })

  it('flushes the final source-workspace edit before blocking transition writes', async () => {
    distributionMocks.isCloud = true
    const sourceWorkspaceId = 'workspace-a'
    const destinationWorkspaceId = 'workspace-b'
    sessionStorage.setItem(
      WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE,
      JSON.stringify({ id: sourceWorkspaceId, type: 'team' }),
    )

    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore
      .createTemporary('WorkspaceA.json')
      .load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()

    mocks.state.currentGraph = {
      ...blankGraph,
      extra: { marker: 'workspace-a-final-edit' },
    }
    apiEvents.dispatchEvent(new Event('graphChanged'))

    const sourcePayloadKey = StorageKeys.draftPayload(
      workflow.path,
      draftScope('unauthenticated', sourceWorkspaceId),
    )
    const destinationPayloadKey = StorageKeys.draftPayload(
      workflow.path,
      draftScope('unauthenticated', destinationWorkspaceId),
    )
    expect(localStorage.getItem(sourcePayloadKey)).toBeNull()

    const cancelTransition = storageIO.prepareWorkflowWorkspaceTransition()
    sessionStorage.setItem(
      WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE,
      JSON.stringify({ id: destinationWorkspaceId, type: 'team' }),
    )
    mocks.state.currentGraph = {
      ...blankGraph,
      extra: { marker: 'late-source-write' },
    }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    const sourcePayload = JSON.parse(localStorage.getItem(sourcePayloadKey)!)
    expect(JSON.parse(sourcePayload.data)).toEqual({
      ...blankGraph,
      extra: { marker: 'workspace-a-final-edit' },
    })
    expect(localStorage.getItem(destinationPayloadKey)).toBeNull()
    expect(
      sessionStorage.getItem(StorageKeys.activePath('test-client')),
    ).toBeNull()
    expect(
      sessionStorage.getItem(StorageKeys.openPaths('test-client')),
    ).toBeNull()
    cancelTransition.release()
  })

  it('resumes workflow writes once workspace readiness is confirmed after authentication recovers', async () => {
    distributionMocks.isCloud = true
    expect(
      storageIO.writePayload('workspace-a', 'private-draft', {
        data: '{"private":"pre-logout-workflow"}',
        updatedAt: 1,
      }),
    ).toBe(true)
    localStorage.setItem('Comfy.Workflow.DraftIndex.v2:workspace-a', '{}')
    sessionStorage.setItem('Comfy.Workflow.ActivePath:test-client', '{}')
    localStorage.setItem('unrelated', 'keep')
    mountWorkflowPersistence()

    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onLogout()

    expect(
      [...Array(localStorage.length)]
        .map((_, index) => localStorage.key(index))
        .filter((key) => key !== 'Comfy.Workflow.DraftEpoch'),
    ).toEqual(['unrelated'])
    expect(localStorage.getItem('unrelated')).toBe('keep')
    expect(sessionStorage).toHaveLength(0)
    expect(
      storageIO.writePayload('workspace-a', 'blocked', {
        data: '{}',
        updatedAt: 1,
      }),
    ).toBe(false)

    onUserResolved({ id: 'user-a' })

    expect(
      storageIO.writePayload('workspace-a', 'still-blocked', {
        data: '{}',
        updatedAt: 2,
      }),
    ).toBe(false)

    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-a',
    })
    Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
    await nextTick()

    expect(
      storageIO.writePayload('workspace-a', 'resumed', {
        data: '{}',
        updatedAt: 3,
      }),
    ).toBe(true)
    expect(storageIO.readPayload('workspace-a', 'private-draft')).toBeNull()
    expect(storageIO.readPayload('workspace-a', 'blocked')).toBeNull()
    expect(storageIO.readPayload('workspace-a', 'still-blocked')).toBeNull()
    expect(storageIO.readPayload('workspace-a', 'resumed')).toMatchObject({
      data: '{}',
      updatedAt: 3,
    })
  })

  it('clears drafts again when a user signs out after signing back in', async () => {
    distributionMocks.isCloud = true
    mountWorkflowPersistence()
    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-a',
      initState: 'ready',
    })
    onLogout()
    onUserResolved({ id: 'user-a' })
    expect(
      storageIO.writePayload('workspace-a', 'second-session', {
        data: '{}',
        updatedAt: 1,
      }),
    ).toBe(true)

    onLogout()
    onUserResolved({ id: 'user-a' })

    expect(storageIO.readPayload('workspace-a', 'second-session')).toBeNull()
  })

  it('keeps storage fenced when the workspace becomes ready after a second logout', async () => {
    distributionMocks.isCloud = true
    mountWorkflowPersistence()

    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onLogout()
    onUserResolved({ id: 'user-b' })
    onLogout()

    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-b',
    })
    Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
    await nextTick()

    expect(storageIO.isStorageAvailable()).toBe(false)
  })

  it('releases the write fence when workspace initialization fails permanently', async () => {
    distributionMocks.isCloud = true
    mountWorkflowPersistence()

    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onLogout()
    onUserResolved({ id: 'user-a' })

    expect(storageIO.isStorageAvailable()).toBe(false)

    Object.assign(useTeamWorkspaceStore(), { initState: 'error' })
    await nextTick()

    expect(storageIO.isStorageAvailable()).toBe(true)
  })

  it('waits for workspace readiness and drops pending pre-logout edits', async () => {
    distributionMocks.isCloud = true
    const sourceWorkspaceId = 'workspace-a'
    const destinationWorkspaceId = 'workspace-b'
    sessionStorage.setItem(
      WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE,
      JSON.stringify({ id: sourceWorkspaceId, type: 'team' }),
    )
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore
      .createTemporary('LogoutRecovery.json')
      .load()
    workflowStore.activeWorkflow = workflow
    mountWorkflowPersistence()
    mocks.state.currentGraph = { marker: 'stale-source-edit' }
    apiEvents.dispatchEvent(new Event('graphChanged'))

    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onLogout()
    onUserResolved({ id: 'user-b' })
    await vi.runAllTimersAsync()

    const draftKey = StorageKeys.draftKey(workflow.path)
    const sourceScope = draftScope('unauthenticated', sourceWorkspaceId)
    const destinationScope = draftScope('user-b', destinationWorkspaceId)
    expect(
      [...Array(localStorage.length)]
        .map((_, index) => localStorage.key(index))
        .filter((key) => key !== 'Comfy.Workflow.DraftEpoch'),
    ).toEqual([])
    expect(storageIO.readPayload(sourceWorkspaceId, draftKey)).toBeNull()
    expect(storageIO.readPayload(sourceScope, draftKey)).toBeNull()
    expect(storageIO.readPayload(destinationScope, draftKey)).toBeNull()
    expect(storageIO.readPayload('personal', draftKey)).toBeNull()

    sessionStorage.setItem(
      WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE,
      JSON.stringify({ id: destinationWorkspaceId, type: 'team' }),
    )
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: destinationWorkspaceId,
    })
    Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
    await nextTick()

    mocks.state.currentGraph = { marker: 'destination-edit' }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    expect(storageIO.readPayload(sourceWorkspaceId, draftKey)).toBeNull()
    expect(storageIO.readPayload(sourceScope, draftKey)).toBeNull()
    expect(storageIO.readPayload('personal', draftKey)).toBeNull()
    expect(
      storageIO.readPayload(draftScope('user-b', sourceWorkspaceId), draftKey),
    ).toBeNull()
    expect(storageIO.readPayload(destinationScope, draftKey)).toMatchObject({
      data: JSON.stringify({ marker: 'destination-edit' }),
    })
  })

  it('replaces the active graph before restoring a directly switched account', async () => {
    distributionMocks.isCloud = true
    const workflowStore = useWorkflowStore()
    const draftStore = useWorkflowDraftStoreV2()
    const sourceWorkflow = await workflowStore
      .createTemporary('AccountA.json')
      .load()
    workflowStore.activeWorkflow = sourceWorkflow
    mountWorkflowPersistence()

    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    draftStore.setAuthSubject('user-b')
    const destinationPath = 'workflows/AccountB.json'
    draftStore.saveDraft(destinationPath, '{"owner":"b"}', {
      name: 'AccountB.json',
      isTemporary: true,
    })
    draftStore.setAuthSubject('user-a')

    mocks.state.currentGraph = { owner: 'a', pending: true }
    apiEvents.dispatchEvent(new Event('graphChanged'))
    storageIO.fenceWorkflowStorageForAuthState()
    onUserResolved({ id: 'user-b' })
    await vi.runAllTimersAsync()

    expect(mocks.loadGraphDataMock).not.toHaveBeenCalled()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'personal' })
    Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
    await nextTick()

    await vi.waitFor(() => {
      expect(mocks.loadGraphDataMock).toHaveBeenCalledWith(
        { owner: 'b' },
        true,
        true,
        'AccountB.json',
        { opening: 'reopened' },
      )
    })
    expect(workflowStore.activeWorkflow).toBeNull()
    expect(draftStore.getDraft(destinationPath)?.data).toBe('{"owner":"b"}')
    expect(draftStore.getDraft('workflows/AccountA.json')).toBeNull()
    expect(storageIO.isStorageAvailable()).toBe(true)
  })

  it('keeps writes fenced when the user signs out during an account switch', async () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    const blankLoaded = createDeferred()
    loadBlankWorkflowMock.mockReturnValue(blankLoaded.promise)
    mountWorkflowPersistence()
    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    onUserResolved({ id: 'user-b' })
    await vi.waitFor(() => expect(loadBlankWorkflowMock).toHaveBeenCalled())

    onLogout()
    blankLoaded.resolve()
    await vi.runAllTimersAsync()

    expect(
      storageIO.writePayload('personal', 'after-logout', {
        data: '{}',
        updatedAt: 1,
      }),
    ).toBe(false)
  })

  it('keeps an auth-state fence raised while a switched account restores', async () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    const restored = createDeferred<boolean>()
    const loadPersisted = vi
      .spyOn(useWorkflowDraftStoreV2(), 'loadPersistedWorkflow')
      .mockReturnValue(restored.promise)
    mountWorkflowPersistence()
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    onUserResolved({ id: 'user-b' })
    await vi.waitFor(() => expect(loadPersisted).toHaveBeenCalled())

    storageIO.fenceWorkflowStorageForAuthState()
    restored.resolve(true)
    await vi.runAllTimersAsync()

    expect(storageIO.isStorageAvailable()).toBe(false)
  })

  it('keeps writes fenced when the user signs out while an account switch waits for the workspace', async () => {
    distributionMocks.isCloud = true
    mountWorkflowPersistence()
    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    onUserResolved({ id: 'user-b' })
    await vi.waitFor(() => expect(loadBlankWorkflowMock).toHaveBeenCalled())

    onLogout()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'personal' })
    Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
    await vi.runAllTimersAsync()

    expect(storageIO.isStorageAvailable()).toBe(false)
  })

  it('reopens storage when a directly switched account fails to load', async () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    loadBlankWorkflowMock.mockRejectedValueOnce(new Error('load failed'))
    mountWorkflowPersistence()
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    storageIO.fenceWorkflowStorageForAuthState()

    onUserResolved({ id: 'user-b' })
    await vi.runAllTimersAsync()

    expect(storageIO.isStorageAvailable()).toBe(true)
  })

  it('keeps storage fenced when logout follows a same-user re-resolve during a failed switch', async () => {
    distributionMocks.isCloud = true
    let rejectBlank: (error: Error) => void = () => {}
    loadBlankWorkflowMock.mockReturnValueOnce(
      new Promise<void>((_, reject) => {
        rejectBlank = reject
      }),
    )
    mountWorkflowPersistence()
    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    onUserResolved({ id: 'user-b' })
    await vi.waitFor(() => expect(loadBlankWorkflowMock).toHaveBeenCalled())
    onUserResolved({ id: 'user-b' })
    rejectBlank(new Error('load failed'))
    await vi.runAllTimersAsync()

    onLogout()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'personal' })
    Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
    await nextTick()

    expect(storageIO.isStorageAvailable()).toBe(false)
  })

  it('skips a queued account switch when the user signs out before it starts', async () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    mountWorkflowPersistence()
    const onLogout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })

    onUserResolved({ id: 'user-b' })
    onLogout()
    onUserResolved({ id: 'user-c' })
    await vi.runAllTimersAsync()

    expect(loadBlankWorkflowMock).not.toHaveBeenCalled()
    await vi.waitFor(() => {
      expect(storageIO.isStorageAvailable()).toBe(true)
    })
  })

  it('releases each superseded account switch owner', async () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    const firstBlankLoaded = createDeferred()
    const secondBlankLoaded = createDeferred()
    loadBlankWorkflowMock
      .mockReturnValueOnce(firstBlankLoaded.promise)
      .mockReturnValueOnce(secondBlankLoaded.promise)
    mountWorkflowPersistence()
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    onUserResolved({ id: 'user-b' })
    await vi.waitFor(() => expect(loadBlankWorkflowMock).toHaveBeenCalledOnce())

    onUserResolved({ id: 'user-c' })
    firstBlankLoaded.resolve()
    await vi.waitFor(() =>
      expect(loadBlankWorkflowMock).toHaveBeenCalledTimes(2),
    )
    secondBlankLoaded.resolve()
    await vi.runAllTimersAsync()

    expect(storageIO.isStorageAvailable()).toBe(true)
  })

  it('keeps writes fenced when logout starts during an account switch', async () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    const blankLoaded = createDeferred()
    loadBlankWorkflowMock.mockReturnValue(blankLoaded.promise)
    mountWorkflowPersistence()
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    onUserResolved({ id: 'user-b' })
    await vi.waitFor(() => expect(loadBlankWorkflowMock).toHaveBeenCalled())

    storageIO.prepareWorkflowLogoutTransition()
    blankLoaded.resolve()
    await vi.runAllTimersAsync()

    expect(
      storageIO.writePayload('personal', 'after-logout', {
        data: '{}',
        updatedAt: 1,
      }),
    ).toBe(false)
  })

  it('keeps writes fenced when a failed logout aborts during an account switch', async () => {
    distributionMocks.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'ready',
      activeWorkspaceId: 'personal',
    })
    const blankLoaded = createDeferred()
    loadBlankWorkflowMock.mockReturnValue(blankLoaded.promise)
    mountWorkflowPersistence()
    const onUserResolved = vi.mocked(useCurrentUser().onUserResolved).mock
      .calls[0][0]
    onUserResolved({ id: 'user-a' })
    onUserResolved({ id: 'user-b' })
    await vi.waitFor(() => expect(loadBlankWorkflowMock).toHaveBeenCalled())

    storageIO.prepareWorkflowLogoutTransition().releaseAndResumePersistence()

    expect(
      storageIO.writePayload('personal', 'mid-switch', {
        data: '{}',
        updatedAt: 1,
      }),
    ).toBe(false)
    blankLoaded.resolve()
    await vi.runAllTimersAsync()
  })

  it('does not skip persisting identical JSON for the same workflow path in a different project', async () => {
    onTestFinished(() => setSelectedProjectId(undefined))
    const workflowStore = useWorkflowStore()
    const sharedGraph = {
      ...blankGraph,
      extra: { marker: 'same-across-projects' },
    }
    mocks.state.currentGraph = sharedGraph

    const workflowA = await workflowStore.createTemporary('Shared.json').load()
    workflowStore.activeWorkflow = workflowA
    mountWorkflowPersistence()
    await nextTick()

    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    const defaultPayloadKey = StorageKeys.draftPayload(
      workflowA.path,
      'personal',
    )
    expect(localStorage.getItem(defaultPayloadKey)).not.toBeNull()

    setSelectedProjectId('proj-studio')
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    const projectPayloadKey = StorageKeys.draftPayload(
      workflowA.path,
      'personal~proj-studio',
    )
    expect(localStorage.getItem(projectPayloadKey)).not.toBeNull()
    expect(
      JSON.parse(JSON.parse(localStorage.getItem(projectPayloadKey)!).data),
    ).toEqual(sharedGraph)
  })

  it('does not overwrite an unrecovered draft on autosave until recovery clears it', async () => {
    const draftStore = useWorkflowDraftStoreV2()
    onTestFinished(() => {
      clearUnrecoveredDraftPaths(draftStore.getScope())
      setSelectedProjectId(undefined)
    })
    setSelectedProjectId('proj-studio')
    const workflowStore = useWorkflowStore()
    const originalGraph = {
      ...blankGraph,
      extra: { marker: 'original-draft' },
    }
    const holdingBlankGraph = {
      ...blankGraph,
      extra: { marker: 'blank-edit' },
    }
    const workflow = await workflowStore
      .createTemporary('Unsaved Workflow.json')
      .load()
    draftStore.saveDraft(workflow.path, JSON.stringify(originalGraph), {
      name: workflow.key,
      isTemporary: true,
    })
    markUnrecoveredDraftPaths(draftStore.getScope(), [workflow.path])

    workflowStore.activeWorkflow = workflow
    mocks.state.currentGraph = holdingBlankGraph
    mountWorkflowPersistence()
    await nextTick()

    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    expect(JSON.parse(draftStore.getDraft(workflow.path)!.data)).toEqual(
      originalGraph,
    )

    clearUnrecoveredDraftPaths(draftStore.getScope())
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    expect(JSON.parse(draftStore.getDraft(workflow.path)!.data)).toEqual(
      holdingBlankGraph,
    )
  })

  it('clears the unrecovered mark on manual reopen so the next edit autosaves', async () => {
    const draftStore = useWorkflowDraftStoreV2()
    onTestFinished(() => {
      clearUnrecoveredDraftPaths(draftStore.getScope())
      setSelectedProjectId(undefined)
    })
    setSelectedProjectId('proj-studio')
    const workflowStore = useWorkflowStore()
    const workflow = workflowStore.createTemporary('Unsaved Workflow.json')
    const originalGraph = {
      ...blankGraph,
      extra: { marker: 'original-draft' },
    }
    const nextEditGraph = { ...blankGraph, extra: { marker: 'manual-edit' } }
    draftStore.saveDraft(workflow.path, JSON.stringify(originalGraph), {
      name: workflow.key,
      isTemporary: true,
    })
    markUnrecoveredDraftPaths(draftStore.getScope(), [workflow.path])
    mountWorkflowPersistence()
    await nextTick()

    await workflowStore.openWorkflow(workflow)
    expect(isUnrecoveredDraftPath(draftStore.getScope(), workflow.path)).toBe(
      false,
    )

    mocks.state.currentGraph = nextEditGraph
    apiEvents.dispatchEvent(new Event('graphChanged'))
    await vi.runAllTimersAsync()

    expect(JSON.parse(draftStore.getDraft(workflow.path)!.data)).toEqual(
      nextEditGraph,
    )
  })
})
