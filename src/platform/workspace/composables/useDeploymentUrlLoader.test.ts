import { setImmediate } from 'node:timers/promises'

import { fromAny } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent } from 'vue'
import type { App } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'
import { createToastId } from '@/types/toastId'

import { useDeploymentUrlLoader as createDeploymentUrlLoader } from './useDeploymentUrlLoader'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

const preservedQueryMocks = vi.hoisted(() => ({
  clearPreservedQuery: vi.fn(),
  hydratePreservedQuery: vi.fn(),
  mergePreservedQueryIntoQuery: vi.fn(),
}))

vi.mock(
  import('@/platform/navigation/preservedQueryManager'),
  () => preservedQueryMocks,
)

const mockRouteQuery = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
  hash: undefined as string | undefined,
}))
const mockRouterReplace = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock<unknown>(import('vue-router'), () => ({
  useRoute: () => ({
    get query() {
      return mockRouteQuery.value
    },
    hash: mockRouteQuery.hash,
  }),
  useRouter: () => ({
    replace: mockRouterReplace,
  }),
}))

const apps: App<Element>[] = []

function useDeploymentUrlLoader(): ReturnType<
  typeof createDeploymentUrlLoader
> {
  let result: ReturnType<typeof createDeploymentUrlLoader> | undefined
  const app = createApp(
    defineComponent({
      setup() {
        result = createDeploymentUrlLoader()
        return () => null
      },
    }),
  )
  app.use(
    createI18n({
      legacy: false,
      locale: 'en',
      messages: {
        en: {
          deploymentSwitcher: {
            linkRefused: "Couldn't open this deployment",
            reload: 'Reload',
            linkTimedOut:
              'This deployment took too long to open. Try the link again.',
            linkWorkspaceRefused:
              "Couldn't switch to that workspace. You're still in {workspaceName}.",
          },
        },
      },
    }),
  )
  app.mount(document.createElement('div'))
  apps.push(app)
  if (!result) throw new Error('deployment URL loader not initialized')
  return result
}

afterEach(() => {
  for (const app of apps.splice(0)) app.unmount()
})

const homeBase = {
  id: 'ws-1',
  name: 'Home Base',
  type: 'personal' as const,
  role: 'owner' as const,
  created_at: '2026-01-01T00:00:00Z',
  joined_at: '2026-01-01T00:00:00Z',
}
const studio = {
  ...homeBase,
  id: 'ws-2',
  name: 'Studio',
  type: 'team' as const,
  role: 'member' as const,
}

const STAYED = "Couldn't switch to that workspace. You're still in Home Base."

describe('useDeploymentUrlLoader', () => {
  beforeEach(() => {
    sessionStorage.clear()
    mockRouteQuery.value = {}
    mockRouteQuery.hash = undefined
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue(undefined)
    mockRouterReplace.mockResolvedValue(undefined)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspace: homeBase })
    vi.mocked(useTeamWorkspaceStore().switchWorkspace).mockResolvedValue(true)
    vi.mocked(useDeploymentPickStore().pickFromLink).mockImplementation(
      async (_deploymentId, options) => {
        await options?.beforeReload?.(new AbortController().signal)
        return { kind: 'picked' }
      },
    )
  })

  it('does nothing when the URL has no deployment link', async () => {
    mockRouteQuery.value = { workflow: 'keep-me' }

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(false)

    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(useTeamWorkspaceStore().switchWorkspace).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().pickFromLink).not.toHaveBeenCalled()
  })

  it('leaves the destination alone when a newer workflow link owns navigation', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'dep-1' }
    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()

    await expect(loadDeploymentFromUrl(() => false)).resolves.toBe(false)

    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().pickFromLink).not.toHaveBeenCalled()
  })

  it('in the named workspace, strips both params before reloading onto the picked deployment', async () => {
    mockRouteQuery.value = {
      workspace: 'ws-1',
      deployment: 'dep-1',
      other: 'param',
    }

    mockRouteQuery.hash = '#subgraph'
    mockRouterReplace.mockImplementationOnce(async () => {
      mockRouteQuery.value = { other: 'param' }
    })
    vi.mocked(useDeploymentPickStore().pickFromLink).mockImplementationOnce(
      async (_deploymentId, options) => {
        await options?.beforeReload?.(new AbortController().signal)
        return options?.isCurrent?.() === false
          ? { kind: 'superseded' }
          : { kind: 'picked' }
      },
    )
    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(true)

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { other: 'param' },
      hash: '#subgraph',
    })
    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      'dep-1',
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
    expect(useTeamWorkspaceStore().switchWorkspace).not.toHaveBeenCalled()
    expect(useToast().error).not.toHaveBeenCalled()
  })

  it("keeps the link's workflows folder in the URL for the boot after the pick's reload", async () => {
    mockRouteQuery.value = {
      workspace: 'ws-1',
      deployment: 'dep-1',
      workflows: 'build',
    }

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(true)

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workflows: 'build' },
    })
    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      'dep-1',
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
  })

  it('picks Comfy Cloud itself for deployment=standard, keeping the folder', async () => {
    mockRouteQuery.value = {
      workspace: 'ws-1',
      deployment: 'standard',
      workflows: 'build',
    }

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(true)

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workflows: 'build' },
    })
    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
  })

  it('says nothing for deployment=standard when the browser is on Comfy Cloud', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'standard' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'unchanged',
    })

    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(false)

    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(useToast().error).not.toHaveBeenCalled()
  })

  it('shows the timed-out message when deployment=standard does not land', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'standard' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'timedOut',
    })

    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(false)

    expect(useToast().error).toHaveBeenCalledWith(
      'This deployment took too long to open. Try the link again.',
      expect.objectContaining({
        duration: 8000,
        action: expect.objectContaining({ label: 'Reload' }),
      }),
    )
  })

  it('preserves query stashes when URL cleanup finishes after the pick times out', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'dep-1' }
    let finishReplace = () => {}
    mockRouterReplace.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishReplace = () => resolve(undefined)
        }),
    )
    vi.mocked(useDeploymentPickStore().pickFromLink).mockImplementationOnce(
      async (_deploymentId, options) => {
        const controller = new AbortController()
        const cleanup = options?.beforeReload?.(controller.signal)
        controller.abort()
        finishReplace()
        await cleanup
        return { kind: 'timedOut' }
      },
    )

    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(false)

    expect(mockRouterReplace).toHaveBeenCalledOnce()
    expect(preservedQueryMocks.clearPreservedQuery).not.toHaveBeenCalled()
  })

  it('does not reload from the timeout toast after launch ownership changes', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'standard' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'timedOut',
    })
    const isCurrent = vi.fn(() => true)
    const reload = vi.spyOn(window.location, 'reload').mockReturnValue()

    await useDeploymentUrlLoader().loadDeploymentFromUrl(isCurrent)
    const toastCall = vi.mocked(useToast().error).mock.calls.at(-1)
    isCurrent.mockReturnValue(false)
    await toastCall?.[1]?.action?.onClick()

    expect(toastCall?.[1]?.action).toBeDefined()
    expect(reload).not.toHaveBeenCalled()
  })

  it('stays in the editor when a deployment pick succeeds after Back', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'dep-1' }
    let finishPick!: () => void
    const response = new Promise<void>((resolve) => {
      finishPick = resolve
    })
    const reload = vi.spyOn(window.location, 'reload').mockReturnValue()
    vi.mocked(useDeploymentPickStore().pickFromLink).mockImplementationOnce(
      async (_deploymentId, options) => {
        await response
        if (options?.isCurrent?.() === false) return { kind: 'superseded' }
        await options?.beforeReload?.(new AbortController().signal)
        reload()
        return { kind: 'picked' }
      },
    )
    const loader = useDeploymentUrlLoader()

    const loading = loader.loadDeploymentFromUrl()
    mockRouteQuery.value = {}
    finishPick()

    await expect(loading).resolves.toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('revokes the Reload action after Back removes the deployment link', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'standard' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'timedOut',
    })
    const reload = vi.spyOn(window.location, 'reload').mockReturnValue()
    const loader = useDeploymentUrlLoader()

    await loader.loadDeploymentFromUrl()
    const toastCall = vi.mocked(useToast().error).mock.calls.at(-1)
    mockRouteQuery.value = {}
    await toastCall?.[1]?.action?.onClick()

    expect(toastCall?.[1]?.action).toBeDefined()
    expect(reload).not.toHaveBeenCalled()
    expect(loader.hasRetryableDeploymentLink()).toBe(false)
  })

  it('dismisses the retry toast and invalidates its action when the launch is abandoned', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'standard' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'timedOut',
    })
    const toastId = createToastId()
    vi.mocked(useToast().error).mockReturnValueOnce(toastId)
    const reload = vi.spyOn(window.location, 'reload').mockReturnValue()
    const loader = useDeploymentUrlLoader()

    await loader.loadDeploymentFromUrl()
    const toastCall = vi.mocked(useToast().error).mock.calls.at(-1)
    loader.cancelDeploymentRetry()
    await toastCall?.[1]?.action?.onClick()

    expect(toastCall?.[1]?.action).toBeDefined()
    expect(useToast().dismiss).toHaveBeenCalledExactlyOnceWith(toastId)
    expect(loader.hasRetryableDeploymentLink()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('switches workspace for deployment=standard, then picks Comfy Cloud', async () => {
    mockRouteQuery.value = {
      workspace: 'ws-2',
      deployment: 'standard',
      workflows: 'build',
    }

    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(true)
    expect(useTeamWorkspaceStore().switchWorkspace).toHaveBeenCalledWith(
      'ws-2',
      undefined,
    )
    expect(mockRouterReplace).not.toHaveBeenCalled()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspace: studio })
    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(true)
    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workflows: 'build' },
    })
    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
  })

  it('waits for URL cleanup before handing off to the reload', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'dep-1' }
    let finishCleanup!: () => void
    const cleanup = new Promise<undefined>((resolve) => {
      finishCleanup = () => resolve(undefined)
    })
    mockRouterReplace.mockReturnValue(cleanup)
    const reloading = vi.fn()
    const loading = useDeploymentUrlLoader()
      .loadDeploymentFromUrl()
      .then(reloading)
    await setImmediate()
    expect(reloading).not.toHaveBeenCalled()
    finishCleanup()
    await loading
    expect(reloading).toHaveBeenCalledWith(true)
    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      'dep-1',
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
  })

  it('stays in the workspace when the retry marker cannot be saved', async () => {
    mockRouteQuery.value = { workspace: 'ws-2', deployment: 'dep-1' }
    const save = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })
    try {
      await expect(
        useDeploymentUrlLoader().loadDeploymentFromUrl(),
      ).resolves.toBe(false)
      expect(useTeamWorkspaceStore().switchWorkspace).not.toHaveBeenCalled()
      expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
      expect(useToast().error).toHaveBeenCalledWith(STAYED, { duration: 8000 })
    } finally {
      save.mockRestore()
    }
  })

  it('still switches when a retained switch marker cannot be removed', async () => {
    mockRouteQuery.value = { workspace: 'ws-2', deployment: 'dep-1' }
    sessionStorage.setItem(
      WORKSPACE_STORAGE_KEYS.DEPLOYMENT_LINK_SWITCH,
      'ws-2',
    )
    vi.spyOn(sessionStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })

    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(true)
    expect(useTeamWorkspaceStore().switchWorkspace).toHaveBeenCalledWith(
      'ws-2',
      undefined,
    )
    expect(useToast().error).not.toHaveBeenCalled()
  })

  it('switches to another workspace keeping the link, and picks on the boot after the reload', async () => {
    mockRouteQuery.value = { workspace: 'ws-2', deployment: 'dep-1' }

    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(true)

    expect(useTeamWorkspaceStore().switchWorkspace).toHaveBeenCalledWith(
      'ws-2',
      undefined,
    )
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().pickFromLink).not.toHaveBeenCalled()

    // The reload lands in the named workspace with the link still there.
    Object.assign(useTeamWorkspaceStore(), { activeWorkspace: studio })
    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(true)

    expect(useTeamWorkspaceStore().switchWorkspace).toHaveBeenCalledOnce()
    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      'dep-1',
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
  })

  it('stays put and says so when the switch to the named workspace is refused', async () => {
    mockRouteQuery.value = { workspace: 'ws-9', deployment: 'dep-1' }
    vi.mocked(useTeamWorkspaceStore().switchWorkspace).mockRejectedValue(
      new Error('Workspace not found or access denied'),
    )

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(false)

    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(useDeploymentPickStore().pickFromLink).not.toHaveBeenCalled()
    expect(useToast().error).toHaveBeenCalledWith(STAYED, { duration: 8000 })
  })

  // A switch reloads the page; if the boot after it lands elsewhere (the
  // workspace was left meanwhile), switching again would reload forever.
  it('never switches twice for one link when the switch did not land', async () => {
    mockRouteQuery.value = { workspace: 'ws-2', deployment: 'dep-1' }
    await useDeploymentUrlLoader().loadDeploymentFromUrl()

    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(false)

    expect(useTeamWorkspaceStore().switchWorkspace).toHaveBeenCalledOnce()
    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(useDeploymentPickStore().pickFromLink).not.toHaveBeenCalled()
    expect(useToast().error).toHaveBeenCalledWith(STAYED, { duration: 8000 })
  })

  it("shows the server's refusal of the pick, strips the params, and stays", async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'dep-gone' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'refused',
      message: "deployment dep-gone is not one of this workspace's",
    })

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(false)

    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(useToast().error).toHaveBeenCalledWith(
      "Couldn't open this deployment",
      {
        description: "deployment dep-gone is not one of this workspace's",
        duration: 8000,
      },
    )
  })

  it('keeps the workspace and deployment in the URL after a link timeout', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'dep-1' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'timedOut',
    })
    await expect(
      useDeploymentUrlLoader().loadDeploymentFromUrl(),
    ).resolves.toBe(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(preservedQueryMocks.clearPreservedQuery).not.toHaveBeenCalled()
    expect(useToast().error).toHaveBeenCalledWith(
      'This deployment took too long to open. Try the link again.',
      {
        duration: 8000,
        action: { label: 'Reload', onClick: expect.any(Function) },
      },
    )
  })

  it('strips the params and says nothing when the browser already runs on the deployment', async () => {
    mockRouteQuery.value = { workspace: 'ws-1', deployment: 'dep-2' }
    vi.mocked(useDeploymentPickStore().pickFromLink).mockResolvedValue({
      kind: 'unchanged',
    })

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(false)

    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(useToast().error).not.toHaveBeenCalled()
  })

  it('acts on a link the sign-in redirect carried in the preserved-query stash', async () => {
    mockRouteQuery.value = {}
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockImplementation(
      (namespace: string, query: Record<string, unknown>) =>
        namespace === 'workspace'
          ? { ...query, workspace: 'ws-1' }
          : { ...query, deployment: 'dep-1' },
    )

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(true)

    expect(useDeploymentPickStore().pickFromLink).toHaveBeenCalledWith(
      'dep-1',
      expect.objectContaining({ beforeReload: expect.any(Function) }),
    )
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'workspace',
    )
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'deployment',
    )
  })

  // An API-key session is bound to one workspace and cannot pick.
  it('does not act for an API-key login, and leaves ?workspace to its own loader', async () => {
    Object.assign(useCurrentUser(), { isApiKeyLogin: computed(() => true) })
    mockRouteQuery.value = { workspace: 'ws-2', deployment: 'dep-1' }

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(false)

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workspace: 'ws-2' },
    })
    expect(useTeamWorkspaceStore().switchWorkspace).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().pickFromLink).not.toHaveBeenCalled()
  })

  it.for([
    { when: 'the workspace is missing', query: { deployment: 'dep-1' } },
    {
      when: 'the deployment is empty',
      query: { workspace: 'ws-2', deployment: '' },
    },
    {
      when: 'the deployment is bare',
      query: { workspace: 'ws-2', deployment: null },
    },
    {
      when: 'the deployment is repeated',
      query: { workspace: 'ws-2', deployment: ['dep-1', 'dep-2'] },
    },
    {
      when: 'the stash joined a repeated deployment',
      query: { workspace: 'ws-2', deployment: 'dep-1,dep-2' },
    },
  ])('does not act when $when', async ({ query }) => {
    mockRouteQuery.value = fromAny<Record<string, unknown>, unknown>(query)

    const { loadDeploymentFromUrl } = useDeploymentUrlLoader()
    await expect(loadDeploymentFromUrl()).resolves.toBe(false)

    const { deployment: _dropped, ...kept } = query
    expect(mockRouterReplace).toHaveBeenCalledWith({ query: kept })
    expect(useTeamWorkspaceStore().switchWorkspace).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().pickFromLink).not.toHaveBeenCalled()
  })
})
