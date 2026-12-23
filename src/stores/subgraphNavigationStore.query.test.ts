import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createApp } from 'vue'
import { createMemoryHistory, createRouter, createWebHistory } from 'vue-router'

import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useAssetsUrlLoader } from '@/platform/assets/composables/useAssetsUrlLoader'
import { PRESERVED_QUERY_DEFINITIONS } from '@/platform/navigation/preservedQueryDefinitions'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { installPreservedQueryTracker } from '@/platform/navigation/preservedQueryTracker'
import {
  createWorkspaceRunEntry,
  installWorkspaceRunEntryHistory,
  markWorkspaceRunEntryConsumed,
} from '@/platform/telemetry/workspaceRunEntry'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'

vi.mock(import('@/scripts/app'))

async function setupNavigation(query: string, history = createMemoryHistory()) {
  const originalUrl = window.location.href
  const originalState = window.history.state
  onTestFinished(() =>
    window.history.replaceState(originalState, '', originalUrl),
  )
  const router = createRouter({
    history,
    routes: [{ path: '/', component: {} }],
  })
  onTestFinished(() => router.options.history.destroy())
  installWorkspaceRunEntryHistory(router, window.history)
  installPreservedQueryTracker(router, PRESERVED_QUERY_DEFINITIONS)
  clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.ASSETS)
  onTestFinished(() => clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.ASSETS))
  await router.push(`/?${query}#${app.rootGraph.id}`)
  const vueApp = createApp({})
  vueApp.use(router)
  useCanvasStore().canvas = app.canvas
  const navigation = vueApp.runWithContext(useSubgraphNavigationStore)
  const assets = vueApp.runWithContext(useAssetsUrlLoader)
  const subgraph = app.rootGraph.createSubgraph(createTestSubgraphData())
  return { router, navigation, assets, subgraph }
}

describe('graph navigation queries', () => {
  it.for([
    {
      activeWorkspaceId: 'team',
      activeDeploymentId: 'linked',
      loadedTemplateId: 'image',
      expected: { workspace_target: 'workspace_web', product_version: '1.2.3' },
    },
    {
      activeWorkspaceId: 'other',
      activeDeploymentId: 'linked',
      loadedTemplateId: 'image',
      expected: undefined,
    },
    {
      activeWorkspaceId: 'team',
      activeDeploymentId: 'other',
      loadedTemplateId: 'image',
      expected: undefined,
    },
    {
      activeWorkspaceId: 'team',
      activeDeploymentId: 'linked',
      loadedTemplateId: 'other',
      expected: undefined,
    },
  ])(
    'preserves pending launch constraints across graph navigation: $activeWorkspaceId/$activeDeploymentId/$loadedTemplateId',
    async ({ expected, ...context }) => {
      const { router, navigation, subgraph } = await setupNavigation(
        'utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&workspace=team&deployment=linked&template=image&workspace_shell_ui_version=1.2.3',
        createWebHistory(),
      )
      createWorkspaceRunEntry().capture(
        new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
        window.history,
      )
      await expect(navigation.navigateToGraph(subgraph)).resolves.toBe(true)
      const reloaded = createWorkspaceRunEntry()
      reloaded.capture(
        new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
        window.history,
      )
      reloaded.bind({
        workflowId: 'workflow',
        graph: app.rootGraph,
        graphGeneration: 0,
        deploymentConfirmed: true,
        ...context,
      })
      expect(reloaded.forRun('workflow', app.rootGraph)).toEqual(expected)
    },
  )

  it.for(['workspace', 'deployment', 'template'])(
    'keeps a rejected repeated %s launch rejected after graph navigation',
    async (target) => {
      const { router, navigation, subgraph } = await setupNavigation(
        `utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&${target}=one&${target}=two`,
        createWebHistory(),
      )
      createWorkspaceRunEntry().capture(
        new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
        window.history,
      )
      await expect(navigation.navigateToGraph(subgraph)).resolves.toBe(true)
      const reloaded = createWorkspaceRunEntry()
      reloaded.capture(
        new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
        window.history,
      )
      expect(reloaded.isPending).toBe(false)
    },
  )

  it('keeps consumption that occurs while graph navigation awaits a guard', async () => {
    const { router, navigation, subgraph } = await setupNavigation(
      'utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace',
      createWebHistory(),
    )
    let resumeGuard: (() => void) | undefined
    let guardStarted: (() => void) | undefined
    const guarded = new Promise<void>((resolve) => {
      guardStarted = resolve
    })
    const resumed = new Promise<void>((resolve) => {
      resumeGuard = resolve
    })
    router.beforeEach(async () => {
      guardStarted?.()
      await resumed
    })
    const navigationResult = navigation.navigateToGraph(subgraph)
    await guarded
    try {
      markWorkspaceRunEntryConsumed(window.history)
    } finally {
      resumeGuard?.()
    }
    await expect(navigationResult).resolves.toBe(true)
    const reloaded = createWorkspaceRunEntry()
    reloaded.capture(
      new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
      window.history,
    )
    expect(reloaded.isPending).toBe(false)
  })

  it.for([
    { name: 'pending', consume: () => {}, expectedPending: true },
    {
      name: 'settled',
      consume: () => markWorkspaceRunEntryConsumed(window.history),
      expectedPending: false,
    },
  ])(
    'keeps a $name Workspace launch after a graph switch and reload',
    async ({ consume, expectedPending }) => {
      const { router, navigation, subgraph } = await setupNavigation(
        'utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace',
        createWebHistory(),
      )
      consume()

      await expect(navigation.navigateToGraph(subgraph)).resolves.toBe(true)

      const reloaded = createWorkspaceRunEntry()
      reloaded.capture(
        new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
        window.history,
      )
      expect(reloaded.isPending).toBe(expectedPending)
    },
  )

  it('preserves unrelated queries through graph switches and history without replaying consumed actions', async () => {
    const { router, navigation, assets, subgraph } = await setupNavigation(
      'assets=1&utm_campaign=graph_link&filter=one&filter=two&flag',
    )
    await assets.loadAssetsFromUrl()
    const rootHash = `#${app.rootGraph.id}`

    await expect(navigation.navigateToGraph(subgraph)).resolves.toBe(true)
    expect(router.currentRoute.value.query).toEqual({
      utm_campaign: 'graph_link',
      filter: ['one', 'two'],
      flag: null,
    })
    expect(router.currentRoute.value.hash).toBe(`#${subgraph.id}`)

    router.back()
    await vi.waitFor(() =>
      expect(router.currentRoute.value.hash).toBe(rootHash),
    )
    expect(app.canvas.graph).toBe(app.rootGraph)
    expect(router.currentRoute.value.query).toEqual({
      utm_campaign: 'graph_link',
      filter: ['one', 'two'],
      flag: null,
    })

    router.forward()
    await vi.waitFor(() =>
      expect(router.currentRoute.value.hash).toBe(`#${subgraph.id}`),
    )
    expect(app.canvas.graph).toBe(subgraph)
    expect(router.currentRoute.value.query).toEqual({
      utm_campaign: 'graph_link',
      filter: ['one', 'two'],
      flag: null,
    })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.ASSETS, 'assets'),
    ).toBeUndefined()
  })

  it('does not restore consumed actions when graph navigation overtakes their cleanup', async () => {
    const { router, navigation, assets, subgraph } = await setupNavigation(
      'assets=1&utm_campaign=graph_link&payment_intent_client_secret=secret&workspace_shell_ui_version=1.2.3',
    )
    let markCleanupStarted: (() => void) | undefined
    let resumeCleanup: (() => void) | undefined
    const cleanupStarted = new Promise<void>((resolve) => {
      markCleanupStarted = resolve
    })
    const cleanupResumed = new Promise<void>((resolve) => {
      resumeCleanup = resolve
    })
    const stopCleanupGuard = router.beforeEach(async (to, from) => {
      if ('assets' in from.query && !('assets' in to.query)) {
        stopCleanupGuard()
        markCleanupStarted?.()
        await cleanupResumed
      }
    })

    const cleanup = assets.loadAssetsFromUrl()
    await cleanupStarted
    try {
      await expect(navigation.navigateToGraph(subgraph)).resolves.toBe(true)
    } finally {
      resumeCleanup?.()
      await cleanup
    }

    expect(router.currentRoute.value.query).toEqual({
      utm_campaign: 'graph_link',
    })
    expect(router.currentRoute.value.hash).toBe(`#${subgraph.id}`)
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.ASSETS, 'assets'),
    ).toBeUndefined()
  })
})
