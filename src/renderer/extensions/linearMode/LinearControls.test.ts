import type { NodeError } from '@comfyorg/api-client/types'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import * as distributionModule from '@/platform/distribution/types'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useDeploymentSelection } from '@/platform/workspace/ports/deploymentSelection'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import LinearControls from '@/renderer/extensions/linearMode/LinearControls.vue'
import { LINEAR_RUN_ERROR_WARNING_DESCRIPTION_ID } from '@/renderer/extensions/linearMode/linearRunErrorWarningIds'
import { app } from '@/scripts/app'
import { useAppModeStore } from '@/stores/appModeStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

const overlayMock = vi.hoisted(() => ({
  overlayMessage: 'KSampler is missing a required input: model',
  overlayTitle: 'Required input missing',
}))

const distributionMock = vi.hoisted(() => ({ isCloud: true }))

const guestMock = vi.hoisted(() => ({ blocked: false, asked: 0 }))

vi.mock(import('@/platform/cloud/signedOutPreview/signUpGate'), () => ({
  blockForSignUp: () => {
    guestMock.asked += 1
    return guestMock.blocked
  },
}))

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/workspace/ports/deploymentSelection'), { spy: true })
vi.mock(import('@/platform/workspace/ports/workspaceIdentity'), { spy: true })
vi.mock(import('@/scripts/app'))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/distribution/types'), { spy: true })

vi.mock<unknown>(
  import('@/platform/workflowErrors/overlay/useErrorOverlayState'),
  () => ({
    useErrorOverlayState: () => ({
      overlayMessage: overlayMock.overlayMessage,
      overlayTitle: overlayMock.overlayTitle,
    }),
  }),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      linearMode: {
        error: {
          goto: 'Show errors in graph',
        },
        mobileNoWorkflow: 'No workflow',
        inputDownloads: {
          downloading:
            'Downloading {count} starter input | Downloading {count} starter inputs',
          finalizing: 'Preparing downloaded starter inputs',
        },
        runCount: 'Run count',
        viewJob: 'View job',
      },
      menu: {
        run: 'Run',
      },
      menuLabels: {
        publish: 'Publish',
      },
      queue: {
        jobAddedToQueue: 'Job added to queue',
        jobQueueing: 'Queueing',
      },
    },
  },
})

const nodeErrors: Record<string, NodeError> = {
  '1': {
    class_type: 'TestNode',
    dependent_outputs: [],
    errors: [
      {
        type: 'required_input_missing',
        message: 'Missing input',
        details: '',
        extra_info: { input_name: 'prompt' },
      },
    ],
  },
}

const missingModelCandidate: MissingModelCandidate = {
  nodeId: '1',
  nodeType: 'CheckpointLoaderSimple',
  widgetName: 'ckpt_name',
  isAssetSupported: false,
  name: 'missing.safetensors',
  isMissing: true,
}

const missingMediaCandidate: MissingMediaCandidate = {
  nodeId: '2',
  nodeType: 'LoadImage',
  widgetName: 'image',
  mediaType: 'image',
  name: 'missing.png',
  isMissing: true,
}

type MissingResource = 'nodes' | 'models' | 'media'

function viewedRootGraphId() {
  return toRootGraphId(app.rootGraph.id)
}

function renderControls({
  hasError = false,
  missingResource,
  canRunWorkflows = true,
  showsSubscribeToRunPrompt = false,
  mobile = false,
  realWidgets = false,
}: {
  hasError?: boolean
  missingResource?: MissingResource
  canRunWorkflows?: boolean
  showsSubscribeToRunPrompt?: boolean
  mobile?: boolean
  realWidgets?: boolean
} = {}) {
  const billing = useBillingContext()
  billing.canRunWorkflows = computed(() => canRunWorkflows)
  billing.showsSubscribeToRunPrompt = computed(() => showsSubscribeToRunPrompt)
  vi.mocked(useBillingContext).mockReturnValue(billing)

  const pinia = getActivePinia()!

  useAppModeStore().selectedOutputs = [toNodeId(1)]
  useCanvasStore().currentGraph = app.rootGraph
  const rootId = viewedRootGraphId()
  if (hasError) {
    useExecutionErrorStore().recordNodeErrors(rootId, nodeErrors)
  }
  if (missingResource === 'nodes') {
    useMissingNodesErrorStore().setMissingNodeTypes(rootId, ['MissingNode'])
  } else if (missingResource === 'models') {
    useMissingModelStore().setMissingModels(rootId, [missingModelCandidate])
  } else if (missingResource === 'media') {
    useMissingMediaStore().setMissingMedia(rootId, [missingMediaCandidate])
  }

  const toastTarget = document.createElement('div')

  return render(
    () =>
      h(TooltipProvider, { delayDuration: 0 }, () =>
        h(LinearControls, { mobile, toastTo: toastTarget }),
      ),
    {
      global: {
        plugins: [pinia, i18n],
        stubs: {
          AppModeWidgetList: !realWidgets,
          Loader: true,
          PartnerNodesList: true,
          ScrubableNumberInput: true,
          FreeTierQuota: true,
          SubscribeToRunButton: {
            template: '<button data-testid="subscribe-to-run-button" />',
          },
        },
      },
    },
  )
}

function getRunButtonIcon() {
  return screen.getByTestId('linear-run-button-icon')
}

function clearMissingResource(resource: MissingResource) {
  const rootId = viewedRootGraphId()
  if (resource === 'nodes') {
    useMissingNodesErrorStore().setMissingNodeTypes(rootId, [])
  } else if (resource === 'models') {
    useMissingModelStore().setMissingModels(rootId, [])
  } else {
    useMissingMediaStore().setMissingMedia(rootId, [])
  }
}

describe('LinearControls', () => {
  beforeEach(() => {
    distributionMock.isCloud = true
    vi.spyOn(distributionModule, 'isCloud', 'get').mockImplementation(
      () => distributionMock.isCloud,
    )
    useTemplateInputDownloadStore().clear()
    overlayMock.overlayMessage = 'KSampler is missing a required input: model'
    overlayMock.overlayTitle = 'Required input missing'
    guestMock.blocked = false
    guestMock.asked = 0
  })

  it.for([
    { mobile: false, subscribe: false, action: 'run' },
    { mobile: false, subscribe: true, action: 'subscribe' },
    { mobile: true, subscribe: false, action: 'run' },
    { mobile: true, subscribe: true, action: 'subscribe' },
  ])(
    'reports one $action view for the selected deployment with mobile=$mobile',
    async ({ mobile, subscribe, action }) => {
      vi.stubEnv('VITE_DEPLOYMENT_RUN_ELIGIBILITY', 'true')
      vi.mocked(useFeatureFlags().flags).customDeploymentsEditorEnabled = true
      vi.mocked(useWorkspaceIdentity).mockReturnValue(
        fromPartial({ activeWorkspaceId: 'ws-1' }),
      )
      vi.mocked(useDeploymentSelection).mockReturnValue(
        fromPartial({ ready: true, target: 'dep-1' }),
      )

      renderControls({
        mobile,
        canRunWorkflows: false,
        showsSubscribeToRunPrompt: subscribe,
      })
      await nextTick()

      const track = vi.mocked(useTelemetry()!.trackCustomDeploymentEvent)
      expect(track.mock.calls.map(([event]) => event)).toEqual([
        {
          name: 'platform:editor_deployment_action_shown',
          properties: {
            workspace_id: 'ws-1',
            deployment_id: 'dep-1',
            action,
          },
        },
      ])
    },
  )

  it('asks a signed-out guest to sign up instead of queueing a run', async () => {
    guestMock.blocked = true
    const execute = vi.spyOn(useCommandStore(), 'execute')
    const user = userEvent.setup()

    renderControls()
    await user.click(screen.getByRole('button', { name: 'Run' }))

    expect(guestMock.asked).toBe(1)
    expect(execute).not.toHaveBeenCalled()
  })

  it('shows a selected widget value on hover inside the App controls', async () => {
    useSettingStore().settingValues['Comfy.EnableTooltips'] = true
    const node = new LGraphNode('Prompt', 'TestNode')
    app.rootGraph.add(node)
    const value = 'A detailed prompt shown by the App widget tooltip'
    node.addWidget('text', 'prompt', value, 'prompt')
    useCanvasStore().canvas = app.canvas
    useCanvasStore().linearMode = true
    useAppModeStore().selectedInputs = [
      [widgetId(app.rootGraph.id, node.id, 'prompt'), 'prompt'],
    ]
    const user = userEvent.setup()

    renderControls({ realWidgets: true })
    await user.hover(await screen.findByRole('textbox', { name: 'prompt' }))

    expect(await screen.findByRole('tooltip')).toHaveTextContent(value)
  })

  it('shows an indeterminate bar when a download reports no progress', () => {
    useTemplateInputDownloadStore().updateProgress({
      downloadId: 'download-1',
      filename: missingMediaCandidate.name,
      progress: Number.NaN,
      status: 'downloading',
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }],
    })

    renderControls({ missingResource: 'media' })

    const status = screen.getByTestId('linear-input-download-status')
    expect(within(status).getByRole('progressbar')).not.toHaveAttribute(
      'aria-valuenow',
    )
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
  })

  it('reports finalizing once a download completes, with Run still blocked', () => {
    useTemplateInputDownloadStore().updateProgress({
      downloadId: 'download-1',
      filename: missingMediaCandidate.name,
      progress: 1,
      status: 'completed',
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }],
    })

    renderControls({ missingResource: 'media' })

    const status = screen.getByTestId('linear-input-download-status')
    expect(status).toHaveTextContent('Preparing downloaded starter inputs')
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
  })

  it('shows required template input progress and blocks Run until graph hydration', () => {
    useTemplateInputDownloadStore().updateProgress({
      downloadId: 'download-1',
      filename: missingMediaCandidate.name,
      progress: 0.42,
      status: 'downloading',
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }],
    })

    renderControls({ missingResource: 'media' })

    const status = screen.getByTestId('linear-input-download-status')
    expect(status).toHaveTextContent('Downloading 1 starter input')
    expect(within(status).getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '42',
    )
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
  })

  it.for([
    { label: 'desktop', mobile: false },
    { label: 'mobile', mobile: true },
  ])(
    'replaces the run button with the subscribe prompt in $label controls on Cloud',
    ({ mobile }) => {
      renderControls({ showsSubscribeToRunPrompt: true, mobile })

      expect(screen.getByTestId('subscribe-to-run-button')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Run' }),
      ).not.toBeInTheDocument()
    },
  )

  it.for([
    { label: 'desktop', mobile: false },
    { label: 'mobile', mobile: true },
  ])(
    'keeps the run button instead of the subscribe prompt in $label controls off Cloud',
    ({ mobile }) => {
      distributionMock.isCloud = false

      renderControls({ showsSubscribeToRunPrompt: true, mobile })

      expect(screen.getByRole('button', { name: 'Run' })).toBeInTheDocument()
      expect(
        screen.queryByTestId('subscribe-to-run-button'),
      ).not.toBeInTheDocument()
    },
  )

  it.for([
    { label: 'desktop', mobile: false },
    { label: 'mobile', mobile: true },
  ])('renders Run as the inverted button in $label controls', ({ mobile }) => {
    renderControls({ mobile })

    expect(screen.getByRole('button', { name: 'Run' })).toHaveAttribute(
      'data-variant',
      'inverted',
    )
  })

  it.for([
    { label: 'desktop', mobile: false },
    { label: 'mobile', mobile: true },
  ])('shows a workflow error warning in $label controls', ({ mobile }) => {
    renderControls({ hasError: true, mobile })

    const warning = screen.getByRole('status')
    expect(
      within(warning).getByText('Required input missing'),
    ).toBeInTheDocument()
    expect(
      within(warning).getByText('KSampler is missing a required input: model'),
    ).toBeInTheDocument()
    expect(
      within(warning).getByRole('button', { name: 'Show errors in graph' }),
    ).toBeInTheDocument()
    expect(within(warning).queryByLabelText('Close')).not.toBeInTheDocument()
    const runButton = screen.getByRole('button', { name: 'Run' })
    expect(runButton).toHaveAttribute(
      'aria-describedby',
      LINEAR_RUN_ERROR_WARNING_DESCRIPTION_ID,
    )
    const description = screen.getByTestId(
      'linear-validation-warning-description',
    )
    expect(description).toHaveAttribute(
      'id',
      LINEAR_RUN_ERROR_WARNING_DESCRIPTION_ID,
    )
    expect(description).toHaveTextContent('Required input missing')
    expect(description).toHaveTextContent(
      'KSampler is missing a required input: model',
    )
    expect(description).not.toHaveTextContent('Show errors in graph')
    expect(getRunButtonIcon()).toHaveClass('icon-[lucide--play]')
  })

  it.for([
    { label: 'nodes in desktop', missingResource: 'nodes', mobile: false },
    { label: 'models in mobile', missingResource: 'models', mobile: true },
    { label: 'media in desktop', missingResource: 'media', mobile: false },
  ] as const)(
    'clears the warning icon when missing $label are resolved',
    async ({ missingResource, mobile }) => {
      renderControls({ missingResource, mobile })

      expect(getRunButtonIcon()).toHaveClass('icon-[lucide--triangle-alert]')

      clearMissingResource(missingResource)
      await nextTick()

      expect(getRunButtonIcon()).toHaveClass('icon-[lucide--play]')
    },
  )

  it.for([
    { label: 'desktop', mobile: false },
    { label: 'mobile', mobile: true },
  ])(
    'does not show the workflow error warning in $label controls without graph errors',
    ({ mobile }) => {
      renderControls({ mobile })

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Show errors in graph' }),
      ).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Run' })).not.toHaveAttribute(
        'aria-describedby',
      )
    },
  )

  it.for([
    { label: 'desktop', mobile: false },
    { label: 'mobile', mobile: true },
  ])(
    'links Run to the workflow error in $label controls for an eligible deployment with no free runs',
    ({ mobile }) => {
      renderControls({ hasError: true, canRunWorkflows: false, mobile })

      expect(screen.getByRole('status')).toBeVisible()
      expect(screen.getByRole('button', { name: 'Run' })).toHaveAttribute(
        'aria-describedby',
        LINEAR_RUN_ERROR_WARNING_DESCRIPTION_ID,
      )
    },
  )

  it.for([
    { label: 'desktop', mobile: false },
    { label: 'mobile', mobile: true },
  ])(
    'does not show the workflow error warning in $label controls without an active subscription',
    ({ mobile }) => {
      renderControls({
        hasError: true,
        canRunWorkflows: false,
        showsSubscribeToRunPrompt: true,
        mobile,
      })

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    },
  )

  it('does not show the warning when the error copy is empty', () => {
    overlayMock.overlayMessage = ''

    renderControls({ hasError: true })

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run' })).not.toHaveAttribute(
      'aria-describedby',
    )
  })
})
