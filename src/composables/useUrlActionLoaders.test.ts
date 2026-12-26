import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryHistory, createRouter, useRouter } from 'vue-router'

import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { forgetPaymentLinkWorkspace } from '@/platform/billing/subscription/utils/paymentLinkWorkspace'
import { PRESERVED_QUERY_DEFINITIONS } from '@/platform/navigation/preservedQueryDefinitions'
import {
  capturePreservedQuery,
  clearPreservedQuery,
  getPreservedQueryParam,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { installPreservedQueryTracker } from '@/platform/navigation/preservedQueryTracker'
import type { useWorkflowLinkUrlLoader } from '@/platform/workflow/management/composables/useWorkflowLinkUrlLoader'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { useUrlActionLoaders } from './useUrlActionLoaders'

const mockIsCloud = vi.hoisted(() => ({ value: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
}))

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

const mocks = vi.hoisted(() => ({
  reportError: vi.fn(),
  loadDeployment: vi.fn(async (): Promise<boolean> => false),
  hasRetryableDeploymentLink: vi.fn(() => false),
  cancelDeploymentRetry: vi.fn(),
  loadWorkspace: vi.fn(async (): Promise<boolean | undefined> => undefined),
  loadProjectWorkflow: vi.fn(
    async (): Promise<'handled' | 'not_handled' | 'superseded'> =>
      'not_handled',
  ),
  loadInvite: vi.fn(async () => undefined),
  loadCreateWorkspace: vi.fn(async () => undefined),
  loadPricingTable: vi.fn(async () => undefined),
  loadTopUp: vi.fn(async () => undefined),
  loadSettings: vi.fn(),
  loadAssets: vi.fn(async () => undefined),
  loadAssetWorkflow: vi.fn(async () => undefined),
  loadLocalHandoff: vi.fn(async () => undefined),
  loadAgentPrompt: vi.fn(async () => undefined),
  useDeployment: vi.fn(),
  useWorkspace: vi.fn(),
  useProjectWorkflow: vi.fn(),
  useInvite: vi.fn(),
  useCreateWorkspace: vi.fn(),
  usePricingTable: vi.fn(),
  useTopUp: vi.fn(),
  useSettings: vi.fn(),
  useAssets: vi.fn(),
  useLocalHandoff: vi.fn(),
}))
mocks.useDeployment.mockImplementation(() => ({
  loadDeploymentFromUrl: mocks.loadDeployment,
}))
mocks.useWorkspace.mockImplementation(() => ({
  loadWorkspaceFromUrl: mocks.loadWorkspace,
}))
mocks.useProjectWorkflow.mockImplementation(() => ({
  loadProjectWorkflowFromUrl: mocks.loadProjectWorkflow,
}))
mocks.useInvite.mockImplementation(() => ({
  loadInviteFromUrl: mocks.loadInvite,
}))
mocks.useCreateWorkspace.mockImplementation(() => ({
  loadCreateWorkspaceFromUrl: mocks.loadCreateWorkspace,
}))
mocks.usePricingTable.mockImplementation(() => ({
  loadPricingTableFromUrl: mocks.loadPricingTable,
}))
mocks.useTopUp.mockImplementation(() => ({
  loadTopUpFromUrl: mocks.loadTopUp,
}))
mocks.useSettings.mockImplementation(() => ({
  loadSettingsFromUrl: mocks.loadSettings,
}))
mocks.useAssets.mockImplementation(() => ({
  loadAssetsFromUrl: mocks.loadAssets,
}))
mocks.useLocalHandoff.mockImplementation(() => ({
  loadLocalHandoffFromUrl: mocks.loadLocalHandoff,
}))

// A real router rather than a stub: several assertions are the URL a reader
// is left looking at, and only the real thing resolves and merges a query
// the way the app does.
vi.mock(import('vue-router'), { spy: true })

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
})

vi.mock(
  import('@/platform/workspace/composables/useDeploymentUrlLoader'),
  () => ({
    useDeploymentUrlLoader: mocks.useDeployment,
  }),
)
vi.mock(
  import('@/platform/workspace/composables/useWorkspaceUrlLoader'),
  () => ({
    useWorkspaceUrlLoader: mocks.useWorkspace,
  }),
)
vi.mock(
  import('@/platform/workspace/projects/useProjectWorkflowUrlLoader'),
  () => ({
    useProjectWorkflowUrlLoader: mocks.useProjectWorkflow,
  }),
)
vi.mock(import('@/platform/account/composables/useInviteUrlLoader'), () => ({
  useInviteUrlLoader: mocks.useInvite,
}))
vi.mock(
  import('@/platform/account/composables/useCreateWorkspaceUrlLoader'),
  () => ({
    useCreateWorkspaceUrlLoader: mocks.useCreateWorkspace,
  }),
)
vi.mock(
  import('@/platform/billing/subscription/composables/usePricingTableUrlLoader'),
  () => ({ usePricingTableUrlLoader: mocks.usePricingTable }),
)
vi.mock(
  import('@/platform/billing/subscription/composables/useTopUpUrlLoader'),
  () => ({
    useTopUpUrlLoader: mocks.useTopUp,
  }),
)
vi.mock(import('@/platform/settings/composables/useSettingsUrlLoader'), () => ({
  useSettingsUrlLoader: mocks.useSettings,
}))
vi.mock(
  import('@/platform/assets/composables/useAssetWorkflowUrlLoader'),
  () => ({
    useAssetWorkflowUrlLoader: () => ({
      loadAssetWorkflowFromUrl: mocks.loadAssetWorkflow,
    }),
  }),
)
vi.mock(import('@/platform/assets/composables/useAssetsUrlLoader'), () => ({
  useAssetsUrlLoader: mocks.useAssets,
}))
vi.mock(
  import('@/platform/openOnCloud/composables/useLocalHandoffUrlLoader'),
  () => ({ useLocalHandoffUrlLoader: mocks.useLocalHandoff }),
)
vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentPromptUrlLoader'),
  () => ({
    AGENT_PROMPT_PARAM: 'agent_prompt' as const,
    useAgentPromptUrlLoader: () => ({
      loadAgentPromptFromUrl: mocks.loadAgentPrompt,
    }),
  }),
)
vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mocks.reportError,
}))

function setActiveWorkspace(id: string) {
  Object.assign(useTeamWorkspaceStore(), { activeWorkspace: { id } })
}

function stripFromUrl(...params: string[]) {
  const query = { ...router.currentRoute.value.query }
  for (const param of params) delete query[param]
  return router.replace({ query })
}

function expectPaymentLoadersCalledWith(workspaceLinkRefused: boolean) {
  expect(mocks.loadTopUp).toHaveBeenCalledExactlyOnceWith({
    workspaceLinkRefused,
  })
  expect(mocks.loadPricingTable).toHaveBeenCalledExactlyOnceWith({
    workspaceLinkRefused,
  })
  expect(mocks.loadSettings).toHaveBeenCalledExactlyOnceWith({
    workspaceLinkRefused,
  })
}

describe('useUrlActionLoaders', () => {
  beforeEach(async () => {
    mockIsCloud.value = true
    mocks.hasRetryableDeploymentLink.mockReturnValue(false)
    mocks.useDeployment.mockImplementation(() => ({
      loadDeploymentFromUrl: mocks.loadDeployment,
      hasRetryableDeploymentLink: mocks.hasRetryableDeploymentLink,
      cancelDeploymentRetry: mocks.cancelDeploymentRetry,
    }))
    mocks.useWorkspace.mockImplementation(() => ({
      loadWorkspaceFromUrl: mocks.loadWorkspace,
    }))
    mocks.useProjectWorkflow.mockImplementation(() => ({
      loadProjectWorkflowFromUrl: mocks.loadProjectWorkflow,
    }))
    mocks.useInvite.mockImplementation(() => ({
      loadInviteFromUrl: mocks.loadInvite,
    }))
    mocks.useCreateWorkspace.mockImplementation(() => ({
      loadCreateWorkspaceFromUrl: mocks.loadCreateWorkspace,
    }))
    mocks.usePricingTable.mockImplementation(() => ({
      loadPricingTableFromUrl: mocks.loadPricingTable,
    }))
    mocks.useTopUp.mockImplementation(() => ({
      loadTopUpFromUrl: mocks.loadTopUp,
    }))
    mocks.useSettings.mockImplementation(() => ({
      loadSettingsFromUrl: mocks.loadSettings,
    }))
    mocks.useAssets.mockImplementation(() => ({
      loadAssetsFromUrl: mocks.loadAssets,
    }))
    mocks.useLocalHandoff.mockImplementation(() => ({
      loadLocalHandoffFromUrl: mocks.loadLocalHandoff,
    }))
    vi.mocked(useRouter).mockReturnValue(router)
    await router.replace({ path: '/', query: {} })
    forgetPaymentLinkWorkspace()
    setActiveWorkspace('workspace-b')
  })

  it('preserves the graph fragment when cleaning up the Workspace shell version', async () => {
    await router.replace('/?workspace_shell_ui_version=0.1.24#subgraph')
    const { runUrlActionLoaders } = useUrlActionLoaders()

    await runUrlActionLoaders()

    expect(router.currentRoute.value.fullPath).toBe('/#subgraph')
  })

  it('runs workspace and deployment actions once when startup settles them early', async () => {
    const { runEarlyUrlActionTargets, runUrlActionLoaders } =
      useUrlActionLoaders()

    await runEarlyUrlActionTargets()
    expect(mocks.loadDeployment).toHaveBeenCalledOnce()
    expect(mocks.loadWorkspace).toHaveBeenCalledOnce()
    expect(mocks.loadInvite).not.toHaveBeenCalled()

    await runUrlActionLoaders()
    expect(mocks.loadDeployment).toHaveBeenCalledOnce()
    expect(mocks.loadWorkspace).toHaveBeenCalledOnce()
    expect(mocks.loadInvite).toHaveBeenCalledOnce()
  })

  it('keeps settings and checkout recovery when skipping an abandoned destination', async () => {
    await router.replace('/?workspace=workspace-a&pricing=plan&settings=About')
    const { runUrlActionLoaders } = useUrlActionLoaders()
    await router.replace('/?pricing=plan&settings=About')

    await runUrlActionLoaders({ skipStartupTargets: true })

    expect(mocks.loadDeployment).not.toHaveBeenCalled()
    expect(mocks.loadWorkspace).not.toHaveBeenCalled()
    expect(mocks.loadSettings).toHaveBeenCalledOnce()
    expectPaymentLoadersCalledWith(true)
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
  })

  it('ends template ownership when Back reaches the same launch query in another entry', async () => {
    const previousState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(previousState, ''))
    window.history.replaceState({ position: 2 }, '')
    await router.replace('/?workspace=w-1&template=linked#newer')
    const { isLinkedTemplateRouteCurrent } = useUrlActionLoaders()

    window.history.replaceState({ position: 1 }, '')
    await router.replace('/?workspace=w-1&template=linked#older')

    expect(isLinkedTemplateRouteCurrent()).toBe(false)
  })

  it('cancels a pending workspace switch when Back leaves its startup entry', async () => {
    const previousState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(previousState, ''))
    window.history.replaceState({ position: 2 }, '')
    await router.replace('/?workspace=w-1')
    let finishRefresh!: () => void
    const refresh = new Promise<void>((resolve) => {
      finishRefresh = resolve
    })
    const switchWorkspace = vi.fn()
    mocks.loadWorkspace.mockImplementationOnce(
      async (isCurrent?: () => boolean) => {
        await router.replace('/')
        await refresh
        if (isCurrent?.() === false) return false
        switchWorkspace()
        return true
      },
    )
    const { runEarlyUrlActionTargets } = useUrlActionLoaders()

    const reloading = runEarlyUrlActionTargets()
    await vi.waitFor(() => expect(mocks.loadWorkspace).toHaveBeenCalledOnce())
    window.history.replaceState({ position: 1 }, '')
    finishRefresh()

    await expect(reloading).resolves.toBe(false)
    expect(switchWorkspace).not.toHaveBeenCalled()
  })

  it('skips Settings on the entry reached while a startup pick is pending', async () => {
    const previousState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(previousState, ''))
    window.history.replaceState({ position: 2 }, '')
    await router.replace('/?deployment=standard')
    let finishPick!: () => void
    const pick = new Promise<void>((resolve) => {
      finishPick = resolve
    })
    mocks.loadDeployment.mockImplementationOnce(async () => {
      await pick
      return false
    })
    const { runUrlActionLoaders } = useUrlActionLoaders()

    const loading = runUrlActionLoaders()
    await vi.waitFor(() => expect(mocks.loadDeployment).toHaveBeenCalledOnce())
    window.history.replaceState({ position: 1 }, '')
    await router.replace('/?settings=About')
    finishPick()
    await loading

    expect(mocks.loadSettings).not.toHaveBeenCalled()
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({ settings: 'About' })
  })

  it('runs Settings once when Forward returns before a canceled invite settles', async () => {
    const previousState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(previousState, ''))
    window.history.replaceState({ position: 2 }, '')
    await router.replace('/?invite=original&settings=About')
    let finishInvite!: () => void
    const pendingInvite = new Promise<void>((resolve) => {
      finishInvite = resolve
    })
    const mayPresent = vi.fn()
    mocks.loadInvite.mockImplementationOnce(
      async (isCurrent?: () => boolean) => {
        await pendingInvite
        mayPresent(isCurrent?.() !== false)
      },
    )
    const { runUrlActionLoaders } = useUrlActionLoaders()

    const loading = runUrlActionLoaders()
    await vi.waitFor(() => expect(mocks.loadInvite).toHaveBeenCalledOnce())
    window.history.replaceState({ position: 1 }, '')
    await router.replace('/?invite=restored')
    window.history.replaceState({ position: 2 }, '')
    await router.replace('/?invite=original&settings=About')
    finishInvite()
    await loading

    expect(mayPresent).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.loadInvite).toHaveBeenCalledOnce()
    expect(mocks.loadSettings).toHaveBeenCalledOnce()
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
  })

  it('lets a newer workflow link take priority over deferred target actions', async () => {
    workflowLinkUrlLoader.hasLinkInFlight.mockReturnValue(true)
    const { runEarlyUrlActionTargets } = useUrlActionLoaders()

    await runEarlyUrlActionTargets()

    expect(mocks.loadDeployment).not.toHaveBeenCalled()
    expect(mocks.loadWorkspace).not.toHaveBeenCalled()
  })

  it('lets a newer workflow link supersede target actions that started with the confirmed catalog', async () => {
    const canReload = vi.fn()
    mocks.loadDeployment.mockImplementationOnce(
      async (isCurrent?: () => boolean) => {
        workflowLinkUrlLoader.hasLinkInFlight.mockReturnValue(true)
        const shouldReload = isCurrent?.() !== false
        canReload(shouldReload)
        return shouldReload
      },
    )

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(canReload).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.loadWorkspace).not.toHaveBeenCalled()
  })

  it('leaves a replacement template destination intact during startup cleanup', async () => {
    await router.replace({
      query: { workspace: 'workspace-b', deployment: 'dep-1', template: 'old' },
    })
    const replacement = {
      workspace: 'workspace-c',
      deployment: 'dep-2',
      template: 'new',
    }
    mocks.loadDeployment.mockImplementationOnce(async () => {
      await router.replace({ query: replacement })
      return false
    })

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual(replacement)
  })

  it('keeps the deployment destination and linked folder through retry cleanup', async () => {
    await router.replace({
      query: {
        workspace: 'workspace-b',
        deployment: 'dep-1',
        template: 'linked',
        workflows: 'build',
        assets: '1',
      },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOWS,
      { workflows: 'build' },
      ['workflows'],
    )
    mocks.loadDeployment.mockImplementationOnce(async () => {
      mocks.hasRetryableDeploymentLink.mockReturnValue(true)
      return false
    })

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(mocks.loadWorkspace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workspace: 'workspace-b',
      deployment: 'dep-1',
      template: 'linked',
      workflows: 'build',
    })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.WORKFLOWS, 'workflows'),
    ).toBe('build')
  })

  it.for([null, 'workspace', 'deployment', 'template'] as const)(
    'only clears the original template retry (changed parameter: %s)',
    async (changedParam) => {
      const query = {
        workspace: 'workspace-b',
        deployment: 'dep-1',
        workflows: 'build',
        template: 'linked',
        source: 'custom',
        mode: 'linear',
        unrelated: 'keep',
      }
      await router.replace({ query })
      capturePreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOWS, query, [
        'workflows',
      ])
      const { clearLinkedTemplateRetry, isLinkedTemplateRouteCurrent } =
        useUrlActionLoaders()
      const currentQuery = changedParam
        ? { ...query, [changedParam]: 'another' }
        : query
      await router.replace({ query: currentQuery, hash: '#subgraph' })

      expect(isLinkedTemplateRouteCurrent()).toBe(!changedParam)
      await clearLinkedTemplateRetry()

      expect(mocks.cancelDeploymentRetry).toHaveBeenCalledOnce()

      expect(router.currentRoute.value.query).toEqual(
        changedParam ? currentQuery : { unrelated: 'keep' },
      )
      expect(router.currentRoute.value.hash).toBe('#subgraph')
      expect(
        getPreservedQueryParam(
          PRESERVED_QUERY_NAMESPACES.WORKFLOWS,
          'workflows',
        ),
      ).toBe(changedParam ? 'build' : undefined)
    },
  )

  // Most loaders fire their cleanup replace without waiting for it, so with two
  // deep links in one URL the later navigation cancels the earlier one and its
  // param survives. The sweep at the end is what the reader actually sees.
  it('clears a param an earlier loader raced away, leaving the rest alone', async () => {
    await router.replace({
      path: '/',
      query: { topup: '1', assets: '1', workflow: 'keep-me' },
    })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({ workflow: 'keep-me' })
  })

  it('clears an agent prompt the agent loader left behind, leaving the rest alone', async () => {
    await router.replace({
      path: '/',
      query: { agent_prompt: 'make a cat video', workflow: 'keep-me' },
    })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({ workflow: 'keep-me' })
  })

  it('does not hand back the Stripe params the router still thinks are there', async () => {
    await router.replace({
      path: '/',
      query: {
        assets: '1',
        payment_intent: 'pi_123',
        payment_intent_client_secret: 'pi_123_secret_456',
        redirect_status: 'succeeded',
      },
    })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({})
  })

  // The workspace loader's own strip catches a rejected router.replace and
  // returns normally, so a failed strip must not leave ?workspace= stranded
  // with no retry — the sweep is the backstop.
  it('clears a workspace param the loader itself failed to strip', async () => {
    await router.replace({
      path: '/',
      query: { workspace: 'w-1', workflow: 'keep-me' },
    })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({ workflow: 'keep-me' })
  })

  it('keeps a query that carries no deep-link param', async () => {
    await router.replace({ path: '/', query: { workflow: 'keep-me' } })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({ workflow: 'keep-me' })
  })

  it('does not instantiate or run any loader off cloud', async () => {
    mockIsCloud.value = false

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(mocks.useDeployment).not.toHaveBeenCalled()
    expect(mocks.useWorkspace).not.toHaveBeenCalled()
    expect(mocks.useProjectWorkflow).not.toHaveBeenCalled()
    expect(mocks.useInvite).not.toHaveBeenCalled()
    expect(mocks.useCreateWorkspace).not.toHaveBeenCalled()
    expect(mocks.usePricingTable).not.toHaveBeenCalled()
    expect(mocks.useTopUp).not.toHaveBeenCalled()
    expect(mocks.useSettings).not.toHaveBeenCalled()
    expect(mocks.useAssets).not.toHaveBeenCalled()
    expect(mocks.useLocalHandoff).not.toHaveBeenCalled()
    expect(useSubscriptionDialog).not.toHaveBeenCalled()
    expect(mocks.loadDeployment).not.toHaveBeenCalled()
    expect(mocks.loadWorkspace).not.toHaveBeenCalled()
    expect(mocks.loadProjectWorkflow).not.toHaveBeenCalled()
    expect(mocks.loadInvite).not.toHaveBeenCalled()
    expect(mocks.loadProjectWorkflow).not.toHaveBeenCalled()
    expect(mocks.loadCreateWorkspace).not.toHaveBeenCalled()
    expect(mocks.loadPricingTable).not.toHaveBeenCalled()
    expect(mocks.loadTopUp).not.toHaveBeenCalled()
    expect(mocks.loadSettings).not.toHaveBeenCalled()
    expect(mocks.loadAssets).not.toHaveBeenCalled()
    expect(mocks.loadLocalHandoff).not.toHaveBeenCalled()
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).not.toHaveBeenCalled()
  })

  it('runs all loaders on Cloud', async () => {
    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(mocks.loadDeployment).toHaveBeenCalledOnce()
    expect(mocks.loadWorkspace).toHaveBeenCalledOnce()
    expect(mocks.loadProjectWorkflow).toHaveBeenCalledOnce()
    expect(mocks.loadInvite).toHaveBeenCalledOnce()
    expect(mocks.loadCreateWorkspace).toHaveBeenCalledOnce()
    expect(mocks.loadPricingTable).toHaveBeenCalledOnce()
    expect(mocks.loadTopUp).toHaveBeenCalledOnce()
    expect(mocks.loadSettings).toHaveBeenCalledOnce()
    expect(mocks.loadAssets).toHaveBeenCalledOnce()
    expect(mocks.loadAssetWorkflow).toHaveBeenCalledOnce()
    expect(mocks.loadLocalHandoff).toHaveBeenCalledOnce()
    expect(mocks.loadAgentPrompt).toHaveBeenCalledOnce()
  })

  it('opens the requested workspace before any other loader reads the URL', async () => {
    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(mocks.loadWorkspace.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.loadInvite.mock.invocationCallOrder[0],
    )
    expect(mocks.loadWorkspace.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.loadSettings.mock.invocationCallOrder[0],
    )
    expect(mocks.loadWorkspace.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.loadPricingTable.mock.invocationCallOrder[0],
    )
    expect(mocks.loadWorkspace.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.loadAssets.mock.invocationCallOrder[0],
    )
    expect(mocks.loadWorkspace.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.loadAssetWorkflow.mock.invocationCallOrder[0],
    )
  })

  it('opens a file workflow only after the linked workflow has opened', async () => {
    let openLinkedWorkflow = (_outcome: 'absent') => {}
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockImplementation(
      () =>
        new Promise((resolve) => {
          openLinkedWorkflow = resolve
        }),
    )
    const { runUrlActionLoaders } = useUrlActionLoaders()
    const run = runUrlActionLoaders()

    await vi.waitFor(() =>
      expect(workflowLinkUrlLoader.openWorkflowLinkFromUrl).toHaveBeenCalled(),
    )
    expect(mocks.loadAssetWorkflow).not.toHaveBeenCalled()

    openLinkedWorkflow('absent')
    await run

    expect(mocks.loadAssetWorkflow).toHaveBeenCalledOnce()
  })

  // With ?deployment the deployment link owns ?workspace too: the workspace
  // loader alone would strip ?workspace and switch, and the boot after that
  // reload would find a link with no workspace in it.
  it('reads a deployment link before the workspace link', async () => {
    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(mocks.loadDeployment.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.loadWorkspace.mock.invocationCallOrder[0],
    )
  })

  // The deployment link keeps both params across its own workspace switch,
  // so the boot after the reload can pick; nothing may strip them first.
  it('stops before every other step, the sweep included, when the deployment link reloads', async () => {
    await router.replace({
      path: '/',
      query: { workspace: 'w-2', deployment: 'dep-1', workflows: 'build' },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOWS,
      { workflows: 'build' },
      ['workflows'],
    )
    mocks.loadDeployment.mockResolvedValueOnce(true)

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(mocks.loadWorkspace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workspace: 'w-2',
      deployment: 'dep-1',
      workflows: 'build',
    })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.WORKFLOWS, 'workflows'),
    ).toBe('build')
  })

  it('clears a workflows folder a deployment link left when it did not reload', async () => {
    await router.replace({
      path: '/',
      query: { deployment: 'dep-1', workflows: 'build', workflow: 'keep-me' },
    })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({ workflow: 'keep-me' })
  })

  it('clears a workflows folder stash a deployment link left when it did not reload', async () => {
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOWS,
      { workflows: 'build' },
      ['workflows'],
    )

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.WORKFLOWS, 'workflows'),
    ).toBeUndefined()
  })

  it.for(['deployment', 'workspace'] as const)(
    'preserves the workflow-id link across a %s reload without opening it',
    async (kind) => {
      await router.replace({
        query: { workflowId: 'workflow-id', workflows: 'ignored' },
      })
      capturePreservedQuery(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        { workflowId: 'workflow-id' },
        ['workflowId'],
      )
      const loader =
        kind === 'deployment' ? mocks.loadDeployment : mocks.loadWorkspace
      loader.mockResolvedValueOnce(true)

      await useUrlActionLoaders().runUrlActionLoaders()

      expect(
        workflowLinkUrlLoader.openWorkflowLinkFromUrl,
      ).not.toHaveBeenCalled()
      expect(router.currentRoute.value.query.workflowId).toBe('workflow-id')
      expect(
        getPreservedQueryParam(
          PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
          'workflowId',
        ),
      ).toBe('workflow-id')
    },
  )

  it('preserves the workflow URL and stash while a deployment can retry', async () => {
    const query = {
      workspace: 'workspace-b',
      deployment: 'dep-1',
      workflowId: 'workflow-id',
      workflows: 'build',
    }
    await router.replace({ query })
    capturePreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID, query, [
      'workflowId',
    ])
    capturePreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOWS, query, [
      'workflows',
    ])
    workflowLinkUrlLoader.isLinkSettled.mockReturnValue(true)
    mocks.loadDeployment.mockImplementationOnce(async () => {
      mocks.hasRetryableDeploymentLink.mockReturnValue(true)
      return false
    })

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(workflowLinkUrlLoader.openWorkflowLinkFromUrl).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual(query)
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('workflow-id')
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.WORKFLOWS, 'workflows'),
    ).toBe('build')
  })

  it('leaves replacement billing links alone while a deployment lookup settles', async () => {
    await router.replace({
      query: { workspace: 'workspace-b', deployment: 'dep-1' },
    })
    const replacement = {
      workspace: 'workspace-other',
      deployment: 'dep-2',
      topup: '1',
    }
    mocks.loadDeployment.mockImplementationOnce(
      async (isCurrent?: () => boolean) => {
        await router.replace({ query: replacement })
        expect(isCurrent?.()).toBe(false)
        return false
      },
    )

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(mocks.loadTopUp).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual(replacement)
  })

  it('preserves a replacement top-up while the deployment lookup is pending', async () => {
    const destination = { workspace: 'workspace-a', deployment: 'dep-1' }
    await router.replace({ query: { ...destination, pricing: '1' } })
    const replacement = { ...destination, topup: '1' }
    mocks.loadDeployment.mockImplementationOnce(async () => {
      await router.replace({ query: replacement })
      return false
    })

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(mocks.loadTopUp).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual(replacement)
  })

  it('preserves a replacement invite while the original invite settles', async () => {
    await router.replace({ query: { invite: 'original' } })
    mocks.loadInvite.mockImplementationOnce(async () => {
      await router.replace({ query: { invite: 'replacement' } })
    })

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(router.currentRoute.value.query.invite).toBe('replacement')
  })

  it('finishes the workflow-id link after navigation and clears the URL and stash', async () => {
    await router.replace({ query: { workflowId: 'workflow-id', keep: 'yes' } })
    workflowLinkUrlLoader.isLinkSettled.mockReturnValue(true)
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: 'workflow-id' },
      ['workflowId'],
    )

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(
      workflowLinkUrlLoader.openWorkflowLinkFromUrl,
    ).toHaveBeenCalledExactlyOnceWith(true)
    expect(
      workflowLinkUrlLoader.openWorkflowLinkFromUrl.mock.invocationCallOrder[0],
    ).toBeGreaterThan(mocks.loadProjectWorkflow.mock.invocationCallOrder[0])
    expect(
      mocks.loadProjectWorkflow.mock.invocationCallOrder[0],
    ).toBeGreaterThan(mocks.loadWorkspace.mock.invocationCallOrder[0])
    expect(router.currentRoute.value.query).toEqual({ keep: 'yes' })
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBeUndefined()
  })

  it('leaves a workflow-id link the browser navigated to after the settled one', async () => {
    await router.replace({ query: { workflowId: 'workflow-a', keep: 'yes' } })
    workflowLinkUrlLoader.isLinkSettled.mockImplementation(
      (workflowId) => workflowId === 'workflow-a',
    )
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockImplementation(
      async () => {
        await router.replace({
          query: { workflowId: 'workflow-b', keep: 'yes' },
        })
        capturePreservedQuery(
          PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
          { workflowId: 'workflow-b' },
          ['workflowId'],
        )
        return 'opened'
      },
    )

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({
      workflowId: 'workflow-b',
      keep: 'yes',
    })
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('workflow-b')
  })

  it('runs the later loaders and clears their params while a workflow-id link is pending', async () => {
    await router.replace({
      query: { workflowId: 'workflow-id', invite: 'inv-1', settings: 'x' },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: 'workflow-id' },
      ['workflowId'],
    )
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValue('pending')

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(mocks.loadInvite).toHaveBeenCalledOnce()
    expect(mocks.loadSettings).toHaveBeenCalledOnce()
    expect(mocks.loadLocalHandoff).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: 'workflow-id',
    })
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('workflow-id')
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
  })

  it('clears the other params but leaves a newer workflow-id link and its stash', async () => {
    await router.replace({ query: { workflowId: 'workflow-a', topup: '1' } })
    workflowLinkUrlLoader.isLinkSettled.mockImplementation(
      (workflowId) => workflowId === 'workflow-a',
    )
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockImplementation(
      async () => {
        await router.replace({
          query: { workflowId: 'workflow-b', topup: '1' },
        })
        capturePreservedQuery(
          PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
          { workflowId: 'workflow-b' },
          ['workflowId'],
        )
        return 'opened'
      },
    )

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(mocks.loadTopUp).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: 'workflow-b',
    })
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('workflow-b')
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
  })

  it('skips the later loaders and lets a newer workflow-id link held in a navigation guard land', async () => {
    await router.replace({ query: { workflowId: 'workflow-a', topup: '1' } })
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValue('opened')
    workflowLinkUrlLoader.isLinkSettled.mockImplementation(
      (workflowId) => workflowId === 'workflow-a',
    )
    workflowLinkUrlLoader.hasLinkInFlight.mockReturnValue(true)
    let releaseGuard: () => void = () => {}
    const removeGuard = router.beforeEach(() => {
      removeGuard()
      return new Promise<void>((resolve) => {
        releaseGuard = resolve
      })
    })
    const newerLink = router.push({ query: { workflowId: 'workflow-b' } })

    await useUrlActionLoaders().runUrlActionLoaders()
    releaseGuard()
    await newerLink

    expect(mocks.loadTopUp).not.toHaveBeenCalled()
    expect(mocks.loadSettings).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: 'workflow-b',
    })
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
  })

  it('retains a deferred workflow-id URL and stash after identity changes', async () => {
    await router.replace({
      query: { workflowId: 'workflow-id', workflows: 'ignored' },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: 'workflow-id' },
      ['workflowId'],
    )
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValue('pending')

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(router.currentRoute.value.query.workflowId).toBe('workflow-id')
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('workflow-id')
  })

  it('clears a deployment param no loader acted on', async () => {
    await router.replace({
      path: '/',
      query: { deployment: 'dep-1', workflow: 'keep-me' },
    })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({ workflow: 'keep-me' })
  })

  it('isolates a workspace-loader failure so it does not abort the boot chain', async () => {
    mocks.loadWorkspace.mockRejectedValueOnce(new Error('boom'))

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await expect(runUrlActionLoaders()).resolves.toBeUndefined()

    expect(mocks.loadInvite).toHaveBeenCalledOnce()
    expect(mocks.loadSettings).toHaveBeenCalledOnce()
  })

  it('stops the loop when the workspace loader reports a reload in flight', async () => {
    mocks.loadWorkspace.mockResolvedValueOnce(true)

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await expect(runUrlActionLoaders()).resolves.toBe(true)

    expect(mocks.loadInvite).not.toHaveBeenCalled()
    expect(mocks.loadProjectWorkflow).not.toHaveBeenCalled()
    expect(mocks.loadCreateWorkspace).not.toHaveBeenCalled()
    expect(mocks.loadPricingTable).not.toHaveBeenCalled()
    expect(mocks.loadTopUp).not.toHaveBeenCalled()
    expect(mocks.loadSettings).not.toHaveBeenCalled()
    expect(mocks.loadAssets).not.toHaveBeenCalled()
  })

  // A successful switch reloads the page, so the sweep step must never run
  // on this path either — it would otherwise strip whatever the reload
  // needs to re-read once the new page loads.
  it('does not run the param sweep when a switch reload is in flight', async () => {
    await router.replace({ path: '/', query: { workspace: 'w-1' } })
    mocks.loadWorkspace.mockResolvedValueOnce(true)

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(router.currentRoute.value.query).toEqual({ workspace: 'w-1' })
  })

  it('skips checkout recovery when a switch reload is in flight', async () => {
    mocks.loadWorkspace.mockResolvedValueOnce(true)

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).not.toHaveBeenCalled()
  })

  it('recovers an interrupted checkout after every URL loader has run', async () => {
    const { runUrlActionLoaders } = useUrlActionLoaders()
    await runUrlActionLoaders()

    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
    expect(
      vi.mocked(useSubscriptionDialog().resumePendingPricingFlow).mock
        .invocationCallOrder[0],
    ).toBeGreaterThan(mocks.loadAssets.mock.invocationCallOrder[0])
  })

  it('resolves without waiting for checkout recovery to settle', async () => {
    vi.mocked(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).mockImplementationOnce(() => new Promise<undefined>(() => {}))

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await expect(runUrlActionLoaders()).resolves.toBeUndefined()

    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
  })

  it('reports a checkout-recovery failure instead of rejecting unhandled', async () => {
    const failure = new Error('boom')
    vi.mocked(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).mockRejectedValueOnce(failure)

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await expect(runUrlActionLoaders()).resolves.toBeUndefined()

    expect(mocks.loadAssets).toHaveBeenCalledOnce()
    await vi.waitFor(() => {
      expect(mocks.reportError).toHaveBeenCalledWith(failure, {
        surface: 'platform',
        errorType: 'billing_pending_checkout_resume_failure',
      })
    })
  })

  it('isolates a pricing-loader failure so it does not abort the boot chain', async () => {
    mocks.loadPricingTable.mockRejectedValueOnce(new Error('boom'))

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await expect(runUrlActionLoaders()).resolves.toBeUndefined()

    expect(mocks.loadInvite).toHaveBeenCalledOnce()
    expect(mocks.loadCreateWorkspace).toHaveBeenCalledOnce()
    expect(mocks.loadTopUp).toHaveBeenCalledOnce()
    expect(mocks.loadAssets).toHaveBeenCalledOnce()
  })

  it('isolates a top-up-loader failure so it does not abort the boot chain', async () => {
    mocks.loadTopUp.mockRejectedValueOnce(new Error('boom'))

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await expect(runUrlActionLoaders()).resolves.toBeUndefined()

    expect(mocks.loadPricingTable).toHaveBeenCalledOnce()
    expect(mocks.loadSettings).toHaveBeenCalledOnce()
    expect(mocks.loadAssets).toHaveBeenCalledOnce()
  })

  it('isolates a settings-loader failure so it does not abort the boot chain', async () => {
    mocks.loadSettings.mockImplementationOnce(() => {
      throw new Error('boom')
    })

    const { runUrlActionLoaders } = useUrlActionLoaders()
    await expect(runUrlActionLoaders()).resolves.toBeUndefined()

    expect(mocks.loadAssets).toHaveBeenCalledOnce()
    expect(
      useSubscriptionDialog().resumePendingPricingFlow,
    ).toHaveBeenCalledOnce()
  })

  describe('payment links that name a workspace', () => {
    it.for([
      {
        name: 'no workspace',
        query: { topup: '1', pricing: '1' },
        refused: false,
      },
      {
        name: 'the active workspace',
        query: { topup: '1', pricing: '1', workspace: 'workspace-b' },
        refused: false,
      },
      {
        name: 'a workspace the viewer could not switch to',
        query: { topup: '1', pricing: '1', workspace: 'workspace-a' },
        refused: true,
      },
      {
        name: 'an invalid workspace',
        query: { topup: '1', pricing: '1', workspace: '' },
        refused: true,
      },
    ])(
      'passes workspaceLinkRefused $refused for $name',
      async ({ query, refused }) => {
        await router.replace({ query })
        mocks.loadWorkspace.mockImplementationOnce(async () => {
          await stripFromUrl('workspace')
          return false
        })

        await useUrlActionLoaders().runUrlActionLoaders()

        expectPaymentLoadersCalledWith(refused)
      },
    )

    it.for([
      {
        name: 'a workspace the viewer could not switch to',
        workspace: 'workspace-a',
        refused: true,
      },
      {
        name: 'the active workspace',
        workspace: 'workspace-b',
        refused: false,
      },
    ])(
      'passes workspaceLinkRefused $refused to a Plan & Credits link for $name',
      async ({ workspace, refused }) => {
        await router.replace({
          query: { settings: 'plan-credits', workspace },
        })
        mocks.loadWorkspace.mockImplementationOnce(async () => {
          await stripFromUrl('workspace')
          return false
        })

        await useUrlActionLoaders().runUrlActionLoaders()

        expect(mocks.loadSettings).toHaveBeenCalledExactlyOnceWith({
          workspaceLinkRefused: refused,
        })
      },
    )

    it('refuses a Plan & Credits link restored after sign-in when the switch was refused', async () => {
      capturePreservedQuery(
        PRESERVED_QUERY_NAMESPACES.WORKSPACE,
        { workspace: 'workspace-a' },
        ['workspace'],
      )
      capturePreservedQuery(
        PRESERVED_QUERY_NAMESPACES.SETTINGS,
        { settings: 'plan-credits' },
        ['settings'],
      )
      onTestFinished(() => {
        clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE)
        clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.SETTINGS)
      })

      await useUrlActionLoaders().runUrlActionLoaders()

      expect(mocks.loadSettings).toHaveBeenCalledExactlyOnceWith({
        workspaceLinkRefused: true,
      })
    })

    it.for([
      {
        name: 'an empty workspace',
        link: '/?settings=plan-credits&workspace=',
        refused: true,
      },
      { name: 'no workspace', link: '/?settings=plan-credits', refused: false },
    ])(
      'passes workspaceLinkRefused $refused for $name after a query-dropping sign-in redirect',
      async ({ link, refused }) => {
        const trackedRouter = createRouter({
          history: createMemoryHistory(),
          routes: [
            { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
          ],
        })
        installPreservedQueryTracker(trackedRouter, PRESERVED_QUERY_DEFINITIONS)
        vi.mocked(useRouter).mockReturnValue(trackedRouter)
        onTestFinished(() => {
          clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE)
          clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.SETTINGS)
        })
        await trackedRouter.push(link)
        await trackedRouter.push('/cloud/login')
        await trackedRouter.push('/')

        await useUrlActionLoaders().runUrlActionLoaders()

        expect(mocks.loadSettings).toHaveBeenCalledExactlyOnceWith({
          workspaceLinkRefused: refused,
        })
      },
    )

    it('refuses payment when a deployment link consumed the workspace target', async () => {
      await router.replace({
        query: {
          workspace: 'workspace-a',
          deployment: 'standard',
          topup: '1',
          pricing: '1',
        },
      })
      mocks.loadDeployment.mockImplementationOnce(async () => {
        await stripFromUrl('workspace', 'deployment')
        return false
      })

      await useUrlActionLoaders().runUrlActionLoaders()

      expect(mocks.loadWorkspace).toHaveBeenCalledOnce()
      expectPaymentLoadersCalledWith(true)
    })

    it.for([
      { landedOn: 'workspace-a', refused: false },
      { landedOn: 'workspace-b', refused: true },
    ])(
      'after a switch reload landing on $landedOn, passes workspaceLinkRefused $refused',
      async ({ landedOn, refused }) => {
        await router.replace({
          query: { workspace: 'workspace-a', topup: '1', pricing: '1' },
        })
        mocks.loadWorkspace.mockImplementationOnce(async () => {
          await stripFromUrl('workspace')
          return true
        })
        await useUrlActionLoaders().runUrlActionLoaders()
        expect(mocks.loadTopUp).not.toHaveBeenCalled()

        setActiveWorkspace(landedOn)
        await useUrlActionLoaders().runUrlActionLoaders()

        expectPaymentLoadersCalledWith(refused)
      },
    )

    it('does not use an abandoned workspace for pricing on the restored entry', async () => {
      const previousState: unknown = window.history.state
      onTestFinished(() => window.history.replaceState(previousState, ''))
      window.history.replaceState({ position: 2 }, '')
      await router.replace('/?workspace=workspace-a&pricing=1')
      let finishTarget!: () => void
      const target = new Promise<void>((resolve) => {
        finishTarget = resolve
      })
      mocks.loadWorkspace.mockImplementationOnce(async () => {
        await target
        return false
      })
      const oldRun = useUrlActionLoaders().runUrlActionLoaders()
      await vi.waitFor(() => expect(mocks.loadWorkspace).toHaveBeenCalledOnce())

      window.history.replaceState({ position: 1 }, '')
      await router.replace('/?pricing=1')
      finishTarget()
      await oldRun
      await useUrlActionLoaders().runUrlActionLoaders()

      expectPaymentLoadersCalledWith(false)
    })

    it('forgets the remembered workspace once the payment links are handled', async () => {
      await router.replace({
        query: { workspace: 'workspace-a', topup: '1', pricing: '1' },
      })
      await useUrlActionLoaders().runUrlActionLoaders()
      mocks.loadTopUp.mockClear()
      mocks.loadPricingTable.mockClear()
      mocks.loadSettings.mockClear()

      await router.replace({ query: { topup: '1', pricing: '1' } })
      await useUrlActionLoaders().runUrlActionLoaders()

      expectPaymentLoadersCalledWith(false)
    })
  })

  it('skips the default workflow-id loader and sweeps project and workflowId when the project loader handled the link', async () => {
    await router.replace({
      query: { project: 'proj-studio', workflowId: 'wf-1', keep: 'yes' },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: 'wf-1' },
      ['workflowId'],
    )
    mocks.loadProjectWorkflow.mockResolvedValueOnce('handled')

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(workflowLinkUrlLoader.openWorkflowLinkFromUrl).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({ keep: 'yes' })
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBeUndefined()
  })

  it('opens and preserves a replacement workflowId that arrives while the project loader handles an earlier link', async () => {
    await router.replace({
      query: { project: 'proj-studio', workflowId: 'wf-1', keep: 'yes' },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: 'wf-1' },
      ['workflowId'],
    )
    mocks.loadProjectWorkflow.mockImplementationOnce(async () => {
      await router.replace({
        query: { workflowId: 'wf-2', keep: 'yes' },
      })
      capturePreservedQuery(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        { workflowId: 'wf-2' },
        ['workflowId'],
      )
      return 'superseded'
    })
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValueOnce(
      'pending',
    )

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(
      workflowLinkUrlLoader.openWorkflowLinkFromUrl,
    ).toHaveBeenCalledExactlyOnceWith(true)
    expect(router.currentRoute.value.query).toEqual({
      workflowId: 'wf-2',
      keep: 'yes',
    })
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('wf-2')
  })

  it('re-runs the project loader for a replacement project link without calling the legacy workflowId loader', async () => {
    await router.replace({
      query: { project: 'proj-a', workflowId: 'wf-x', keep: 'yes' },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      { project: 'proj-a', workflowId: 'wf-x' },
      ['project', 'workflowId'],
    )
    const seenQueries: Array<Record<string, unknown>> = []
    mocks.loadProjectWorkflow
      .mockImplementationOnce(async () => {
        seenQueries.push({ ...router.currentRoute.value.query })
        await router.replace({
          query: { project: 'proj-b', workflowId: 'wf-y', keep: 'yes' },
        })
        capturePreservedQuery(
          PRESERVED_QUERY_NAMESPACES.PROJECT,
          { project: 'proj-b', workflowId: 'wf-y' },
          ['project', 'workflowId'],
        )
        return 'superseded'
      })
      .mockImplementationOnce(async () => {
        seenQueries.push({ ...router.currentRoute.value.query })
        return 'handled'
      })

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(mocks.loadProjectWorkflow).toHaveBeenCalledTimes(2)
    expect(seenQueries).toEqual([
      { project: 'proj-a', workflowId: 'wf-x', keep: 'yes' },
      { project: 'proj-b', workflowId: 'wf-y', keep: 'yes' },
    ])
    expect(workflowLinkUrlLoader.openWorkflowLinkFromUrl).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({ keep: 'yes' })
  })

  it('does not sweep or fall back to the legacy loader when an unhandled replacement project link remains', async () => {
    await router.replace({
      query: { project: 'proj-1', workflowId: 'wf-1', keep: 'yes' },
    })
    let step = 1
    mocks.loadProjectWorkflow.mockImplementation(async () => {
      step++
      await router.replace({
        query: {
          project: `proj-${step}`,
          workflowId: `wf-${step}`,
          keep: 'yes',
        },
      })
      return 'superseded'
    })

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(mocks.loadProjectWorkflow).toHaveBeenCalledTimes(3)
    expect(workflowLinkUrlLoader.openWorkflowLinkFromUrl).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      project: 'proj-4',
      workflowId: 'wf-4',
      keep: 'yes',
    })
  })

  it('opens a bare replacement workflowId with the same id via the ordinary loader when the project link was superseded', async () => {
    await router.replace({
      query: { project: 'proj-studio', workflowId: 'wf-u', keep: 'yes' },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: 'wf-u' },
      ['workflowId'],
    )
    mocks.loadProjectWorkflow.mockImplementationOnce(async () => {
      await router.replace({
        query: { workflowId: 'wf-u', keep: 'yes' },
      })
      return 'superseded'
    })
    workflowLinkUrlLoader.openWorkflowLinkFromUrl.mockResolvedValueOnce(
      'pending',
    )

    await useUrlActionLoaders().runUrlActionLoaders()

    expect(
      workflowLinkUrlLoader.openWorkflowLinkFromUrl,
    ).toHaveBeenCalledExactlyOnceWith(true)
    expect(router.currentRoute.value.query).toEqual({
      workflowId: 'wf-u',
      keep: 'yes',
    })
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('wf-u')
  })
})
