import type { ComfyDesktop2Bridge } from '@comfyorg/comfyui-desktop-bridge-types'
import type { ElectronAPI } from '@comfyorg/comfyui-electron-types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { runWhenGlobalIdle } from '@/base/common/async'
import { useServerReconnectLifecycle } from '@/composables/useServerReconnectLifecycle'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { loadTopUpDialogs } from '@/platform/billing/composables/useBillingDialogs'
import type * as DistributionTypes from '@/platform/distribution/types'
import { setupAutoQueueHandler } from '@/platform/queue/runtime/autoQueueService'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useVersionCompatibilityStore } from '@/platform/updates/common/versionCompatibilityStore'
import { syncCompletedTemplateInputsWithCurrentGraph } from '@/platform/workflow/templates/composables/useTemplateInputDownloadGraphSync'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { showMissingNodesNotice } from '@/platform/workflowErrors/nodeReplacement/missingNodesNotice'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { mockDeploymentListing } from '@/platform/workspace/__fixtures__/deploymentListing'
import { noticeMissingNodes } from '@/platform/workspace/noticeMissingNodes'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { api as apiMock } from '@/scripts/api'
import { app } from '@/scripts/app'
import { useExecutionStore } from '@/stores/executionStore'
import { useMenuItemStore } from '@/stores/menuItemStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

beforeEach(() => {
  distribution.isDesktop = false
  vi.stubGlobal('electronAPI', {
    changeTheme: vi.fn<ElectronAPI['changeTheme']>(),
    Events: {
      incrementUserProperty:
        vi.fn<ElectronAPI['Events']['incrementUserProperty']>(),
      trackEvent: vi.fn<ElectronAPI['Events']['trackEvent']>(),
    },
  })
  vi.mocked(apiMock.getHistory).mockResolvedValue([])
  vi.mocked(apiMock.getSystemStats).mockResolvedValue({
    system: {
      os: 'Linux',
      python_version: '3.11',
      embedded_python: false,
      comfyui_version: '1.0.0',
      pytorch_version: '2.3.0',
      argv: [],
      ram_total: 16000000000,
      ram_free: 8000000000,
    },
    devices: [],
  })
  vi.mocked(useVersionCompatibilityStore().initialize).mockResolvedValue(
    undefined,
  )
  vi.mocked(useExecutionStore().bindExecutionEvents).mockImplementation(
    () => {},
  )
  vi.mocked(useExecutionStore().unbindExecutionEvents).mockImplementation(
    () => {},
  )
  vi.mocked(useMenuItemStore().registerCoreMenuCommands).mockImplementation(
    () => {},
  )
})

const distribution = vi.hoisted(
  (): {
    isCloud: typeof DistributionTypes.isCloud
    isDesktop: typeof DistributionTypes.isDesktop
  } => ({
    isCloud: false,
    isDesktop: false,
  }),
)

const templateInputMock = vi.hoisted(() => ({
  completeGraphSync: vi.fn(),
  refreshBindings: vi.fn(),
  runMissingMediaPipeline: vi.fn(async () => undefined),
  scanCandidates: vi.fn(() => [
    {
      nodeId: '2',
      nodeType: 'LoadImage',
      widgetName: 'image',
      mediaType: 'image',
      name: 'subject.png',
      isMissing: true,
    },
  ]),
  stopProgress: vi.fn(),
  subscribeProgress:
    vi.fn<
      NonNullable<ComfyDesktop2Bridge['onTemplateInputDownloadProgress']>
    >(),
  updateProgress: vi.fn(),
}))

vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/workspace/api/workspaceApi'))
vi.mock(import('@/platform/workspace/noticeMissingNodes'), () => ({
  noticeMissingNodes: vi.fn(),
}))
vi.mock(import('firebase/auth'))

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    rootGraph: { getNodeById: vi.fn(), nodes: [] },
    reloadNodeDefs: vi.fn(async () => undefined),
    ui: {
      menuContainer: { style: { setProperty: vi.fn() } },
      restoreMenuPosition: vi.fn(),
    },
  },
}))

vi.mock(import('@/composables/sidebarTabs/registerCoreSidebarTabs'), () => ({
  registerCoreSidebarTabs: vi.fn(),
}))

vi.mock(
  import('@/composables/bottomPanelTabs/registerCoreBottomPanelTabs'),
  () => ({ registerCoreBottomPanelTabs: vi.fn(async () => {}) }),
)

vi.mock(import('@/composables/useServerReconnectLifecycle'), () => ({
  useServerReconnectLifecycle: vi.fn(),
}))

vi.mock(import('@/base/common/async'), () => ({ runWhenGlobalIdle: vi.fn() }))
vi.mock(import('@/platform/billing/composables/useBillingDialogs'))
vi.mock(import('@/composables/useBrowserTabTitle'), () => ({
  useBrowserTabTitle: vi.fn(),
}))
vi.mock(import('@/composables/useCoreCommands'), () => ({
  useCoreCommands: () => [],
}))
vi.mock(import('@/platform/queue/runtime/useQueuePolling'), () => ({
  useQueuePolling: vi.fn(),
}))
vi.mock(import('@/composables/useErrorHandling'))
vi.mock(import('@/composables/useProgressFavicon'), () => ({
  useProgressFavicon: vi.fn(),
}))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock<unknown>(
  import('@/platform/workflowErrors/missingMedia/missingMediaPipeline'),
  () => ({
    runMissingMediaPipeline: templateInputMock.runMissingMediaPipeline,
  }),
)
vi.mock<unknown>(
  import('@/platform/workflowErrors/missingMedia/missingMediaScan'),
  () => ({
    scanAllMediaCandidates: templateInputMock.scanCandidates,
  }),
)
vi.mock<unknown>(
  import('@/platform/workflow/templates/utils/refreshDownloadedTemplateInputBindings'),
  () => ({
    refreshDownloadedTemplateInputBindings: templateInputMock.refreshBindings,
  }),
)

vi.mock(import('@comfyorg/telemetry'))
vi.mock(
  import('@/platform/updates/common/useFrontendVersionMismatchWarning'),
  () => ({
    useFrontendVersionMismatchWarning: vi.fn(),
  }),
)

vi.mock(import('@/platform/queue/runtime/autoQueueService'), () => ({
  setupAutoQueueHandler: vi.fn(() => () => {}),
}))
vi.mock<unknown>(import('@/platform/keybindings/keybindingService'), () => ({
  useKeybindingService: () => ({
    registerCoreKeybindings: vi.fn(),
    registerUserKeybindings: vi.fn(),
    keybindHandler: vi.fn(),
  }),
}))

// Module-mock heavy child components so we don't pay their import cost.
const stubModule = { default: { template: '<div />' } }
vi.mock<unknown>(
  import('@/components/actionbar/PartnerNodesEducationCard.vue'),
  () => ({
    default: { template: '<div data-testid="education-card-stub" />' },
  }),
)
vi.mock<unknown>(import('@/components/graph/GraphCanvas.vue'), () => ({
  default: {
    emits: ['ready'],
    template:
      '<div data-testid="graph-canvas-stub"><button type="button" @click="$emit(\'ready\')">Graph ready</button></div>',
  },
}))
vi.mock<unknown>(import('@/views/LinearView.vue'), () => stubModule)
vi.mock<unknown>(
  import('@/platform/settings/components/SettingDialog.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/platform/assets/components/AssetBrowserModal.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/components/builder/BuilderToolbar.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/components/builder/BuilderMenu.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/components/builder/BuilderFooterToolbar.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/platform/customNodes/manager/components/ManagerProgressToast.vue'),

  () => stubModule,
)
vi.mock(
  import('@/platform/cloud/notification/composables/useDesktopCloudNotification'),
)
vi.mock<unknown>(
  import('@/platform/assets/components/ModelImportProgressDialog.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/platform/assets/components/AssetExportProgressDialog.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/platform/assets/lineage/HistoryExportProgressPanel.vue'),
  () => stubModule,
)
vi.mock<unknown>(import('@/components/MenuHamburger.vue'), () => stubModule)
vi.mock<unknown>(
  import('@/platform/workflow/management/components/UnloadWindowConfirmDialog.vue'),
  () => stubModule,
)
vi.mock<unknown>(
  import('@/renderer/extensions/firstRunTour/FirstRunTour.vue'),

  () => stubModule,
)

// Imported at module scope, not inside the test. `vi.mock` is hoisted above
// every import, so the stubs above still apply — but compiling GraphView.vue
// and its import graph costs seconds, and awaited inside a test body that is
// billed against the 5 s test timeout. That is what failed this test under a
// loaded worker pool while it passed in isolation (#14666).
const { default: GraphView } = await import('./GraphView.vue')

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: {} } })

describe('GraphView - reconnect wiring', () => {
  beforeEach(() => {
    templateInputMock.subscribeProgress.mockReturnValue(
      templateInputMock.stopProgress,
    )
    const inputStore = useTemplateInputDownloadStore()
    vi.mocked(inputStore.completeGraphSync).mockImplementation(
      templateInputMock.completeGraphSync,
    )
    vi.mocked(inputStore.updateProgress).mockImplementation(
      templateInputMock.updateProgress,
    )
  })

  it('starts the server reconnect lifecycle once', () => {
    vi.mocked(useServerReconnectLifecycle).mockClear()

    render(GraphView, { global: { plugins: [i18n] } })

    expect(useServerReconnectLifecycle).toHaveBeenCalledOnce()
  })

  it('stops auto-queue handling when the view unmounts', () => {
    const stopAutoQueue = vi.fn()
    vi.mocked(setupAutoQueueHandler).mockReturnValueOnce(stopAutoQueue)
    const { unmount } = render(GraphView, { global: { plugins: [i18n] } })

    expect(stopAutoQueue).not.toHaveBeenCalled()
    unmount()

    expect(stopAutoQueue).toHaveBeenCalledOnce()
  })

  it.for([
    { name: 'native localhost Desktop', legacyDesktop: false },
    { name: 'legacy Desktop', legacyDesktop: true },
  ])(
    'reconciles a completed template input without a page refresh on $name',
    async ({ legacyDesktop }) => {
      distribution.isDesktop = legacyDesktop
      vi.stubGlobal('__comfyDesktop2', {
        isRemote: () => false,
        onTemplateInputDownloadProgress: templateInputMock.subscribeProgress,
      } satisfies ComfyDesktop2Bridge)
      render(GraphView, { global: { plugins: [i18n] } })

      const listener = templateInputMock.subscribeProgress.mock.calls[0]?.[0]
      assert.exists(listener)

      listener({
        downloadId: 'download-1',
        filename: 'subject.png',
        progress: 1,
        status: 'completed',
        templateInputs: [{ templateId: 'starter-detail', assetId: 'subject' }],
      })

      await waitFor(() => {
        expect(templateInputMock.runMissingMediaPipeline).toHaveBeenCalledOnce()
      })
      expect(templateInputMock.updateProgress).toHaveBeenCalledOnce()
      expect(templateInputMock.refreshBindings).toHaveBeenCalledOnce()
      expect(templateInputMock.completeGraphSync).toHaveBeenCalledWith([
        'subject.png',
      ])
    },
  )

  it('releases a completed template input when the graph refresh fails', async () => {
    vi.stubGlobal('__comfyDesktop2', {
      isRemote: () => false,
      onTemplateInputDownloadProgress: templateInputMock.subscribeProgress,
    } satisfies ComfyDesktop2Bridge)
    vi.mocked(app.reloadNodeDefs).mockRejectedValueOnce(
      new Error('reload failed'),
    )
    render(GraphView, { global: { plugins: [i18n] } })

    const listener = templateInputMock.subscribeProgress.mock.calls[0]?.[0]
    assert.exists(listener)
    listener({
      downloadId: 'download-1',
      filename: 'subject.png',
      progress: 1,
      status: 'completed',
      templateInputs: [],
    })

    await waitFor(() => {
      expect(templateInputMock.completeGraphSync).toHaveBeenCalledWith([
        'subject.png',
      ])
    })
    expect(templateInputMock.refreshBindings).not.toHaveBeenCalled()
  })

  it('stops native input tracking and pending graph refresh when the view unmounts', async () => {
    vi.stubGlobal('__comfyDesktop2', {
      isRemote: () => false,
      onTemplateInputDownloadProgress: templateInputMock.subscribeProgress,
    } satisfies ComfyDesktop2Bridge)
    const { unmount } = render(GraphView, { global: { plugins: [i18n] } })
    const inputStore = useTemplateInputDownloadStore()
    const listener = templateInputMock.subscribeProgress.mock.calls[0]?.[0]
    assert.exists(listener)

    listener({
      downloadId: 'download-1',
      filename: 'subject.png',
      progress: 1,
      status: 'completed',
      templateInputs: [],
    })
    unmount()
    await syncCompletedTemplateInputsWithCurrentGraph()

    expect(templateInputMock.stopProgress).toHaveBeenCalledOnce()
    expect(inputStore.clear).toHaveBeenCalledOnce()
    expect(app.reloadNodeDefs).not.toHaveBeenCalled()
    expect(templateInputMock.refreshBindings).not.toHaveBeenCalled()
  })

  it.for([
    {
      name: 'host detection is malformed',
      bridge: { isRemote: false },
    },
    {
      name: 'host detection throws',
      bridge: {
        isRemote: () => {
          throw new Error('Host detection failed')
        },
      },
    },
    {
      name: 'progress registration is malformed',
      bridge: { isRemote: () => false, onTemplateInputDownloadProgress: true },
    },
    {
      name: 'progress registration throws',
      bridge: {
        isRemote: () => false,
        onTemplateInputDownloadProgress: () => {
          throw new Error('Progress registration failed')
        },
      },
    },
  ])('keeps the graph usable when native $name', ({ bridge }) => {
    vi.stubGlobal('__comfyDesktop2', bridge)
    const { unmount } = render(GraphView, { global: { plugins: [i18n] } })

    expect(screen.getByTestId('graph-canvas-stub')).toBeInTheDocument()
    expect(
      vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, context]) =>
            context.errorType === 'workflow_template_input_tracking_failed',
        ),
    ).toEqual([
      [
        expect.any(Error),
        {
          surface: 'graph',
          errorType: 'workflow_template_input_tracking_failed',
          level: 'warning',
        },
      ],
    ])
    expect(templateInputMock.updateProgress).not.toHaveBeenCalled()

    unmount()
    expect(useTemplateInputDownloadStore().clear).toHaveBeenCalledOnce()
    expect(templateInputMock.stopProgress).not.toHaveBeenCalled()
  })

  it.for([
    {
      name: 'ordinary local web',
      nativeHost: false,
      remote: undefined,
      remoteFlag: undefined,
    },
    {
      name: 'remote Desktop',
      nativeHost: true,
      remote: () => true,
      remoteFlag: undefined,
    },
    {
      name: 'older remote Desktop',
      nativeHost: true,
      remote: undefined,
      remoteFlag: true,
    },
  ])(
    'does not track native input downloads on $name',
    ({ nativeHost, remote, remoteFlag }) => {
      const bridge: ComfyDesktop2Bridge = {
        isRemote: remote,
        onTemplateInputDownloadProgress: templateInputMock.subscribeProgress,
      }
      vi.stubGlobal('__comfyDesktop2', nativeHost ? bridge : undefined)
      vi.stubGlobal('__comfyDesktop2Remote', remoteFlag)
      const { unmount } = render(GraphView, { global: { plugins: [i18n] } })

      expect(templateInputMock.subscribeProgress).not.toHaveBeenCalled()
      expect(templateInputMock.updateProgress).not.toHaveBeenCalled()
      unmount()
      expect(templateInputMock.stopProgress).not.toHaveBeenCalled()
    },
  )
})

describe('GraphView - output assets refresh', () => {
  it('reloads output assets on execution_success while the assets sidebar is inactive', async () => {
    render(GraphView, { global: { plugins: [i18n] } })

    useSidebarTabStore().activeSidebarTabId = null
    const loadNew = vi.spyOn(useAssetsStore().outputAssets, 'loadNew')

    const apiEvents: EventTarget = apiMock
    apiEvents.dispatchEvent(new Event('execution_success'))

    await waitFor(() => expect(loadNew).toHaveBeenCalledTimes(1))
  })

  it('reloads the queue and output assets once on the status sent after a reconnect, not when the socket drops', async () => {
    render(GraphView, { global: { plugins: [i18n] } })
    const loadNew = vi
      .spyOn(useAssetsStore().outputAssets, 'loadNew')
      .mockResolvedValue(undefined)
    const updateQueue = vi
      .spyOn(useQueueStore(), 'update')
      .mockResolvedValue(undefined)

    apiMock.dispatchCustomEvent('status', null)
    await vi.advanceTimersByTimeAsync(0)
    expect(updateQueue).not.toHaveBeenCalled()
    expect(loadNew).not.toHaveBeenCalled()

    apiMock.dispatchCustomEvent('status', {
      exec_info: { queue_remaining: 0 },
    })
    await waitFor(() => expect(loadNew).toHaveBeenCalledTimes(1))
    expect(updateQueue).toHaveBeenCalledTimes(1)
  })
})

describe('GraphView - partner nodes education card', () => {
  afterEach(() => {
    distribution.isCloud = false
  })

  it('mounts the card on local builds', () => {
    render(GraphView, { global: { plugins: [i18n] } })

    expect(screen.getByTestId('education-card-stub')).toBeInTheDocument()
  })

  it('never mounts the card on cloud', () => {
    distribution.isCloud = true

    render(GraphView, { global: { plugins: [i18n] } })

    expect(screen.queryByTestId('education-card-stub')).not.toBeInTheDocument()
  })
})

describe('GraphView - ended credit notice', () => {
  afterEach(() => {
    distribution.isCloud = false
  })

  it('passes the ended copy only while the Cloud flag is on', async () => {
    distribution.isCloud = true
    const config = useRemoteConfigStore()
    render(GraphView, {
      global: {
        plugins: [i18n],
        stubs: {
          StarterCreditBanner: {
            props: ['ended'],
            template: '<span>{{ ended }}</span>',
          },
        },
      },
    })
    expect(screen.queryByText('deploymentEndedCredit')).not.toBeInTheDocument()
    config.acceptConfig({ deployment_ended_credit_banner: true }, true)
    expect(await screen.findByText('deploymentEndedCredit')).toBeInTheDocument()
    config.acceptConfig({ deployment_ended_credit_banner: false }, true)
    await waitFor(() =>
      expect(
        screen.queryByText('deploymentEndedCredit'),
      ).not.toBeInTheDocument(),
    )
  })
})

describe('GraphView - deployment pick at startup', () => {
  const pickGone = 'The deployment you picked no longer exists.'

  beforeEach(() => {
    mockDeploymentListing({
      items: [],
      builds_visible: true,
      pick_required: false,
      gone_picked_deployment_id: 'dep-gone',
    })
    vi.spyOn(useDeploymentPickStore(), 'loadOnce')
  })

  afterEach(() => {
    distribution.isCloud = false
  })

  it("warns on Cloud that this browser's picked deployment is gone, without opening the account menu", async () => {
    distribution.isCloud = true

    render(GraphView, { global: { plugins: [i18n] } })

    expect(await screen.findByText(pickGone)).toBeInTheDocument()
  })

  it('does not look up the deployment on a local build', () => {
    render(GraphView, { global: { plugins: [i18n] } })

    expect(useDeploymentPickStore().loadOnce).not.toHaveBeenCalled()
    expect(screen.queryByText(pickGone)).toBeNull()
  })
})

describe('GraphView - missing nodes notice', () => {
  const nodeTypes: MissingNodeType[] = [
    { type: 'BiRefNet', cnrId: 'comfyui-birefnet', isReplaceable: false },
  ]
  const rootGraphId = toRootGraphId('3d9a7b2c-1e4f-4c5d-8a6b-7c8d9e0f1a2b')

  afterEach(() => {
    distribution.isCloud = false
  })

  it('hands the missing nodes of a workflow just opened to the deployment offer on Cloud', () => {
    distribution.isCloud = true
    render(GraphView, { global: { plugins: [i18n] } })

    showMissingNodesNotice(rootGraphId, nodeTypes)

    expect(noticeMissingNodes).toHaveBeenCalledWith(
      rootGraphId,
      nodeTypes,
      {
        markFor: expect.any(Function),
        failedCheckNodeTypes: expect.any(Function),
        retryPending: expect.any(Function),
      },
      'brought_in',
    )
  })

  it('tells the deployment offer when a workflow was reopened', () => {
    distribution.isCloud = true
    render(GraphView, { global: { plugins: [i18n] } })

    showMissingNodesNotice(rootGraphId, nodeTypes, 'reopened')

    expect(noticeMissingNodes).toHaveBeenCalledWith(
      rootGraphId,
      nodeTypes,
      {
        markFor: expect.any(Function),
        failedCheckNodeTypes: expect.any(Function),
        retryPending: expect.any(Function),
      },
      'reopened',
    )
  })

  it('shows only the error overlay on a local build', () => {
    render(GraphView, { global: { plugins: [i18n] } })

    useMissingNodesErrorStore().surfaceMissingNodes(rootGraphId, nodeTypes)
    showMissingNodesNotice(rootGraphId, nodeTypes)

    expect(noticeMissingNodes).not.toHaveBeenCalled()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(rootGraphId)).toBe(true)
  })
})

describe('GraphView - shell layout telemetry', () => {
  afterEach(() => {
    distribution.isCloud = false
  })

  it.for([{ open: true }, { open: false }])(
    'reports the properties panel as open=$open once the graph is ready on Cloud',
    async ({ open }) => {
      distribution.isCloud = true
      vi.mocked(runWhenGlobalIdle).mockImplementation((callback) => {
        callback({ didTimeout: false, timeRemaining: () => 50 })
        return { dispose: () => {} }
      })
      useSettingStore().$patch({
        settingValues: {
          'Comfy.UseNewMenu': 'Top',
          'Comfy.RightSidePanel.IsOpen': open,
          'Comfy.Server.ServerConfigValues': {},
        },
      })
      render(GraphView, { global: { plugins: [i18n] } })

      await userEvent.click(screen.getByRole('button', { name: 'Graph ready' }))

      await waitFor(() =>
        expect(useTelemetry()?.trackShellLayout).toHaveBeenCalledWith(
          expect.objectContaining({ right_side_panel_open: open }),
        ),
      )
    },
  )
})

describe('GraphView - top-up dialog prefetch', () => {
  afterEach(() => {
    distribution.isCloud = false
  })

  it.for([
    { build: 'Cloud', isCloud: true, loads: 1 },
    { build: 'local', isCloud: false, loads: 0 },
  ])(
    'prefetches the top-up dialogs $loads time(s) once the browser idles after the graph is ready on a $build build',
    async ({ isCloud, loads }) => {
      distribution.isCloud = isCloud
      let runIdleWork: IdleRequestCallback | undefined
      vi.mocked(runWhenGlobalIdle).mockImplementation((callback) => {
        runIdleWork = callback
        return { dispose: () => {} }
      })
      useSettingStore().$patch({
        settingValues: { 'Comfy.Server.ServerConfigValues': {} },
      })
      render(GraphView, { global: { plugins: [i18n] } })

      await userEvent.click(screen.getByRole('button', { name: 'Graph ready' }))
      expect(loadTopUpDialogs).not.toHaveBeenCalled()

      assert.exists(runIdleWork)
      runIdleWork({ didTimeout: false, timeRemaining: () => 50 })

      expect(loadTopUpDialogs).toHaveBeenCalledTimes(loads)
    },
  )
})
