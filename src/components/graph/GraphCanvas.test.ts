import { UnauthorizedError } from '@comfyorg/api-client/ComfyApi'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { DEFAULT_THEME_PRESET } from '@comfyorg/theme-core/builtInThemePresets'
import { cleanup, fireEvent, render, screen } from '@testing-library/vue'
import type { RenderOptions } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import type { Toast } from '@/components/ui/toast/toastStore'
import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { IS_CONTROL_WIDGET } from '@/core/graph/widgets/controlWidgetMarker'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useBootstrapStore } from '@/platform/bootstrap/bootstrapStore'
import { bootstrapTracer } from '@/platform/bootstrap/bootstrapTracer'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { loadExtensions } from '@/platform/extensions/services/extensionLoader'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  createWorkspaceRunEntry,
  workspaceRunEntry,
} from '@/platform/telemetry/workspaceRunEntry'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useReleaseStore } from '@/platform/updates/common/releaseStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import {
  DEPLOYMENT_LISTING_BACKSTOP_MS,
  DEPLOYMENT_LISTING_NO_HINT_WAIT_MS,
} from '@/platform/workspace/api/deploymentListingTimeouts'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import {
  hasDeploymentLink,
  readDeploymentHint,
} from '@/platform/workspace/deploymentHint'
import {
  forgetDeploymentSwitchProject,
  writeDeploymentSwitchProject,
} from '@/platform/workspace/deploymentSwitchProject'
import {
  BOOT_PROJECT_WAIT_MS,
  useProjectsStore,
} from '@/platform/workspace/projects/projectsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'

import GraphCanvas from './GraphCanvas.vue'
const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'localhost' as const,
  isDesktop: false,
  isNightly: false,
  get isCloud() {
    return distribution.isCloud
  },
}))
const agentDocked = { value: true }
vi.mock<unknown>(
  import('@/workbench/extensions/agent/composables/useAgentDockMount'),
  async () => {
    const { computed, defineComponent, h } = await import('vue')
    return {
      useAgentDockMount: () => ({
        docked: computed(() => agentDocked.value),
        DockedAgentPanel: defineComponent({
          name: 'DockedAgentPanel',
          setup: () => () => h('div'),
        }),
      }),
    }
  },
)

vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/cloud/signedOutPreview/signedOutPreview'), {
  spy: true,
})

vi.mock(import('@/platform/workspace/deploymentHint'), () => ({
  readDeploymentHint: vi.fn<typeof readDeploymentHint>(() => 'deployment'),
  hasDeploymentLink: vi.fn(() => false),
  setDeploymentHint: vi.fn(),
}))

/**
 * GraphCanvas is the only place the first-run tour is wired into startup: it
 * feeds the startup outcome to `handleStartupOutcome`, and the URL workflow
 * results to `handleUrlWorkflow`. Both composables are unit-tested on their
 * own; this file covers the seam, so deleting either call from the startup
 * sequence fails a test instead of silently disconnecting the feature. It also
 * pins the order the deep-link loaders depend on: dialogs they open must land
 * on top of the overlays `handleStartupOutcome` establishes.
 */
const mocks = vi.hoisted(() => ({
  handleStartupOutcome: vi.fn(),
  handleUrlWorkflow: vi.fn(),
  initializeWorkflow: vi.fn(),
  loadTemplateFromUrlIfPresent: vi.fn(),
  clearTemplateUrlIntent: vi.fn(),
  loadSharedWorkflowFromUrlIfPresent: vi.fn(),
  runUrlActionLoaders: vi.fn(),
  runEarlyUrlActionTargets: vi.fn(),
  hasRetryableDeploymentLink: vi.fn(),
  clearLinkedTemplateRetry: vi.fn(async () => {}),
  isLinkedTemplateRouteCurrent: vi.fn(() => true),
  hasNewerWorkflowLink: vi.fn(),
  loadCustomThemePresets: vi.fn(async () => {}),
  setDirty: vi.fn(),
}))

vi.mock<unknown>(
  import('@/renderer/extensions/firstRunTour/gettingStarted/firstRunEntry'),
  () => ({
    useFirstRunEntry: () => ({
      gettingStartedVisible: { value: false },
      handleStartupOutcome: mocks.handleStartupOutcome,
      handleUrlWorkflow: mocks.handleUrlWorkflow,
      dismissGettingStarted: vi.fn(),
    }),
  }),
)

vi.mock(
  import('@/platform/workflow/persistence/composables/useWorkflowPersistenceV2'),
  () => ({
    useWorkflowPersistenceV2: () => ({
      initializeWorkflow: mocks.initializeWorkflow,
      restoreWorkflowTabsState: vi.fn(),
      loadTemplateFromUrlIfPresent: mocks.loadTemplateFromUrlIfPresent,
      clearTemplateUrlIntent: mocks.clearTemplateUrlIntent,
      loadSharedWorkflowFromUrlIfPresent:
        mocks.loadSharedWorkflowFromUrlIfPresent,
    }),
  }),
)

vi.mock<unknown>(import('@/scripts/app'), async () => {
  const { shallowRef } = await import('vue')
  const canvas = {
    render_canvas_border: false,
    graph: null,
    onSelectionChange: null,
    setDirty: mocks.setDirty,
    canvas: document.createElement('canvas'),
  }
  const rootGraphInternal = shallowRef<LGraph>()
  return {
    app: {
      vueAppReady: false,
      canvas,
      get graph(): LGraph {
        return rootGraphInternal.value!
      },
      get rootGraph(): LGraph {
        return rootGraphInternal.value!
      },
      get rootGraphOrUndefined(): LGraph | undefined {
        return rootGraphInternal.value
      },
      get isGraphReady(): boolean {
        return !!rootGraphInternal.value
      },
      set rootGraph(graph: LGraph | undefined) {
        rootGraphInternal.value = graph
      },
      nodeOutputs: {},
      nodePreviewImages: {},
      ui: { settings: { dispatchChange: vi.fn() } },
      setup: vi.fn(),
      disposeCanvasResize: vi.fn(),
      loadGraphData: vi.fn(),
    },
  }
})

vi.mock<unknown>(import('@/scripts/changeTracker'), () => ({
  ChangeTracker: { init: vi.fn() },
}))

vi.mock(import('@/platform/extensions/services/extensionLoader'), () => ({
  loadExtensions: vi.fn(async () => {}),
}))

vi.mock<unknown>(import('@/services/useNewUserService'), () => ({
  useNewUserService: () => ({
    initializeIfNewUser: vi.fn(),
    isNewUser: () => false,
  }),
}))

vi.mock(import('@/composables/useUrlActionLoaders'), () => ({
  useUrlActionLoaders: () => {
    const position = window.history.state?.position
    return {
      runUrlActionLoaders: mocks.runUrlActionLoaders,
      runEarlyUrlActionTargets: mocks.runEarlyUrlActionTargets,
      hasRetryableDeploymentLink: mocks.hasRetryableDeploymentLink,
      clearLinkedTemplateRetry: mocks.clearLinkedTemplateRetry,
      isOnStartupHistoryEntry: () =>
        window.history.state?.position === position,
      isLinkedTemplateRouteCurrent: mocks.isLinkedTemplateRouteCurrent,
      hasNewerWorkflowLink: mocks.hasNewerWorkflowLink,
    }
  },
}))

vi.mock(import('@/composables/graph/useErrorClearingHooks'), () => ({
  installErrorClearingHooks: () => vi.fn(),
}))

vi.mock<unknown>(import('@/platform/theme/themeService'), () => ({
  useThemeService: () => ({
    setActiveTheme: vi.fn(),
    loadCustomThemePresets: mocks.loadCustomThemePresets,
  }),
  useLegacyColorPaletteService: () => ({ loadColorPalette: vi.fn() }),
}))

vi.mock(import('@/renderer/core/canvas/useCanvasInteractions'))

vi.mock(import('@/composables/useCanvasDrop'), () => ({
  useCanvasDrop: vi.fn(),
}))
vi.mock(import('@/platform/settings/composables/useLitegraphSettings'), () => ({
  useLitegraphSettings: vi.fn(),
}))
vi.mock(import('@/composables/node/useNodeBadge'), () => ({
  useNodeBadge: vi.fn(),
}))
vi.mock(import('@/composables/useGlobalLitegraph'), () => ({
  useGlobalLitegraph: vi.fn(),
}))
vi.mock(
  import('@/renderer/extensions/graphContextMenu/useContextMenuTranslation'),
  () => ({
    useContextMenuTranslation: vi.fn(),
  }),
)
vi.mock(
  import('@/renderer/extensions/graphContextMenu/useCanvasContextMenus'),
  () => ({
    useCanvasContextMenus: vi.fn(),
  }),
)

vi.mock(import('@/renderer/core/clipboard/useGraphClipboard'), () => ({
  useGraphClipboard: vi.fn(),
}))
vi.mock(
  import('@/platform/workflow/persistence/composables/useWorkflowAutoSave'),
  () => ({ useWorkflowAutoSave: vi.fn() }),
)

beforeEach(() => {
  vi.spyOn(api, 'listUserDataFullInfo').mockResolvedValue([])
  vi.spyOn(api, 'getGlobalSubgraphs').mockResolvedValue({})
})

/**
 * Installs (or clears) the mock app's root graph, standing in for the
 * assignment `ComfyApp.setup()` makes. The real class exposes no setter, so the
 * mock's test-only one is reached through a cast.
 */
function setRootGraph(graph: LGraph | undefined) {
  ;(app as unknown as { rootGraph: LGraph | undefined }).rootGraph = graph
}

async function mountGraphCanvas(
  stubs: Record<string, unknown> = {},
  errorHandler?: (error: unknown) => void,
  {
    settingsReady = true,
    onReady,
    initialPath = '/',
  }: {
    settingsReady?: boolean
    onReady?: () => void
    initialPath?: string
  } = {},
) {
  const pinia = getActivePinia()!
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { render: () => null } },
      { path: '/user-select', component: { render: () => null } },
    ],
  })
  await router.push(initialPath)
  vi.mocked(useReleaseStore().initialize).mockResolvedValue(undefined)
  app.canvas.graph = null
  setRootGraph(undefined)

  useSettingStore().isReady = settingsReady
  useBootstrapStore().isI18nReady = true

  render(GraphCanvas, {
    props: { onReady },
    shallow: true,
    global: {
      plugins: [
        pinia,
        router,
        createI18n({ legacy: false, locale: 'en', missingWarn: false }),
      ],
      stubs,
      config: errorHandler ? { errorHandler } : {},
    },
  } as RenderOptions<typeof GraphCanvas>)

  for (let i = 0; i < 50; i++) {
    await nextTick()
    await Promise.resolve()
  }

  return router
}

it('keeps the canvas unavailable until saved custom themes are ready', async () => {
  let finishLoading = () => {}
  mocks.loadCustomThemePresets.mockReturnValue(
    new Promise<void>((resolve) => {
      finishLoading = resolve
    }),
  )

  await mountGraphCanvas()

  expect(useCanvasStore().canvas).toBeNull()
  finishLoading()
  await vi.waitFor(() => expect(useCanvasStore().canvas).toBe(app.canvas))
})

it('does not expose a disposed canvas after custom themes finish loading', async () => {
  let finishLoading = () => {}
  mocks.loadCustomThemePresets.mockReturnValue(
    new Promise<void>((resolve) => {
      finishLoading = resolve
    }),
  )
  await mountGraphCanvas()

  cleanup()
  finishLoading()
  await vi.advanceTimersByTimeAsync(0)

  expect(useCanvasStore().canvas).toBeNull()
})

describe('GraphCanvas first-run tour wiring', () => {
  beforeEach(() => {
    mocks.initializeWorkflow.mockResolvedValue('url-intent')
    mocks.loadTemplateFromUrlIfPresent.mockResolvedValue({
      id: 'image_to_image',
      source: 'default',
    })
    mocks.loadSharedWorkflowFromUrlIfPresent.mockResolvedValue(undefined)
  })

  it('opens a preview without restoring a default workflow or loading a template', async () => {
    vi.spyOn(
      workspaceRunEntry,
      'hasLinkedTemplateNavigation',
      'get',
    ).mockReturnValue(true)
    vi.mocked(isSignedOutPreview).mockReturnValue(true)
    onTestFinished(() => {
      vi.mocked(isSignedOutPreview).mockReset()
    })
    await mountGraphCanvas({}, undefined, {
      initialPath: '/?share=abcdef123456&preview=1',
    })

    expect(mocks.initializeWorkflow).not.toHaveBeenCalled()
    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
    expect(app.loadGraphData).not.toHaveBeenCalled()
    expect(mocks.loadSharedWorkflowFromUrlIfPresent).toHaveBeenCalledOnce()
  })

  it('hands the startup outcome to the first-run entry point', async () => {
    await mountGraphCanvas()

    expect(mocks.handleStartupOutcome).toHaveBeenCalledWith('url-intent')
  })

  it('settles the startup outcome before running the URL action loaders', async () => {
    await mountGraphCanvas()

    expect(
      mocks.runUrlActionLoaders.mock.invocationCallOrder[0],
    ).toBeGreaterThan(mocks.handleStartupOutcome.mock.invocationCallOrder[0])
  })

  it('settles tab restoration when startup fails before restoring tabs', async () => {
    const failure = new Error('init failed')
    mocks.initializeWorkflow.mockRejectedValue(failure)
    const errors: unknown[] = []
    const complete = vi.spyOn(bootstrapTracer, 'complete')

    await mountGraphCanvas({}, (error) => errors.push(error))

    expect(errors).toEqual([failure])
    expect(useWorkflowStore().tabsRestored).toBe(true)
    expect(complete).toHaveBeenCalledExactlyOnceWith('failed', {
      error: failure,
    })
  })

  it('offers the tour over a workflow that arrived from the URL', async () => {
    await mountGraphCanvas()

    expect(mocks.handleUrlWorkflow).toHaveBeenCalledWith(
      'url-intent',
      'image_to_image',
      undefined,
    )
  })
})

describe('GraphCanvas settings startup failure', () => {
  it('attributes an unauthorized settings failure to the settings phase and reloads', async () => {
    vi.spyOn(window.location, 'reload').mockReturnValue()
    const complete = vi.spyOn(bootstrapTracer, 'complete')
    const noteFailure = vi.spyOn(bootstrapTracer, 'noteFailure')
    const error = new UnauthorizedError('expired session')
    useSettingStore().error = error

    await mountGraphCanvas({}, undefined, { settingsReady: false })

    expect(noteFailure).toHaveBeenCalledExactlyOnceWith(
      'bootstrap/settings',
      error,
    )
    expect(complete).toHaveBeenCalledExactlyOnceWith('failed', { error })
    expect(noteFailure.mock.invocationCallOrder[0]).toBeLessThan(
      complete.mock.invocationCallOrder[0],
    )
    expect(window.location.reload).toHaveBeenCalledOnce()
  })

  it.for(['Comfy.userId', 'Comfy.userName'])(
    'fails startup instead of reloading when %s cannot be cleared',
    async (key) => {
      vi.spyOn(window.location, 'reload').mockReturnValue()
      const complete = vi.spyOn(bootstrapTracer, 'complete')
      const removalError = new DOMException('denied', 'SecurityError')
      const removeItem = window.localStorage.removeItem.bind(
        window.localStorage,
      )
      vi.spyOn(window.localStorage, 'removeItem').mockImplementation(
        (storageKey) => {
          if (storageKey === key) throw removalError
          removeItem(storageKey)
        },
      )
      useSettingStore().error = new UnauthorizedError('expired session')
      const errors: unknown[] = []

      await mountGraphCanvas({}, (error) => errors.push(error), {
        settingsReady: false,
      })

      expect(errors).toEqual([removalError])
      expect(complete).toHaveBeenCalledExactlyOnceWith('failed', {
        error: removalError,
      })
      expect(window.location.reload).not.toHaveBeenCalled()
    },
  )
})

describe('GraphCanvas legacy settings bridge', () => {
  it('keeps title-editor touches within the canvas parent used by extensions', async () => {
    vi.spyOn(api, 'getSystemStats').mockResolvedValue(
      fromPartial({ devices: [] }),
    )
    await mountGraphCanvas({
      TitleEditor: { template: '<input aria-label="Node title" />' },
    })
    // oxlint-disable-next-line testing-library/no-node-access -- Extensions use this canvas ID.
    const canvas = document.getElementById('graph-canvas')
    assert.exists(canvas)
    // oxlint-disable-next-line testing-library/no-node-access -- Canvas-parent listeners are the compatibility contract under test.
    const parent = canvas.parentElement
    assert.exists(parent)
    const receivedTouch = vi.fn()
    parent.addEventListener('touchstart', receivedTouch, true)
    onTestFinished(() =>
      parent.removeEventListener('touchstart', receivedTouch, true),
    )

    await fireEvent.touchStart(
      screen.getByRole('textbox', { name: 'Node title' }),
    )

    expect(receivedTouch).toHaveBeenCalledOnce()
  })

  it('replays setting changes on the legacy settings dialog', async () => {
    await mountGraphCanvas()

    expect(app.ui.settings.dispatchChange).toHaveBeenCalledWith(
      'Comfy.Locale',
      expect.anything(),
      undefined,
    )
  })

  it('stops replaying after unmount', async () => {
    await mountGraphCanvas()
    cleanup()
    vi.mocked(app.ui.settings.dispatchChange).mockClear()
    vi.spyOn(api, 'storeSetting').mockResolvedValue(new Response())

    await useSettingStore().set('Comfy.Locale', 'zh')

    expect(app.ui.settings.dispatchChange).not.toHaveBeenCalled()
  })
})

describe('GraphCanvas palette setting', () => {
  it('keeps an unknown stored palette id when the default renders in its place, and saves explicit picks', async () => {
    vi.spyOn(api, 'storeSetting').mockResolvedValue(new Response())
    await mountGraphCanvas()
    const themeStore = useThemeStore()
    themeStore.activePresetId = 'nord'
    await nextTick()
    await useSettingStore().set('Comfy.ColorPalette', 'chalk')

    themeStore.activePresetId = 'dark'
    await vi.waitFor(() => expect(themeStore.activePresetId).toBe('dark'))
    const afterFallback = useSettingStore().get('Comfy.ColorPalette')
    themeStore.activePresetId = 'light'
    await vi.waitFor(() =>
      expect(useSettingStore().get('Comfy.ColorPalette')).toBe('light'),
    )

    expect(afterFallback).toBe('chalk')
  })

  it('saves the default when the active custom palette is deleted', async () => {
    vi.spyOn(api, 'storeSetting').mockResolvedValue(new Response())
    await mountGraphCanvas()
    const themeStore = useThemeStore()
    themeStore.addCustomPreset({
      ...DEFAULT_THEME_PRESET,
      id: 'mine',
      name: 'Mine',
    })
    await vi.waitFor(() =>
      expect(useSettingStore().get('Comfy.ColorPalette')).toBe('mine'),
    )

    themeStore.deleteCustomPreset('mine')

    await vi.waitFor(() =>
      expect(useSettingStore().get('Comfy.ColorPalette')).toBe('dark'),
    )
  })
})

describe('GraphCanvas canvas resize lifetime', () => {
  function holdSetup() {
    const pending: {
      canvas?: HTMLCanvasElement
      finish: () => void
      fail: () => void
    } = { finish: () => {}, fail: () => {} }
    vi.mocked(app.setup).mockImplementationOnce(
      (canvas) =>
        new Promise<void>((resolve, reject) => {
          pending.canvas = canvas
          pending.finish = resolve
          pending.fail = () => reject(new Error('setup failed'))
        }),
    )
    return pending
  }

  it('stops re-measuring its canvas when the graph view unmounts', async () => {
    await mountGraphCanvas()
    const [canvas] = vi.mocked(app.setup).mock.lastCall!
    vi.mocked(app.disposeCanvasResize).mockClear()

    cleanup()

    expect(app.disposeCanvasResize).toHaveBeenCalledWith(canvas)
  })

  it('stops re-measuring its canvas when setup finishes after unmount', async () => {
    const setup = holdSetup()
    await mountGraphCanvas()
    cleanup()
    vi.mocked(app.disposeCanvasResize).mockClear()

    setup.finish()
    await vi.waitFor(() => {
      expect(app.disposeCanvasResize).toHaveBeenCalledWith(setup.canvas)
    })
  })

  it('stops re-measuring its canvas when setup rejects after unmount', async () => {
    const setup = holdSetup()
    const errorHandler = vi.fn()
    await mountGraphCanvas({}, errorHandler)
    cleanup()
    vi.mocked(app.disposeCanvasResize).mockClear()

    setup.fail()
    await vi.waitFor(() => {
      expect(app.disposeCanvasResize).toHaveBeenCalledWith(setup.canvas)
    })
  })
})

describe('GraphCanvas late custom nodes', () => {
  it('stops turning late custom nodes on once the canvas unmounts', async () => {
    await mountGraphCanvas()
    const [signal] = vi.mocked(loadExtensions).mock.calls[0]
    expect(signal?.aborted).toBe(false)

    cleanup()

    expect(signal?.aborted).toBe(true)
  })
})

describe('GraphCanvas execution progress updates', () => {
  async function mountProgressHarness({
    totalNodes = 1_000,
    activeEntries = 500,
  }: {
    totalNodes?: number
    activeEntries?: number
  } = {}) {
    await mountGraphCanvas()

    let progressWrites = 0
    const progressValues: Array<number | undefined> = []
    const nodes = Array.from({ length: totalNodes }, (_, index) => {
      const node = new LGraphNode(`Test node ${index + 1}`)
      node.id = toNodeId(index + 1)
      let progress: number | undefined
      Object.defineProperty(node, 'progress', {
        get: () => progress,
        set: (value: number | undefined) => {
          progressWrites++
          progress = value
          progressValues[index] = value
        },
      })
      return node
    })

    const graph = new LGraph()
    graph._nodes.push(...nodes)

    const canvas = app.canvas
    canvas.graph = graph
    useCanvasStore().canvas = canvas

    const workflowStore = useWorkflowStore()
    vi.mocked(workflowStore.nodeToNodeLocatorId).mockImplementation((node) =>
      createNodeLocatorId(null, node.id),
    )

    const executionStore = useExecutionStore()
    const progressState = Object.fromEntries(
      Array.from({ length: activeEntries }, (_, index) => {
        const nodeId = String(index + 1)
        return [
          nodeId,
          {
            display_node_id: nodeId,
            node_id: nodeId,
            prompt_id: 'job',
            state: 'running' as const,
            value: 25,
            max: 100,
          },
        ]
      }),
    )

    executionStore.nodeProgressStates = progressState
    await nextTick()

    function resetObservedWork() {
      progressWrites = 0
      mocks.setDirty.mockClear()
      vi.mocked(workflowStore.nodeToNodeLocatorId).mockClear()
    }
    resetObservedWork()

    return {
      executionStore,
      workflowStore,
      progressState,
      progressValues,
      totalNodes,
      activeEntries,
      get progressWrites() {
        return progressWrites
      },
    }
  }

  it.for([
    { totalNodes: 1, activeEntries: 0 },
    { totalNodes: 1, activeEntries: 1 },
    { totalNodes: 8, activeEntries: 8 },
    { totalNodes: 1_000, activeEntries: 500 },
  ])(
    'pins equal-state fanout for $totalNodes nodes and $activeEntries active entries',
    async ({ totalNodes, activeEntries }) => {
      const harness = await mountProgressHarness({ totalNodes, activeEntries })

      harness.executionStore.nodeProgressStates = Object.fromEntries(
        Object.entries(harness.progressState).map(([nodeId, progress]) => [
          nodeId,
          { ...progress },
        ]),
      )
      await nextTick()

      expect(harness.workflowStore.nodeToNodeLocatorId).not.toHaveBeenCalled()
      expect(harness.progressWrites).toBe(0)
      expect(mocks.setDirty).not.toHaveBeenCalled()
    },
  )

  it.for([
    { totalNodes: 1, activeEntries: 1 },
    { totalNodes: 8, activeEntries: 8 },
    { totalNodes: 1_000, activeEntries: 500 },
  ])(
    'pins single-change fanout for $totalNodes nodes and $activeEntries active entries',
    async ({ totalNodes, activeEntries }) => {
      const harness = await mountProgressHarness({ totalNodes, activeEntries })
      const clonedProgressState = Object.fromEntries(
        Object.entries(harness.progressState).map(([nodeId, progress]) => [
          nodeId,
          { ...progress },
        ]),
      )

      harness.executionStore.nodeProgressStates = {
        ...clonedProgressState,
        '1': { ...clonedProgressState['1'], value: 50 },
      }
      await nextTick()

      expect(harness.workflowStore.nodeToNodeLocatorId).not.toHaveBeenCalled()
      expect(harness.progressWrites).toBe(1)
      expect(harness.progressValues[0]).toBe(0.5)
      expect(mocks.setDirty).toHaveBeenCalledOnce()
    },
  )

  it('clears stale progress when an execution entry is removed', async () => {
    const harness = await mountProgressHarness({
      totalNodes: 1,
      activeEntries: 1,
    })

    harness.executionStore.nodeProgressStates = {}
    await nextTick()

    expect(harness.progressWrites).toBe(1)
    expect(harness.progressValues[0]).toBeUndefined()
    expect(mocks.setDirty).toHaveBeenCalledOnce()
    expect(mocks.setDirty).toHaveBeenCalledWith(true, false)
  })

  it('clears stale progress when the current graph changes', async () => {
    await mountProgressHarness({ totalNodes: 1, activeEntries: 1 })
    const replacementNode = new LGraphNode('Replacement node')
    replacementNode.id = toNodeId(2)
    replacementNode.progress = 0.75
    const replacementGraph = new LGraph()
    replacementGraph._nodes.push(replacementNode)

    const canvas = app.canvas
    canvas.graph = replacementGraph
    useCanvasStore().currentGraph = replacementGraph
    await nextTick()

    expect(replacementNode.progress).toBeUndefined()
    expect(mocks.setDirty).toHaveBeenCalledWith(true, expect.anything())
  })

  it('does no graph work for structurally equal progress', async () => {
    const harness = await mountProgressHarness()

    harness.executionStore.nodeProgressStates = Object.fromEntries(
      Object.entries(harness.progressState).map(([nodeId, progress]) => [
        nodeId,
        { ...progress },
      ]),
    )
    await nextTick()

    expect(harness.progressWrites).toBe(0)
    expect(mocks.setDirty).not.toHaveBeenCalled()
    expect(harness.workflowStore.nodeToNodeLocatorId).not.toHaveBeenCalled()
  })

  it('updates only the node whose progress changed', async () => {
    const harness = await mountProgressHarness()

    const clonedProgressState = Object.fromEntries(
      Object.entries(harness.progressState).map(([nodeId, progress]) => [
        nodeId,
        { ...progress },
      ]),
    )
    harness.executionStore.nodeProgressStates = {
      ...clonedProgressState,
      '1': { ...clonedProgressState['1'], value: 50 },
    }
    await nextTick()

    expect(harness.progressWrites).toBe(1)
    expect(harness.progressValues[0]).toBe(0.5)
    expect(mocks.setDirty).toHaveBeenCalledOnce()
    expect(mocks.setDirty).toHaveBeenCalledWith(true, false)
    expect(harness.workflowStore.nodeToNodeLocatorId).not.toHaveBeenCalled()
  })

  it('clears only the node whose progress was removed', async () => {
    const harness = await mountProgressHarness()
    const removedNodeId = String(harness.activeEntries)
    const removedState = Object.fromEntries(
      Object.entries(harness.progressState).filter(
        ([nodeId]) => nodeId !== removedNodeId,
      ),
    )

    harness.executionStore.nodeProgressStates = removedState
    await nextTick()

    expect(harness.progressWrites).toBe(1)
    expect(harness.progressValues[harness.activeEntries - 1]).toBeUndefined()
    expect(mocks.setDirty).toHaveBeenCalledOnce()
    expect(mocks.setDirty).toHaveBeenCalledWith(true, false)
    expect(harness.workflowStore.nodeToNodeLocatorId).not.toHaveBeenCalled()
  })

  it('ignores progress for a node outside the graph', async () => {
    const harness = await mountProgressHarness()
    const unmatchedNodeId = String(harness.totalNodes + 1)

    harness.executionStore.nodeProgressStates = {
      ...harness.progressState,
      [unmatchedNodeId]: {
        display_node_id: unmatchedNodeId,
        node_id: unmatchedNodeId,
        prompt_id: 'job',
        state: 'running',
        value: 25,
        max: 100,
      },
    }
    await nextTick()

    expect(harness.progressWrites).toBe(0)
    expect(mocks.setDirty).not.toHaveBeenCalled()
    expect(harness.workflowStore.nodeToNodeLocatorId).not.toHaveBeenCalled()
  })
})

describe('GraphCanvas widget control mode watcher', () => {
  async function cycleWidgetControlMode() {
    const settingStore = useSettingStore()
    settingStore.settingValues['Comfy.WidgetControlMode'] = 'before'
    await nextTick()
    settingStore.settingValues['Comfy.WidgetControlMode'] = 'after'
    await nextTick()
  }

  function addControlWidgetNode() {
    const node = new LGraphNode('Test node')
    node.id = toNodeId(1)
    const controlWidget = node.addWidget(
      'combo',
      'control_after_generate',
      'fixed',
      () => {},
      { values: ['fixed'] },
    )
    controlWidget[IS_CONTROL_WIDGET] = true

    const graph = new LGraph()
    graph._nodes.push(node)

    return { graph, controlWidget }
  }

  // Defensive: the app only writes `canvasStore.canvas` after `setup()` has
  // installed the root graph, so this state is not reachable in production. The
  // guard keeps the watcher consistent with its siblings that read the graph.
  it('defensively skips the control-widget sync when the root graph is not ready', async () => {
    await mountGraphCanvas()

    useCanvasStore().canvas = app.canvas
    expect(app.rootGraphOrUndefined).toBeUndefined()

    await expect(cycleWidgetControlMode()).resolves.toBeUndefined()
  })

  it('syncs control-widget labels on setting changes and when returning to a retained graph', async () => {
    await mountGraphCanvas()

    useCanvasStore().canvas = app.canvas
    const { graph, controlWidget } = addControlWidgetNode()

    await expect(cycleWidgetControlMode()).resolves.toBeUndefined()
    expect(controlWidget.label).toBeUndefined()

    setRootGraph(graph)

    const settingStore = useSettingStore()
    settingStore.settingValues['Comfy.WidgetControlMode'] = 'before'
    await nextTick()
    const labelBeforeMode = controlWidget.label
    expect(labelBeforeMode).toBeTruthy()

    settingStore.settingValues['Comfy.WidgetControlMode'] = 'after'
    await nextTick()
    expect(controlWidget.label).toBeTruthy()
    expect(controlWidget.label).not.toBe(labelBeforeMode)

    const background = addControlWidgetNode()
    setRootGraph(background.graph)
    await nextTick()

    settingStore.settingValues['Comfy.WidgetControlMode'] = 'before'
    await nextTick()
    expect(background.controlWidget.label).toBe(labelBeforeMode)

    setRootGraph(graph)
    await nextTick()
    expect(controlWidget.label).toBe(labelBeforeMode)
  })
})

describe('GraphCanvas vue nodes toggle', () => {
  function addComboWidgetNode(graph: LGraph) {
    const node = new LGraphNode('Test node')
    const widget = node.addWidget('combo', 'choice', 'a', () => {}, {
      values: ['a'],
    })
    graph.add(node)
    return vi.spyOn(widget, 'syncLiveVisibilityOptions')
  }

  it('syncs widget visibility on the graphs of background workflows too', async () => {
    await mountGraphCanvas()
    useCanvasStore().canvas = app.canvas
    const visible = new LGraph()
    const visibleSync = addComboWidgetNode(visible)
    const background = new LGraph()
    const backgroundSync = addComboWidgetNode(background)
    const workflow = new ComfyWorkflow({
      path: 'workflows/background.json',
      modified: 0,
      size: 0,
    })
    workflow.adoptGraph(background)
    useWorkflowStore().attachWorkflow(workflow, 0)
    setRootGraph(visible)
    useCanvasStore().currentGraph = visible
    await nextTick()

    const settingStore = useSettingStore()
    settingStore.settingValues['Comfy.VueNodes.Enabled'] = false
    await nextTick()
    settingStore.settingValues['Comfy.VueNodes.Enabled'] = true
    await nextTick()

    expect(visibleSync).toHaveBeenCalled()
    expect(backgroundSync).toHaveBeenCalledTimes(visibleSync.mock.calls.length)
  })
})

describe('GraphCanvas selection watcher', () => {
  it('redraws the background when the selected nodes change', async () => {
    await mountGraphCanvas()
    const graph = new LGraph()
    const node = new LGraphNode('Test node')
    graph.add(node)
    useCanvasStore().canvas = app.canvas
    useCanvasStore().currentGraph = graph
    await nextTick()
    mocks.setDirty.mockClear()

    node.selected = true
    await nextTick()

    expect(mocks.setDirty).toHaveBeenCalledWith(expect.anything(), true)
  })
})

describe('GraphCanvas agent dock', () => {
  // The dock is slot content of the splitter overlay, so the overlay stub has
  // to render that slot for the guard to be observable.
  const dockStubs = {
    LiteGraphCanvasSplitterOverlay: {
      template: '<div><slot name="agent-panel" /></div>',
    },
    DockedAgentPanel: { template: '<div data-testid="docked-agent-panel" />' },
  }

  it('mounts the dock in graph mode', async () => {
    useCanvasStore().linearMode = false
    await mountGraphCanvas(dockStubs)

    expect(screen.getByTestId('docked-agent-panel')).toBeInTheDocument()
  })

  it('leaves the dock to LinearView in linear mode', async () => {
    useCanvasStore().linearMode = true
    await mountGraphCanvas(dockStubs)

    expect(screen.queryByTestId('docked-agent-panel')).not.toBeInTheDocument()
  })
})

describe('deployment model options at startup', () => {
  beforeEach(() => {
    // These tests pin startup against the deployment lookup's backstop to the
    // millisecond, so the fake clock must move only when a test moves it. With
    // the suite's `shouldAdvanceTime`, a real 20ms interval also ticks it, and
    // when that lands in the native yield after a timer fires mid-advance
    // (the bootstrap watchdog at 30s), `advanceTimersByTimeAsync` extends its
    // window by the same 20ms and runs the backstop early.
    vi.useFakeTimers({ shouldAdvanceTime: false })
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(readDeploymentHint).mockReturnValue('deployment')
    vi.mocked(hasDeploymentLink).mockReturnValue(false)
  })

  it('starts node definitions while the deployment listing is still pending', async () => {
    vi.spyOn(api, 'prefetchNodeDefs').mockImplementation(() => {})
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
      new Promise(() => {}),
    )

    await mountGraphCanvas()

    expect(app.setup).not.toHaveBeenCalled()
    expect(api.prefetchNodeDefs).toHaveBeenCalledOnce()
  })

  it('waits to start node definitions until a deployment switch reload restores its project', async () => {
    vi.spyOn(api, 'prefetchNodeDefs').mockImplementation(() => {})
    writeDeploymentSwitchProject({ workspaceId: 'ws-1', projectId: 'p-1' })
    onTestFinished(forgetDeploymentSwitchProject)
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
      new Promise(() => {}),
    )

    await mountGraphCanvas()

    expect(app.setup).not.toHaveBeenCalled()
    expect(api.prefetchNodeDefs).not.toHaveBeenCalled()
  })

  it.for([
    { listing: 'never answers', answer: () => new Promise<void>(() => {}) },
    { listing: 'fails', answer: () => Promise.resolve() },
  ])(
    'mounts the canvas at once, with no lookup toast, when the listing $listing and this browser last booted on Comfy Cloud',
    async ({ answer }) => {
      vi.mocked(readDeploymentHint).mockReturnValue('cloud')
      const store = useDeploymentPickStore()
      vi.spyOn(store, 'loadOnce').mockReturnValue(answer())

      await mountGraphCanvas()

      expect(app.setup).toHaveBeenCalledOnce()
      expect(store.bootDeployment).toBeNull()
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
      expect(getActivePinia()?.state.value.toast?.toasts ?? []).toEqual([])
    },
  )

  it.for([
    {
      why: 'the page opened from a deployment link, though this browser last booted on Comfy Cloud',
      hint: 'cloud' as const,
      link: true,
    },
    {
      why: 'this browser last booted on a deployment',
      hint: 'deployment' as const,
      link: false,
    },
  ])(
    'waits for the listing, then shows the lookup toast, when $why',
    async ({ hint, link }) => {
      vi.mocked(readDeploymentHint).mockReturnValue(hint)
      vi.mocked(hasDeploymentLink).mockReturnValue(link)
      vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
        new Promise(() => {}),
      )

      await mountGraphCanvas()
      expect(app.setup).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)

      await vi.waitFor(() => expect(app.setup).toHaveBeenCalledOnce())
      expect(getActivePinia()?.state.value.toast?.toasts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            title: 'deploymentSwitcher.lookupUnavailable',
          }),
        ]),
      )
    },
  )

  describe('when this browser has no hint for the workspace', () => {
    const deployment = {
      deployment_id: 'dep-1',
      release_id: 'r-1',
      status: 'ready',
      can_start: false,
      created_at: '',
    } as const

    function listingAnswersAt(ms: number, pickedDeploymentId: string | null) {
      const store = useDeploymentPickStore()
      vi.spyOn(store, 'loadOnce').mockReturnValue(
        new Promise<void>((resolve) => {
          setTimeout(() => {
            store.state = {
              phase: 'ready',
              deployments: [deployment],
              pickedDeploymentId,
              pickSource: pickedDeploymentId ? 'browser' : null,
              defaultDeploymentId: null,
              gonePickedDeploymentId: null,
              pickRequired: false,
              goneDefaultDeploymentId: null,
              buildsVisible: true,
            }
            resolve()
          }, ms)
        }),
      )
    }

    function lookupToasts() {
      const toasts: Toast[] = getActivePinia()?.state.value.toast?.toasts ?? []
      return toasts.filter(
        (t) => t.title === 'deploymentSwitcher.lookupUnavailable',
      )
    }

    beforeEach(() => {
      vi.mocked(readDeploymentHint).mockReturnValue('unknown')
    })

    it('boots on Comfy Cloud models after the short wait, with no toast', async () => {
      vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
        new Promise(() => {}),
      )

      await mountGraphCanvas()
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_NO_HINT_WAIT_MS - 1)
      expect(app.setup).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)

      await vi.waitFor(() => expect(app.setup).toHaveBeenCalledOnce())
      expect(useDeploymentPickStore().bootDeployment).toBeNull()
      expect(lookupToasts()).toEqual([])
    })

    function arrangeLateWorkspaceRunEntry(
      listed: string | null,
      startupWait = DEPLOYMENT_LISTING_NO_HINT_WAIT_MS,
    ) {
      listingAnswersAt(startupWait + 2_000, listed)
      const entry = createWorkspaceRunEntry()
      entry.capture(
        new URL(
          'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace',
        ),
      )
      vi.spyOn(workspaceRunEntry, 'bind').mockImplementation(entry.bind)
      vi.spyOn(workspaceRunEntry, 'isPending', 'get').mockImplementation(
        () => entry.isPending,
      )
      const previousState: unknown = window.history.state
      const previousCanvas = app.canvas.canvas
      onTestFinished(() => {
        window.history.replaceState(previousState, '')
        app.canvas.canvas = previousCanvas
      })
      vi.mocked(app.setup).mockImplementationOnce(async (canvas) => {
        app.canvas.canvas = canvas
        setRootGraph(new LGraph())
        useWorkflowStore().activeWorkflow = fromPartial({
          instanceId: 'fallback',
        })
      })
      return entry
    }

    it.for([
      { listed: null, attribution: { workspace_target: 'workspace_web' } },
      { listed: 'dep-1', attribution: undefined },
    ])(
      'only attributes fallback Runs when the late listing confirms the catalog ($listed)',
      async ({ listed, attribution }) => {
        const entry = arrangeLateWorkspaceRunEntry(listed)
        const onReady = vi.fn()
        await mountGraphCanvas({}, undefined, { onReady })
        await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_NO_HINT_WAIT_MS)

        expect(onReady).toHaveBeenCalledOnce()
        expect(entry.forRun('fallback', app.rootGraph)).toBeUndefined()

        await vi.advanceTimersByTimeAsync(2_000)

        expect(entry.forRun('fallback', app.rootGraph)).toEqual(attribution)
      },
    )

    it('attributes the fallback Run when a listing confirms Cloud after the deployment backstop', async () => {
      vi.mocked(readDeploymentHint).mockReturnValue('deployment')
      const entry = arrangeLateWorkspaceRunEntry(
        null,
        DEPLOYMENT_LISTING_BACKSTOP_MS,
      )
      const onReady = vi.fn()
      await mountGraphCanvas({}, undefined, { onReady })
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)

      expect(onReady).toHaveBeenCalledOnce()
      expect(entry.forRun('fallback', app.rootGraph)).toBeUndefined()

      await vi.advanceTimersByTimeAsync(2_000)

      expect(entry.forRun('fallback', app.rootGraph)).toEqual({
        workspace_target: 'workspace_web',
      })
    })

    it('skips late Workspace attribution after Back changes the entry', async () => {
      const entry = arrangeLateWorkspaceRunEntry(null)
      const priorHistory: unknown = window.history.state
      onTestFinished(() => window.history.replaceState(priorHistory, ''))
      window.history.replaceState({ position: 2 }, '')
      const onReady = vi.fn()
      const router = await mountGraphCanvas({}, undefined, { onReady })
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_NO_HINT_WAIT_MS)
      expect(onReady).toHaveBeenCalledOnce()

      window.history.replaceState({ position: 1 }, '')
      await router.replace('/?settings=About')
      await vi.advanceTimersByTimeAsync(2_000)

      expect(entry.forRun('fallback', app.rootGraph)).toBeUndefined()
      expect(window.history.state).toEqual({ position: 1 })
    })

    it.for([
      { hint: 'unknown' as const, picked: null },
      { hint: 'unknown' as const, picked: 'dep-1' },
      { hint: 'deployment' as const, picked: 'dep-1' },
    ])(
      'keeps a Workspace template pending across fallback boot until a $hint listing selects $picked',
      async ({ hint, picked }) => {
        vi.mocked(readDeploymentHint).mockReturnValue(hint)
        const store = useDeploymentPickStore()
        const wait =
          hint === 'deployment'
            ? DEPLOYMENT_LISTING_BACKSTOP_MS
            : DEPLOYMENT_LISTING_NO_HINT_WAIT_MS
        listingAnswersAt(wait + 2_000, picked)
        vi.spyOn(
          workspaceRunEntry,
          'hasLinkedTemplateNavigation',
          'get',
        ).mockReturnValue(true)
        vi.spyOn(workspaceRunEntry, 'canLoadLinkedTemplate').mockReturnValue(
          true,
        )
        vi.mocked(app.setup).mockImplementationOnce(async () =>
          setRootGraph(new LGraph()),
        )
        if (hint === 'deployment') {
          mocks.runEarlyUrlActionTargets.mockImplementationOnce(async () => {
            await store.loadOnce()
            return false
          })
        }

        const onReady = vi.fn()
        await mountGraphCanvas({}, undefined, { onReady })
        await vi.advanceTimersByTimeAsync(wait)
        expect(onReady).toHaveBeenCalledOnce()
        expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
        expect(mocks.clearTemplateUrlIntent).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(2_000)

        expect(store.bootDeployment).toBeNull()
        expect(mocks.loadTemplateFromUrlIfPresent).toHaveBeenCalledTimes(
          picked ? 0 : 1,
        )
        expect(mocks.clearTemplateUrlIntent).toHaveBeenCalledTimes(
          picked ? 0 : 1,
        )
      },
    )

    it.for([
      { answer: 'names a deployment', picked: 'dep-1', toasts: 1 },
      { answer: 'says Comfy Cloud', picked: null, toasts: 0 },
    ])(
      'shows the lookup toast only when a listing that answers late $answer',
      async ({ picked, toasts }) => {
        listingAnswersAt(DEPLOYMENT_LISTING_NO_HINT_WAIT_MS + 2_000, picked)

        await mountGraphCanvas()
        await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_NO_HINT_WAIT_MS)
        await vi.waitFor(() => expect(app.setup).toHaveBeenCalledOnce())
        expect(lookupToasts()).toEqual([])
        await vi.advanceTimersByTimeAsync(2_000)

        expect(lookupToasts()).toHaveLength(toasts)
        expect(useDeploymentPickStore().bootDeployment).toBeNull()
      },
    )
  })

  it.for(['/user-select', '/?deployment=another#different'])(
    'keeps attribution through subgraph navigation and ends it on %s',
    async (nextRoute) => {
      const entry = createWorkspaceRunEntry()
      vi.spyOn(workspaceRunEntry, 'leaveRoute').mockImplementation(
        entry.leaveRoute,
      )
      vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
        new Promise<void>(() => {}),
      )
      const router = await mountGraphCanvas()
      await router.push(
        '/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace',
      )

      entry.capture(
        new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
      )
      const workflowId = 'workspace-workflow'
      const graph = new LGraph()
      entry.bind({
        workflowId,
        graph,
        graphGeneration: 0,
        deploymentConfirmed: true,
      })

      await router.replace({ hash: '#root' })
      await router.push({ hash: '#subgraph' })
      expect(entry.forRun(workflowId, graph)).toEqual({
        workspace_target: 'workspace_web',
      })

      await router.push({ hash: '#root' })
      expect(entry.forRun(workflowId, graph)).toEqual({
        workspace_target: 'workspace_web',
      })

      await router.push(nextRoute)
      expect(entry.forRun(workflowId, graph)).toBeUndefined()
    },
  )

  it.for([
    {
      bootTarget: 'linked',
      tabChange: 'stay',
      expected: 'workspace_web',
    },
    { bootTarget: 'fallback', tabChange: 'stay', expected: undefined },
    { bootTarget: 'linked', tabChange: 'leave', expected: undefined },
    { bootTarget: 'linked', tabChange: 'return', expected: undefined },
  ])(
    'binds attribution only to the startup workflow and boot deployment ($bootTarget, tab: $tabChange)',
    async ({ bootTarget, tabChange, expected }) => {
      const entry = createWorkspaceRunEntry()
      entry.capture(
        new URL(
          'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&deployment=linked',
        ),
      )
      vi.spyOn(workspaceRunEntry, 'bind').mockImplementation(entry.bind)
      vi.spyOn(workspaceRunEntry, 'trackStartupWorkflow').mockImplementation(
        entry.trackStartupWorkflow,
      )
      vi.spyOn(workspaceRunEntry, 'leaveWorkflow').mockImplementation(
        entry.leaveWorkflow,
      )
      const previousState: unknown = window.history.state
      const previousCanvas = app.canvas.canvas
      onTestFinished(() => {
        window.history.replaceState(previousState, '')
        app.canvas.canvas = previousCanvas
      })

      const workflowStore = useWorkflowStore()
      const graph = new LGraph()
      vi.mocked(app.setup).mockImplementationOnce(async (canvas) => {
        app.canvas.canvas = canvas
        setRootGraph(graph)
        workflowStore.activeWorkflow = fromPartial({
          instanceId: 'startup-workflow',
        })
      })
      const pickStore = useDeploymentPickStore()
      pickStore.bootDeployment = fromPartial({ deployment_id: bootTarget })
      vi.spyOn(pickStore, 'pickedDeploymentId', 'get').mockReturnValue('linked')
      mocks.runUrlActionLoaders.mockImplementationOnce(async () => {
        const startupWorkflow = workflowStore.activeWorkflow
        if (tabChange !== 'stay')
          workflowStore.activeWorkflow = fromPartial({ instanceId: 'another' })
        if (tabChange === 'return')
          workflowStore.activeWorkflow = startupWorkflow
      })

      await mountGraphCanvas()

      expect(
        entry.forRun(workflowStore.activeWorkflow?.instanceId, app.rootGraph),
      ).toEqual(expected && { workspace_target: expected })
    },
  )

  function arrangeLinkedTemplate(bootTarget: string) {
    const entry = createWorkspaceRunEntry()
    entry.capture(
      new URL(
        'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&deployment=destination&template=linked',
      ),
    )
    vi.spyOn(
      workspaceRunEntry,
      'hasLinkedTemplateNavigation',
      'get',
    ).mockReturnValue(true)
    vi.spyOn(workspaceRunEntry, 'canLoadLinkedTemplate').mockImplementation(
      entry.canLoadLinkedTemplate,
    )
    const store = useDeploymentPickStore()
    store.bootDeployment = fromPartial({
      deployment_id: bootTarget,
      release_id: 'old-release',
    })
    return store
  }

  it.for([
    { bootTarget: 'outgoing', reloading: true, templateCalls: 0 },
    { bootTarget: 'destination', reloading: false, templateCalls: 1 },
  ])(
    'only opens the linked template in the destination editor ($bootTarget)',
    async ({ bootTarget, reloading, templateCalls }) => {
      arrangeLinkedTemplate(bootTarget)
      mocks.runUrlActionLoaders.mockResolvedValueOnce(reloading)

      await mountGraphCanvas()

      expect(mocks.loadTemplateFromUrlIfPresent).toHaveBeenCalledTimes(
        templateCalls,
      )
      expect(mocks.clearTemplateUrlIntent).toHaveBeenCalledTimes(templateCalls)
    },
  )

  it('keeps the template pending when the booted release differs from the listing', async () => {
    const store = arrangeLinkedTemplate('destination')
    store.state = fromPartial({
      phase: 'ready',
      pickedDeploymentId: 'destination',
      deployments: [
        fromPartial({
          deployment_id: 'destination',
          release_id: 'new-release',
        }),
      ],
    })

    await mountGraphCanvas()

    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
    expect(mocks.clearTemplateUrlIntent).not.toHaveBeenCalled()
  })

  it('retains the linked template when the deployment release changes during download', async () => {
    vi.spyOn(
      workspaceRunEntry,
      'hasLinkedTemplateNavigation',
      'get',
    ).mockReturnValue(true)
    vi.spyOn(workspaceRunEntry, 'canLoadLinkedTemplate').mockReturnValue(true)
    const store = useDeploymentPickStore()
    const boot = fromPartial<NonNullable<typeof store.bootDeployment>>({
      deployment_id: 'destination',
      release_id: 'old-release',
    })
    store.bootDeployment = boot
    const showTemplate = vi.fn()
    mocks.loadTemplateFromUrlIfPresent.mockImplementationOnce(
      async (_defer, options) => {
        store.state = fromPartial({
          phase: 'ready',
          pickedDeploymentId: boot.deployment_id,
          deployments: [{ ...boot, release_id: 'new-release' }],
        })
        if (options?.isCurrent?.() === false) return
        showTemplate()
        return { id: 'linked', source: 'default' }
      },
    )

    await mountGraphCanvas()

    expect(mocks.loadTemplateFromUrlIfPresent).toHaveBeenCalledOnce()
    expect(showTemplate).not.toHaveBeenCalled()
    expect(mocks.clearTemplateUrlIntent).not.toHaveBeenCalled()
  })

  it.for([
    { scenario: 'reloading', reloading: true, newer: 'none' },
    { scenario: 'current fallback', reloading: false, newer: 'none' },
    { scenario: 'newer graph', reloading: false, newer: 'graph' },
    { scenario: 'newer launch', reloading: false, newer: 'link' },
    {
      scenario: 'destination still pending',
      reloading: false,
      newer: 'none',
      destinationPending: true,
    },
  ])(
    'opens the delayed template only if the fallback is still current ($scenario)',
    async ({ reloading, newer, destinationPending }) => {
      const graph = new LGraph()
      vi.mocked(app.setup).mockImplementationOnce(async () => {
        setRootGraph(graph)
      })
      vi.mocked(hasDeploymentLink).mockReturnValue(true)
      const store = useDeploymentPickStore()
      vi.spyOn(store, 'loadOnce').mockReturnValue(new Promise<void>(() => {}))
      vi.spyOn(
        workspaceRunEntry,
        'hasLinkedTemplateNavigation',
        'get',
      ).mockReturnValue(true)
      vi.spyOn(workspaceRunEntry, 'canLoadLinkedTemplate').mockReturnValue(true)
      let confirmTarget: (reload: boolean) => void = () => {}
      mocks.runEarlyUrlActionTargets.mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          confirmTarget = resolve
        }),
      )

      const onReady = vi.fn()
      await mountGraphCanvas({}, undefined, { onReady })
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
      expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
      expect(mocks.initializeWorkflow).toHaveBeenCalledOnce()
      expect(useWorkspaceStore().spinner).toBe(false)
      expect(onReady).toHaveBeenCalledOnce()

      vi.spyOn(store, 'isVisible', 'get').mockReturnValue(!destinationPending)
      vi.spyOn(store, 'pickedDeploymentId', 'get').mockReturnValue(null)
      if (newer === 'graph') {
        beginGraphLoad(graph)
        endGraphLoad(graph)
      }
      mocks.hasNewerWorkflowLink.mockReturnValue(newer === 'link')
      confirmTarget(reloading)
      await vi.advanceTimersByTimeAsync(0)

      expect(onReady).toHaveBeenCalledOnce()
      expect(mocks.loadTemplateFromUrlIfPresent).toHaveBeenCalledTimes(
        reloading || destinationPending || newer !== 'none' ? 0 : 1,
      )
      expect(mocks.clearTemplateUrlIntent).toHaveBeenCalledTimes(
        reloading || destinationPending || newer === 'link' ? 0 : 1,
      )
    },
  )

  it('cancels a deferred reload after leaving and returning to the fallback tab', async () => {
    const entry = createWorkspaceRunEntry()
    entry.capture(
      new URL(
        'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&deployment=standard&template=linked',
      ),
    )
    vi.spyOn(
      workspaceRunEntry,
      'hasLinkedTemplateNavigation',
      'get',
    ).mockImplementation(() => entry.hasLinkedTemplateNavigation)
    vi.spyOn(workspaceRunEntry, 'trackStartupWorkflow').mockImplementation(
      entry.trackStartupWorkflow,
    )
    vi.spyOn(workspaceRunEntry, 'leaveWorkflow').mockImplementation(
      entry.leaveWorkflow,
    )
    const previousState: unknown = window.history.state
    onTestFinished(() => window.history.replaceState(previousState, ''))

    const workflows = useWorkflowStore()
    const graph = new LGraph()
    vi.mocked(app.setup).mockImplementationOnce(async () => {
      setRootGraph(graph)
      workflows.activeWorkflow = fromPartial({ instanceId: 'fallback' })
    })
    vi.mocked(hasDeploymentLink).mockReturnValue(true)
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
      new Promise<void>(() => {}),
    )
    const reload = vi.fn()
    let finishPick = () => {}
    const picked = new Promise<void>((resolve) => {
      finishPick = resolve
    })
    mocks.runEarlyUrlActionTargets.mockImplementationOnce(
      async (isCurrent: () => boolean) => {
        await picked
        if (!isCurrent()) return false
        reload()
        return true
      },
    )

    const onReady = vi.fn()
    await mountGraphCanvas({}, undefined, { onReady })
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
    expect(onReady).toHaveBeenCalledOnce()

    const fallback = workflows.activeWorkflow
    workflows.activeWorkflow = fromPartial({ instanceId: 'another' })
    workflows.activeWorkflow = fallback
    finishPick()
    await vi.advanceTimersByTimeAsync(0)

    expect(reload).not.toHaveBeenCalled()
  })

  function arrangeDeferredTemplate(entry = createWorkspaceRunEntry()) {
    entry.capture(
      new URL(
        'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&deployment=standard&template=linked',
      ),
    )
    vi.spyOn(
      workspaceRunEntry,
      'hasLinkedTemplateNavigation',
      'get',
    ).mockImplementation(() => entry.hasLinkedTemplateNavigation)
    vi.spyOn(
      workspaceRunEntry,
      'hasTemplateOnlyLaunch',
      'get',
    ).mockImplementation(() => entry.hasTemplateOnlyLaunch)
    vi.spyOn(workspaceRunEntry, 'canLoadLinkedTemplate').mockImplementation(
      entry.canLoadLinkedTemplate,
    )
    vi.spyOn(workspaceRunEntry, 'isPending', 'get').mockImplementation(
      () => entry.isPending,
    )
    vi.spyOn(workspaceRunEntry, 'trackStartupWorkflow').mockImplementation(
      entry.trackStartupWorkflow,
    )
    vi.spyOn(workspaceRunEntry, 'leaveWorkflow').mockImplementation(
      entry.leaveWorkflow,
    )
    vi.spyOn(workspaceRunEntry, 'close').mockImplementation(entry.close)
    const previousState: unknown = window.history.state
    const previousCanvas = app.canvas.canvas
    onTestFinished(() => {
      window.history.replaceState(previousState, '')
      app.canvas.canvas = previousCanvas
    })
    const workflows = useWorkflowStore()
    vi.mocked(app.setup).mockImplementationOnce(async (canvas) => {
      app.canvas.canvas = canvas
      setRootGraph(new LGraph())
      workflows.activeWorkflow = fromPartial({ instanceId: 'fallback' })
    })
    vi.mocked(hasDeploymentLink).mockReturnValue(true)
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
      new Promise<void>(() => {}),
    )
    return () => {
      const fallback = workflows.activeWorkflow
      workflows.activeWorkflow = fromPartial({ instanceId: 'another' })
      workflows.activeWorkflow = fallback
    }
  }

  function timeOutDeploymentSelection() {
    mocks.runEarlyUrlActionTargets.mockImplementationOnce(async () => {
      mocks.hasRetryableDeploymentLink.mockReturnValue(true)
      return false
    })
  }

  async function mountAfterDeploymentWait() {
    await mountGraphCanvas()
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
  }

  it('clears the timed-out retry when the fallback tab is left during URL loading', async () => {
    const leaveFallback = arrangeDeferredTemplate()
    timeOutDeploymentSelection()
    mocks.runUrlActionLoaders.mockImplementationOnce(async () => {
      leaveFallback()
    })

    await mountAfterDeploymentWait()

    expect(mocks.clearLinkedTemplateRetry).toHaveBeenCalledOnce()
    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
  })

  it('clears the timed-out retry when the fallback tab is left after URL loading', async () => {
    const leaveFallback = arrangeDeferredTemplate()
    timeOutDeploymentSelection()

    await mountAfterDeploymentWait()
    leaveFallback()

    expect(mocks.clearLinkedTemplateRetry).toHaveBeenCalledOnce()
    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
  })

  it('clears the retry when the browser stays after a reload request and the fallback tab is left', async () => {
    const leaveFallback = arrangeDeferredTemplate()
    mocks.runEarlyUrlActionTargets.mockResolvedValueOnce(true)

    await mountAfterDeploymentWait()
    leaveFallback()

    expect(mocks.clearLinkedTemplateRetry).toHaveBeenCalledOnce()
    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
  })

  it('clears the retry after staying on the confirmed catalog and leaving its tab', async () => {
    const leaveFallback = arrangeDeferredTemplate()
    const store = useDeploymentPickStore()
    store.bootDeployment = null
    store.state = fromPartial({
      phase: 'ready',
      pickedDeploymentId: null,
      deployments: [],
      buildsVisible: true,
    })
    mocks.runUrlActionLoaders.mockResolvedValueOnce(true)

    await mountGraphCanvas()
    leaveFallback()

    expect(mocks.runEarlyUrlActionTargets).not.toHaveBeenCalled()
    expect(mocks.clearLinkedTemplateRetry).toHaveBeenCalledOnce()
  })

  it('clears the retained retry on an in-place reload of its graph', async () => {
    arrangeDeferredTemplate()
    timeOutDeploymentSelection()

    await mountAfterDeploymentWait()
    beginGraphLoad(app.rootGraph)
    endGraphLoad(app.rootGraph)

    expect(mocks.clearLinkedTemplateRetry).toHaveBeenCalledOnce()
  })

  it('retires the generic lookup toast when the link owns the retry', async () => {
    arrangeDeferredTemplate()
    timeOutDeploymentSelection()

    await mountAfterDeploymentWait()

    const toasts: Toast[] = getActivePinia()?.state.value.toast?.toasts ?? []
    expect(toasts.map((toast) => toast.title)).not.toContain(
      'deploymentSwitcher.lookupUnavailable',
    )
  })

  it('revokes the lookup Reload action after Back leaves a linked launch', async () => {
    arrangeDeferredTemplate()
    const reload = vi.spyOn(window.location, 'reload').mockReturnValue()
    const router = await mountGraphCanvas({}, undefined, {
      initialPath: '/?deployment=standard&template=linked',
    })
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
    const toasts = (): Toast[] =>
      getActivePinia()?.state.value.toast?.toasts ?? []
    const lookupToast = toasts().find(
      (toast) => toast.title === 'deploymentSwitcher.lookupUnavailable',
    )
    const [action] = lookupToast?.actions ?? []
    expect(action).toBeDefined()

    await router.replace('/')
    await action.onClick()

    expect(reload).not.toHaveBeenCalled()
    expect(toasts()).not.toContainEqual(lookupToast)
  })

  it('keeps the newer link when a confirmed-catalog template finishes downloading', async () => {
    arrangeDeferredTemplate()
    const store = useDeploymentPickStore()
    store.bootDeployment = null
    store.state = fromPartial({
      phase: 'ready',
      pickedDeploymentId: null,
      deployments: [],
      buildsVisible: true,
    })
    let completeDownload = () => {}
    const download = new Promise<void>((resolve) => {
      completeDownload = resolve
    })
    const mayActivate = vi.fn()
    mocks.loadTemplateFromUrlIfPresent.mockImplementationOnce(
      async (_defer, options) => {
        await download
        const ready = options?.isReady?.() !== false
        mayActivate(ready)
        return ready ? { id: 'linked', source: 'default' } : undefined
      },
    )

    const router = await mountGraphCanvas({}, undefined, {
      initialPath: '/?deployment=standard&template=linked',
    })
    await router.push('/?deployment=another&template=newer')
    completeDownload()
    await vi.advanceTimersByTimeAsync(0)

    expect(mayActivate).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.clearTemplateUrlIntent).not.toHaveBeenCalled()
  })

  it.for(['deployment=standard&template=linked', 'template=linked'])(
    'does not attribute a confirmed template after its graph is replaced during input sync (%s)',
    async (query) => {
      const entry = createWorkspaceRunEntry()
      entry.capture(
        new URL(
          `https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&${query}`,
        ),
      )
      arrangeDeferredTemplate(entry)
      vi.spyOn(workspaceRunEntry, 'bind').mockImplementation(entry.bind)
      const store = useDeploymentPickStore()
      store.bootDeployment = null
      store.state = fromPartial({
        phase: 'ready',
        pickedDeploymentId: null,
        deployments: [],
        buildsVisible: true,
      })
      const replacement = new LGraph()
      mocks.loadTemplateFromUrlIfPresent.mockImplementationOnce(
        async (_defer, options) => {
          const graph = new LGraph()
          const template = fromPartial<LoadedComfyWorkflow>({
            instanceId: 'template',
            graph,
          })
          setRootGraph(graph)
          const workflows = useWorkflowStore()
          workflows.activeWorkflow = template
          options?.onActivated?.(template)
          await Promise.resolve()
          workflows.activeWorkflow = fromPartial<LoadedComfyWorkflow>({
            instanceId: template.instanceId,
            graph: replacement,
          })
          setRootGraph(replacement)
          return { id: 'linked', source: 'default' }
        },
      )

      await mountGraphCanvas({}, undefined, {
        initialPath: `/?${query}`,
      })

      expect(useWorkflowStore().activeWorkflow?.instanceId).toBe('template')
      expect(entry.forRun('template', replacement)).toBeUndefined()
    },
  )

  it('cancels the deferred template after Back even if Forward restores the launch query', async () => {
    arrangeDeferredTemplate()
    const store = useDeploymentPickStore()
    mocks.runEarlyUrlActionTargets.mockImplementationOnce(async () => {
      vi.spyOn(store, 'isVisible', 'get').mockReturnValue(true)
      vi.spyOn(store, 'pickedDeploymentId', 'get').mockReturnValue(null)
      return false
    })
    let completeDownload = () => {}
    const download = new Promise<void>((resolve) => {
      completeDownload = resolve
    })
    const mayActivate = vi.fn()
    mocks.loadTemplateFromUrlIfPresent.mockImplementationOnce(
      async (_defer, options) => {
        await download
        mayActivate(options?.isReady?.() !== false)
        return undefined
      },
    )

    const router = await mountGraphCanvas({}, undefined, {
      initialPath: '/?deployment=standard&template=linked&settings=About',
    })
    mocks.clearLinkedTemplateRetry.mockImplementation(async () => {
      const { query, hash } = router.currentRoute.value
      const cleared = { ...query }
      delete cleared.deployment
      delete cleared.template
      await router.replace({ query: cleared, hash })
    })
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
    await router.replace('/?template=linked&settings=About')
    await router.replace('/')
    completeDownload()
    await vi.advanceTimersByTimeAsync(0)
    await router.replace('/?template=linked&settings=About')
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.runUrlActionLoaders).toHaveBeenCalledExactlyOnceWith({
      skipStartupTargets: true,
    })
    expect(mayActivate).toHaveBeenCalledExactlyOnceWith(false)
    expect(router.currentRoute.value.query).toEqual({ settings: 'About' })
    expect(window.history.state).toEqual(
      expect.objectContaining({ workspaceRunEntryConsumed: true }),
    )
  })

  it('clears the abandoned template on Forward after Back interrupts cleanup', async () => {
    arrangeDeferredTemplate()
    timeOutDeploymentSelection()
    const launchPath = '/?deployment=standard&template=linked&settings=About'
    const router = await mountGraphCanvas({}, undefined, {
      initialPath: launchPath,
    })
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
    await router.replace('/')
    mocks.runUrlActionLoaders.mockClear()

    let startCleanup = () => {}
    const cleanupStarted = new Promise<void>((resolve) => {
      startCleanup = resolve
    })
    let resumeCleanup = () => {}
    const cleanupPaused = new Promise<void>((resolve) => {
      resumeCleanup = resolve
    })
    const stopGuard = router.beforeEach(async (route) => {
      if (route.query.settings !== 'About' || route.query.template) return
      startCleanup()
      await cleanupPaused
    })
    mocks.clearLinkedTemplateRetry.mockImplementation(async () => {
      await router.replace('/?settings=About')
    })

    await router.replace(launchPath)
    await cleanupStarted
    await router.replace('/')
    resumeCleanup()
    await vi.advanceTimersByTimeAsync(0)
    stopGuard()
    expect(router.currentRoute.value.fullPath).toBe('/')

    await router.replace(launchPath)
    await vi.advanceTimersByTimeAsync(0)

    expect(router.currentRoute.value.query).toEqual({ settings: 'About' })
    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
    expect(mocks.runUrlActionLoaders).toHaveBeenCalledExactlyOnceWith({
      skipStartupTargets: true,
    })
  })

  it('cancels a template-only Workspace launch after Back leaves its entry', async () => {
    const entry = createWorkspaceRunEntry()
    entry.capture(
      new URL(
        'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&template=linked',
      ),
    )
    arrangeDeferredTemplate(entry)
    useDeploymentPickStore().bootDeployment = null
    let finishDownload!: () => void
    const download = new Promise<void>((resolve) => {
      finishDownload = resolve
    })
    const mayActivate = vi.fn()
    mocks.loadTemplateFromUrlIfPresent.mockImplementationOnce(
      async (deferCleanup, options) => {
        await download
        mayActivate(options?.isReady?.() !== false, deferCleanup)
        return undefined
      },
    )
    const router = await mountGraphCanvas({}, undefined, {
      initialPath: '/?template=linked',
    })

    await router.replace('/?template=other')
    finishDownload()
    await vi.advanceTimersByTimeAsync(0)

    expect(mayActivate).toHaveBeenCalledExactlyOnceWith(false, true)
    expect(mocks.clearTemplateUrlIntent).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({ template: 'other' })
  })

  it('does not reopen an abandoned template after Forward remounts the editor', async () => {
    arrangeDeferredTemplate()
    timeOutDeploymentSelection()
    const initialPath = '/?deployment=standard&template=linked&settings=About'
    await mountGraphCanvas({}, undefined, { initialPath })
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
    const launchHistory: unknown = window.history.state

    window.history.replaceState({}, '')
    cleanup()
    window.history.replaceState(launchHistory, '')
    mocks.clearLinkedTemplateRetry.mockClear()
    mocks.runUrlActionLoaders.mockClear()
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockResolvedValue()
    await mountGraphCanvas({}, undefined, { initialPath })
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)

    expect(mocks.clearLinkedTemplateRetry).toHaveBeenCalledOnce()
    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
    expect(mocks.runUrlActionLoaders).toHaveBeenCalledOnce()
  })

  it('cancels the deferred pick when the launch destination changes', async () => {
    arrangeDeferredTemplate()
    const observedOwnership = vi.fn()
    mocks.runEarlyUrlActionTargets.mockImplementationOnce(
      async (isCurrent: () => boolean) => {
        mocks.isLinkedTemplateRouteCurrent.mockReturnValue(false)
        onTestFinished(() => {
          mocks.isLinkedTemplateRouteCurrent.mockReturnValue(true)
        })
        const current = isCurrent()
        observedOwnership(current)
        return current
      },
    )

    await mountAfterDeploymentWait()

    expect(observedOwnership).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.clearLinkedTemplateRetry).not.toHaveBeenCalled()
    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
  })

  it('keeps a linked template when a deployment selection times out after discovery', async () => {
    vi.spyOn(
      workspaceRunEntry,
      'hasLinkedTemplateNavigation',
      'get',
    ).mockReturnValue(true)
    vi.spyOn(workspaceRunEntry, 'canLoadLinkedTemplate').mockReturnValue(false)
    useDeploymentPickStore().bootDeployment = fromPartial({
      deployment_id: 'original',
    })
    mocks.runUrlActionLoaders.mockImplementationOnce(async () => {
      mocks.hasRetryableDeploymentLink.mockReturnValue(true)
      return false
    })

    await mountGraphCanvas()

    expect(mocks.loadTemplateFromUrlIfPresent).not.toHaveBeenCalled()
    expect(mocks.clearTemplateUrlIntent).not.toHaveBeenCalled()
  })

  it.for(['stay', 'during-download', 'after-activation'] as const)(
    'attributes a deferred template only while its activated graph stays current (switch: %s)',
    async (tabChoice) => {
      const entry = createWorkspaceRunEntry()
      entry.capture(
        new URL(
          'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace&deployment=standard&template=linked',
        ),
      )
      vi.spyOn(
        workspaceRunEntry,
        'hasLinkedTemplateNavigation',
        'get',
      ).mockImplementation(() => entry.hasLinkedTemplateNavigation)
      vi.spyOn(workspaceRunEntry, 'canLoadLinkedTemplate').mockImplementation(
        entry.canLoadLinkedTemplate,
      )
      vi.spyOn(workspaceRunEntry, 'bind').mockImplementation(entry.bind)
      vi.spyOn(workspaceRunEntry, 'trackStartupWorkflow').mockImplementation(
        entry.trackStartupWorkflow,
      )
      vi.spyOn(workspaceRunEntry, 'leaveWorkflow').mockImplementation(
        entry.leaveWorkflow,
      )

      const previousState: unknown = window.history.state
      const previousCanvas = app.canvas.canvas
      onTestFinished(() => {
        window.history.replaceState(previousState, '')
        app.canvas.canvas = previousCanvas
      })
      const workflowStore = useWorkflowStore()
      const pickStore = useDeploymentPickStore()
      vi.mocked(hasDeploymentLink).mockReturnValue(true)
      vi.spyOn(pickStore, 'loadOnce').mockReturnValue(
        new Promise<void>(() => {}),
      )
      vi.mocked(app.setup).mockImplementationOnce(async (canvas) => {
        app.canvas.canvas = canvas
        setRootGraph(new LGraph())
        workflowStore.activeWorkflow = fromPartial({ instanceId: 'fallback' })
      })
      mocks.runEarlyUrlActionTargets.mockImplementationOnce(async () => {
        vi.spyOn(pickStore, 'isVisible', 'get').mockReturnValue(true)
        vi.spyOn(pickStore, 'pickedDeploymentId', 'get').mockReturnValue(null)
        return false
      })
      mocks.loadTemplateFromUrlIfPresent.mockImplementationOnce(
        async (_defer, options) => {
          if (tabChoice === 'during-download') {
            const fallback = workflowStore.activeWorkflow
            workflowStore.activeWorkflow = fromPartial({ instanceId: 'other' })
            workflowStore.activeWorkflow = fallback
          }
          if (options?.isReady?.() === false) return
          options?.beforeActivate?.()
          const graph = new LGraph()
          const template = fromPartial<LoadedComfyWorkflow>({
            instanceId: 'template',
            graph,
          })
          setRootGraph(graph)
          workflowStore.activeWorkflow = template
          options?.onActivated?.(template)
          await Promise.resolve()
          if (tabChoice === 'after-activation') {
            setRootGraph(new LGraph())
            workflowStore.activeWorkflow = fromPartial({ instanceId: 'other' })
          }
          return { id: 'linked', source: 'default' }
        },
      )

      await mountGraphCanvas()
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)

      expect(workflowStore.activeWorkflow?.instanceId).toBe(
        tabChoice === 'stay'
          ? 'template'
          : tabChoice === 'after-activation'
            ? 'other'
            : 'fallback',
      )
      expect(
        entry.forRun(workflowStore.activeWorkflow?.instanceId, app.rootGraph),
      ).toEqual(
        tabChoice === 'stay'
          ? { workspace_target: 'workspace_web' }
          : undefined,
      )
    },
  )

  it('waits for the deployment before constructing workflow widgets', async () => {
    let finishListing = () => {}
    const listing = new Promise<void>((resolve) => {
      finishListing = resolve
    })
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(listing)
    await mountGraphCanvas()
    expect(app.setup).not.toHaveBeenCalled()
    useDeploymentPickStore().bootDeployment = null
    finishListing()
    await vi.waitFor(() => expect(app.setup).toHaveBeenCalledOnce())
  })

  it.for([true, false])(
    'does not resume startup after unmount when deployment lookup succeeds: %s',
    async (succeeds) => {
      const store = useDeploymentPickStore()
      let finishListing = () => {}
      const listing = new Promise<void>((resolve) => {
        finishListing = resolve
      })
      vi.spyOn(store, 'loadOnce').mockReturnValue(listing)
      await mountGraphCanvas()
      expect(store.loadOnce).toHaveBeenCalledOnce()
      expect(app.setup).not.toHaveBeenCalled()

      cleanup()
      store.bootDeployment = succeeds ? null : undefined
      finishListing()
      await vi.advanceTimersByTimeAsync(0)

      expect(app.setup).not.toHaveBeenCalled()
      expect(mocks.initializeWorkflow).not.toHaveBeenCalled()
      expect(getActivePinia()?.state.value.toast?.toasts ?? []).toEqual([])
    },
  )

  it.for([true, false])(
    'clears abandoned startup when lookup eventually succeeds: %s',
    async (succeeds) => {
      const store = useDeploymentPickStore()
      let finishListing = () => {}
      vi.spyOn(store, 'loadOnce').mockReturnValue(
        new Promise<void>((resolve) => {
          finishListing = resolve
        }),
      )
      const complete = vi.spyOn(bootstrapTracer, 'complete')
      await mountGraphCanvas()
      expect(useWorkspaceStore().spinner).toBe(true)

      cleanup()
      await nextTick()

      expect(useWorkspaceStore().spinner).toBe(false)
      expect(complete).not.toHaveBeenCalled()

      store.bootDeployment = succeeds ? null : undefined
      finishListing()
      await vi.advanceTimersByTimeAsync(0)

      expect(useWorkspaceStore().spinner).toBe(false)
      expect(complete).not.toHaveBeenCalled()
      expect(app.setup).not.toHaveBeenCalled()
    },
  )

  it.for([
    { name: 'immediate', remount: () => mountGraphCanvas() },
    {
      name: 'after a Vue flush',
      remount: () => nextTick().then(() => mountGraphCanvas()),
    },
  ])(
    'lets the replacement editor finish startup: $name',
    async ({ remount }) => {
      const store = useDeploymentPickStore()
      let finishListing = () => {}
      vi.spyOn(store, 'loadOnce').mockReturnValue(
        new Promise<void>((resolve) => {
          finishListing = resolve
        }),
      )
      let finishSetup = () => {}
      vi.mocked(app.setup).mockReturnValue(
        new Promise<void>((resolve) => {
          finishSetup = resolve
        }),
      )
      const complete = vi.spyOn(bootstrapTracer, 'complete')
      await mountGraphCanvas()
      cleanup()
      await remount()

      store.bootDeployment = null
      finishListing()
      await vi.advanceTimersByTimeAsync(0)

      expect(app.setup).toHaveBeenCalledOnce()
      expect(useWorkspaceStore().spinner).toBe(true)
      expect(complete).not.toHaveBeenCalled()

      finishSetup()
      await vi.advanceTimersByTimeAsync(0)

      expect(useWorkspaceStore().spinner).toBe(false)
      expect(complete).toHaveBeenCalledExactlyOnceWith('completed', undefined)
      expect(mocks.initializeWorkflow).toHaveBeenCalledOnce()
    },
  )

  it('boots on Comfy Cloud models with a Reload toast after a failed lookup', async () => {
    const store = useDeploymentPickStore()
    vi.spyOn(store, 'loadOnce').mockResolvedValue()
    const reload = vi.spyOn(window.location, 'reload').mockReturnValue()
    await mountGraphCanvas()
    await vi.waitFor(() => expect(app.setup).toHaveBeenCalledOnce())
    expect(store.bootDeployment).toBeNull()
    const toasts: Toast[] = getActivePinia()?.state.value.toast?.toasts ?? []
    const toast = toasts.find(
      (t) => t.title === 'deploymentSwitcher.lookupUnavailable',
    )
    expect(toast).toMatchObject({
      kind: 'error',
      description: 'deploymentSwitcher.lookupUnavailableDetail',
      duration: Number.POSITIVE_INFINITY,
      actions: [
        { label: 'deploymentSwitcher.reload', onClick: expect.any(Function) },
      ],
    })
    toast?.actions[0]?.onClick()
    expect(reload).toHaveBeenCalledOnce()
    store.bootDeployment = {
      deployment_id: 'dep-1',
      release_id: 'r-1',
      build_id: 'b-1',
      build_name: 'Build',
      release_version: 1,
      status: 'ready',
      can_start: false,
      created_at: '',
    }
    await nextTick()
    expect(app.setup).toHaveBeenCalledOnce()
  })

  it('shows no lookup toast when the lookup settles the boot source', async () => {
    const store = useDeploymentPickStore()
    vi.spyOn(store, 'loadOnce').mockImplementation(async () => {
      store.bootDeployment = null
    })
    await mountGraphCanvas()
    await vi.waitFor(() => expect(app.setup).toHaveBeenCalledOnce())
    expect(getActivePinia()?.state.value.toast?.toasts ?? []).toEqual([])
  })

  it('does not wait for a deployment lookup on a local build', async () => {
    distribution.isCloud = false
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
      new Promise(() => {}),
    )
    await mountGraphCanvas()
    expect(app.setup).toHaveBeenCalledOnce()
    expect(useDeploymentPickStore().loadOnce).not.toHaveBeenCalled()
  })

  async function mountWithUnansweredProjects(type: 'personal' | 'team') {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-1',
      activeWorkspace: { id: 'ws-1', type },
    })
    vi.spyOn(projectsApi, 'list').mockReturnValue(new Promise(() => {}))
    void useProjectsStore().load()
    await mountGraphCanvas()
  }

  it('loads extensions without waiting for projects in a personal workspace', async () => {
    await mountWithUnansweredProjects('personal')
    await vi.advanceTimersByTimeAsync(0)

    expect(loadExtensions).toHaveBeenCalledOnce()
  })

  it('holds extensions back briefly in a team workspace', async () => {
    await mountWithUnansweredProjects('team')
    await vi.advanceTimersByTimeAsync(BOOT_PROJECT_WAIT_MS - 1)
    expect(loadExtensions).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(loadExtensions).toHaveBeenCalledOnce()
  })

  it('boots on Comfy Cloud models if the deployment lookup never settles', async () => {
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
      new Promise(() => {}),
    )
    await mountGraphCanvas()
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS - 1)
    expect(app.setup).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(getActivePinia()?.state.value.toast?.toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'error',
          title: 'deploymentSwitcher.lookupUnavailable',
        }),
      ]),
    )
    expect(useDeploymentPickStore().bootDeployment).toBeNull()
    await vi.waitFor(() => expect(app.setup).toHaveBeenCalledOnce())
    expect(mocks.initializeWorkflow).toHaveBeenCalledOnce()
  })

  it('leaves a Workspace launch unattributed when its deployment boot cannot be confirmed', async () => {
    const entry = createWorkspaceRunEntry()
    entry.capture(
      new URL(
        'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace',
      ),
    )
    const bind = vi
      .spyOn(workspaceRunEntry, 'bind')
      .mockImplementation(entry.bind)
    const replaceHistory = vi
      .spyOn(window.history, 'replaceState')
      .mockImplementation(() => {})
    vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
      new Promise<void>(() => {}),
    )
    const instanceId = 'workspace-workflow'
    vi.mocked(app.setup).mockImplementation(async (canvas) => {
      app.canvas.canvas = canvas
      setRootGraph(new LGraph())
      useWorkflowStore().activeWorkflow = fromPartial({ instanceId })
    })

    await mountGraphCanvas()
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)

    await vi.waitFor(() => expect(bind).toHaveBeenCalledOnce())
    expect(useDeploymentPickStore().bootDeployment).toBeNull()
    expect(replaceHistory).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceRunEntryConsumed: true }),
      '',
    )
    expect(entry.forRun(instanceId, app.rootGraph)).toBeUndefined()
  })

  it('boots on the deployment when the lookup answers slowly', async () => {
    const store = useDeploymentPickStore()
    const deployment = {
      deployment_id: 'dep-1',
      release_id: 'r-1',
      build_id: 'b-1',
      build_name: 'Build',
      release_version: 1,
      status: 'ready',
      can_start: false,
      created_at: '',
    } as const
    vi.spyOn(store, 'loadOnce').mockReturnValue(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          store.bootDeployment = deployment
          resolve()
        }, 3_000)
      }),
    )
    let bootedOn: unknown = 'not booted'
    vi.mocked(app.setup).mockImplementation(async () => {
      bootedOn = store.bootDeployment
    })
    await mountGraphCanvas()
    await vi.advanceTimersByTimeAsync(2_999)
    expect(app.setup).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)

    expect(app.setup).toHaveBeenCalledOnce()
    expect(bootedOn).toEqual(deployment)
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS)
    expect(store.bootDeployment).toEqual(deployment)
    expect(app.setup).toHaveBeenCalledOnce()
    expect(mocks.initializeWorkflow).toHaveBeenCalledOnce()
    expect(getActivePinia()?.state.value.toast?.toasts ?? []).toEqual([])
  })
})

describe('GraphCanvas project switcher placement', () => {
  const overlayStubs = {
    LiteGraphCanvasSplitterOverlay: {
      template: '<div><slot name="workflow-tabs" /></div>',
    },
    ProjectSwitcher: {
      props: ['showDivider'],
      template:
        '<div data-testid="project-switcher-stub" :data-show-divider="String(showDivider)" />',
    },
    WorkflowTabs: {
      template: '<div data-testid="workflow-tabs-stub" />',
    },
  }

  async function mountWithPlacement({
    position,
    available,
    focusMode = false,
  }: {
    position: 'Topbar' | 'Sidebar'
    available: boolean
    focusMode?: boolean
  }) {
    useSettingStore().settingValues['Comfy.Workflow.WorkflowTabsPosition'] =
      position
    useWorkspaceStore().focusMode = focusMode
    if (available) {
      vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
      await useProjectsStore().load()
    }
    await mountGraphCanvas(overlayStubs)
  }

  it('renders the switcher inside the top-bar tabs container when position is Topbar', async () => {
    await mountWithPlacement({ position: 'Topbar', available: true })

    const row = screen.getByTestId('topbar-workflow-tabs')
    expect(row).toContainElement(screen.getByTestId('project-switcher-stub'))
    expect(screen.getByTestId('project-switcher-stub')).toHaveAttribute(
      'data-show-divider',
      'true',
    )
    expect(row).toContainElement(screen.getByTestId('workflow-tabs-stub'))
  })

  it('renders the switcher in its own top row without tabs when position is Sidebar', async () => {
    await mountWithPlacement({ position: 'Sidebar', available: true })

    const row = screen.getByTestId('topbar-project-switcher')
    expect(row).toContainElement(screen.getByTestId('project-switcher-stub'))
    expect(screen.getByTestId('project-switcher-stub')).toHaveAttribute(
      'data-show-divider',
      'false',
    )
    expect(screen.queryByTestId('topbar-workflow-tabs')).not.toBeInTheDocument()
    expect(screen.queryByTestId('workflow-tabs-stub')).not.toBeInTheDocument()
  })

  it('renders no top row when projects are unavailable and position is Sidebar', async () => {
    await mountWithPlacement({ position: 'Sidebar', available: false })

    expect(
      screen.queryByTestId('topbar-project-switcher'),
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId('topbar-workflow-tabs')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('project-switcher-stub'),
    ).not.toBeInTheDocument()
  })

  it('renders no switcher when projects are unavailable and position is Topbar', async () => {
    await mountGraphCanvas({
      LiteGraphCanvasSplitterOverlay:
        overlayStubs.LiteGraphCanvasSplitterOverlay,
      ProjectSwitcher: false,
      WorkflowTabs: overlayStubs.WorkflowTabs,
    })

    expect(screen.getByTestId('topbar-workflow-tabs')).toBeInTheDocument()
    expect(screen.queryByTestId('project-switcher')).not.toBeInTheDocument()
  })

  it('renders nothing in focus mode', async () => {
    await mountWithPlacement({
      position: 'Topbar',
      available: true,
      focusMode: true,
    })

    expect(screen.queryByTestId('topbar-workflow-tabs')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('topbar-project-switcher'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('project-switcher-stub'),
    ).not.toBeInTheDocument()
  })
})

describe('GraphCanvas run error diagnostics', () => {
  it('flags the node errors recorded on the graph shown when it mounts', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Errored node')
    graph.add(node)
    useExecutionErrorStore().recordNodeErrors(toRootGraphId(graph.id), {
      [String(node.id)]: nodeError([validationError('required_input_missing')]),
    })
    useCanvasStore().currentGraph = graph

    await mountGraphCanvas()

    expect(node.has_errors).toBe(true)
  })

  it('closes the error overlay when the canvas shows another root graph', async () => {
    await mountGraphCanvas()
    const errored = new LGraph()
    useCanvasStore().currentGraph = errored
    await nextTick()
    useErrorOverlayStore().showErrorOverlay(toRootGraphId(errored.id))

    useCanvasStore().currentGraph = new LGraph()
    await nextTick()
    useCanvasStore().currentGraph = errored
    await nextTick()

    expect(
      useErrorOverlayStore().isErrorOverlayOpenFor(toRootGraphId(errored.id)),
    ).toBe(false)
  })

  it("keeps a background root graph's overlay open for when the user returns", async () => {
    await mountGraphCanvas()
    const background = new LGraph()
    const viewed = new LGraph()
    useCanvasStore().currentGraph = viewed
    await nextTick()

    useErrorOverlayStore().showErrorOverlay(toRootGraphId(background.id))
    useCanvasStore().currentGraph = background
    await nextTick()

    expect(
      useErrorOverlayStore().isErrorOverlayOpenFor(
        toRootGraphId(background.id),
      ),
    ).toBe(true)
  })
})

describe('GraphCanvas Comfy menu placement', () => {
  const placementStubs = {
    LiteGraphCanvasSplitterOverlay: {
      template:
        '<div><slot name="workflow-tabs" /><slot name="side-toolbar" /></div>',
    },
    SideToolbar: {
      props: ['hideMenuButton'],
      template:
        '<div data-testid="side-toolbar-stub" :data-hide-menu-button="String(hideMenuButton)" />',
    },
  }

  async function mountWithLayout({
    location = 'left',
    style = 'connected',
    tabs = 'Topbar',
    pickingNodes = false,
  }: {
    location?: 'left' | 'right'
    style?: 'connected' | 'floating'
    tabs?: 'Topbar' | 'Sidebar'
    pickingNodes?: boolean
  } = {}) {
    const settings = useSettingStore().settingValues
    settings['Comfy.Sidebar.Location'] = location
    settings['Comfy.Sidebar.Style'] = style
    settings['Comfy.Workflow.WorkflowTabsPosition'] = tabs
    useCanvasStore().isPickingNodes = pickingNodes
    await mountGraphCanvas(placementStubs)
  }

  it('puts the menu in the top-left corner above a connected sidebar on the left', async () => {
    await mountWithLayout()

    expect(screen.getByTestId('topbar-workflow-tabs')).toContainElement(
      screen.getByTestId('topbar-comfy-menu-corner'),
    )
    expect(screen.getByTestId('side-toolbar-stub')).toHaveAttribute(
      'data-hide-menu-button',
      'true',
    )
  })

  it.for([
    { layout: 'a floating sidebar', style: 'floating' as const },
    { layout: 'a sidebar on the right', location: 'right' as const },
    { layout: 'workflow tabs in the sidebar', tabs: 'Sidebar' as const },
  ])('keeps the menu in the sidebar with $layout', async (layout) => {
    await mountWithLayout(layout)

    expect(
      screen.queryByTestId('topbar-comfy-menu-corner'),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('side-toolbar-stub')).toHaveAttribute(
      'data-hide-menu-button',
      'false',
    )
  })

  it('hides the corner menu and ignores it while nodes are being picked', async () => {
    await mountWithLayout({ pickingNodes: true })

    const corner = screen.getByTestId('topbar-comfy-menu-corner')
    expect(corner).toHaveAttribute('inert')
    expect(corner).toHaveAttribute('aria-hidden', 'true')
  })
})
