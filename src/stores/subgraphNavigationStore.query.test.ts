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
  markWorkspaceRunEntryConsumed,
} from '@/platform/telemetry/workspaceRunEntry'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'

vi.mock(import('@/scripts/app'))

async function setupNavigation(query: string, history = createMemoryHistory()) {
  const router = createRouter({
    history,
    routes: [{ path: '/', component: {} }],
  })
  onTestFinished(() => router.options.history.destroy())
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
    { name: 'pending', consume: () => {}, expectedPending: true },
    {
      name: 'settled',
      consume: () => markWorkspaceRunEntryConsumed(window.history),
      expectedPending: false,
    },
  ])(
    'keeps a $name Workspace launch after a graph switch and reload',
    async ({ consume, expectedPending }) => {
      const originalUrl = window.location.href
      const originalState = window.history.state
      onTestFinished(() =>
        window.history.replaceState(originalState, '', originalUrl),
      )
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
