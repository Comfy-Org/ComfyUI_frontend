import type { NodeError } from '@comfyorg/api-client/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { LGraph } from '@comfyorg/litegraph/litegraph'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import type { AskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import '@/scripts/changeTracker'
import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import { downloadModel } from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import type { ErrorGroup } from '@/platform/workflowErrors/panel/types'
import type {
  MissingPackGroup,
  SwapNodeGroup,
} from '@/platform/workflowErrors/panel/useErrorGroups'
import { useIssuesToastBuildOffer } from '@/platform/workspace/composables/useIssuesToastBuildOffer'
import { issuesToastBuildOfferButton } from '@/platform/workspace/issuesToastBuildOfferButton'
import {
  trackBuildOfferClicked,
  trackBuildOfferShown,
} from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

import ErrorOverlay from './ErrorOverlay.vue'

const distribution = vi.hoisted(() => ({
  DISTRIBUTION: 'localhost' as const,
  isDesktop: false,
  isCloud: false,
  isNightly: false,
}))
vi.mock(import('@/platform/distribution/types'), () => distribution)

vi.mock(import('@/platform/workspace/composables/useIssuesToastBuildOffer'))
vi.mock(import('@/platform/workspace/platformFrame/customDeploymentTelemetry'))

type BuildOffer = ReturnType<typeof useIssuesToastBuildOffer>['offer']['value']

const ROOT = toRootGraphId('0f1e2d3c-4b5a-4968-8776-655443322110')

const buildOffer = ref<BuildOffer>(null)
const openBuildOffer = vi.fn()

const CLOUD_MISSING_NODES_MESSAGE =
  "Required custom nodes aren't supported on Cloud. Replace them with supported nodes."

const askAgentMock = {
  canAskAgent: ref(true),
  askAgentAboutIssues: vi.fn<AskAgentPort['askAgentAboutIssues']>(),
}

const mockErrorGroups = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return {
    allErrorGroups: ref<ErrorGroup[]>([]),
    missingPackGroups: ref<MissingPackGroup[]>([]),
    missingModelGroups: ref<MissingModelGroup[]>([]),
    missingMediaGroups: ref<MissingMediaGroup[]>([]),
    swapNodeGroups: ref<SwapNodeGroup[]>([]),
  }
})

const mockAllErrorGroups = mockErrorGroups.allErrorGroups

const missingPortrait = {
  nodeId: '3',
  nodeType: 'LoadImage',
  widgetName: 'image',
  mediaType: 'image' as const,
  name: 'portrait.png',
  isMissing: true,
}

vi.mock<unknown>(
  import('@/platform/workflowErrors/panel/useErrorGroups'),
  () => ({
    useErrorGroups: () => mockErrorGroups,
  }),
)

vi.mock(import('@/composables/graph/useNodeErrorFlagSync'), () => ({
  useNodeErrorFlagSync: vi.fn(),
}))

vi.mock(import('@/scripts/app'))

vi.mock(import('@/platform/workflowErrors/missingModel/missingModelDownload'), {
  spy: true,
})

vi.mock<unknown>(
  import('@comfyorg/litegraph/utils/graphTraversalUtil'),
  () => ({
    executionIdToNodeLocatorId: vi.fn((id: string) => id),
    getExecutionIdByNode: vi.fn(),
    getNodeByExecutionId: vi.fn(),
  }),
)

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        g: {
          close: 'Close',
          dismiss: 'Dismiss',
          error: 'Error',
          warning: 'Warning',
        },
        errorOverlay: {
          multipleIssueCount: '{count} issue found | {count} issues found',
          multipleIssuesMessage:
            'Resolve these issues before running the workflow.',
          viewDetails: 'View details',
          askAgent: 'Ask agent',
          switchBuild: 'Switch build',
          switchBuildTo: 'Switch to {build}',
          createCustomBuild: 'Create Custom Build',
          checkingBuilds: 'Checking which builds can run this workflow',
          missingNodesOnCloud:
            "Required custom nodes aren't supported on Cloud.",
        },
        errorCatalog: {
          missingErrors: {
            missing_node: { displayMessageCloud: CLOUD_MISSING_NODES_MESSAGE },
          },
        },
        agent: {
          errorContext: {
            allLabel: 'All issues',
          },
        },
        linearMode: {
          error: {
            goto: 'Show errors in graph',
          },
        },
        rightSidePanel: {
          missingModels: {
            downloadAll: 'Download all',
          },
        },
      },
    },
  })
}

function makeNodeError(messages: string[]): NodeError {
  return {
    class_type: 'KSampler',
    dependent_outputs: [],
    errors: messages.map((message) => ({
      type: 'execution_error',
      message,
      details: 'details',
    })),
  }
}

function renderOverlay(props: { appMode?: boolean } = {}) {
  return render(ErrorOverlay, {
    props,
    global: {
      plugins: [createTestI18n()],
      provide: { [AskAgentPortKey]: askAgentMock },
    },
  })
}

describe('ErrorOverlay', () => {
  beforeEach(() => {
    const root = new LGraph()
    root.id = ROOT
    showGraphOnCanvas(root)
    mockAllErrorGroups.value = []
    mockErrorGroups.missingPackGroups.value = []
    mockErrorGroups.missingModelGroups.value = []
    mockErrorGroups.missingMediaGroups.value = []
    mockErrorGroups.swapNodeGroups.value = []
    askAgentMock.canAskAgent.value = true
    distribution.isCloud = false
    buildOffer.value = null
    vi.mocked(useIssuesToastBuildOffer).mockReturnValue({
      offer: computed(() => buildOffer.value),
      open: openBuildOffer,
    })
  })

  it.for([
    {
      group: { type: 'missing_model', severity: 'missing' } as const,
      label: 'Warning',
    },
    {
      group: {
        type: 'execution' as const,
        severity: 'error' as const,
        cards: [],
      },
      label: 'Error',
    },
  ])('announces $label with aggregate issue copy', ({ group, label }) => {
    mockAllErrorGroups.value = [
      {
        type: 'missing_media',
        severity: 'missing',
        groupKey: 'missing_media',
        displayTitle: 'Missing media',
        count: 1,
        priority: 0,
        blockedLastRun: false,
      },
      {
        ...group,
        groupKey: group.type,
        displayTitle: 'Another issue',
        count: 1,
        priority: 0,
        blockedLastRun: false,
      },
    ]
    useMissingMediaStore().setMissingMedia(ROOT, [missingPortrait])
    useErrorOverlayStore().showErrorOverlay(ROOT)
    renderOverlay()

    expect(screen.getByRole('status')).toHaveTextContent('2 issues found')
    expect(screen.getByRole('status')).toContainElement(screen.getByText(label))
  })

  function missingModelErrorGroup(count: number): ErrorGroup {
    return {
      type: 'missing_model',
      severity: 'missing',
      groupKey: 'missing_model',
      displayTitle: 'Missing models',
      count,
      priority: 0,
      blockedLastRun: false,
    }
  }

  function downloadableMissingModelGroup(names: string[]): MissingModelGroup {
    return {
      directory: 'checkpoints',
      isAssetSupported: false,
      models: names.map((name) => ({
        name,
        referencingNodes: [],
        representative: {
          name,
          nodeType: 'CheckpointLoaderSimple',
          widgetName: 'ckpt_name',
          isAssetSupported: false,
          isMissing: true,
          directory: 'checkpoints',
          url: `https://huggingface.co/comfy/test/resolve/main/${name}`,
        },
      })),
    }
  }

  const modelUrl =
    'https://huggingface.co/comfy/test/resolve/main/a.safetensors'

  function renderMissingModelOnlyOverlay(names: string[] = ['a.safetensors']) {
    mockAllErrorGroups.value = [missingModelErrorGroup(names.length)]
    const group = downloadableMissingModelGroup(names)
    mockErrorGroups.missingModelGroups.value = [group]
    useMissingModelStore().setMissingModels(
      ROOT,
      group.models.map(({ representative }) => representative),
    )
    useErrorOverlayStore().showErrorOverlay(ROOT)
    return renderOverlay()
  }

  it('downloads every missing model from the toast and opens its errors', async () => {
    vi.mocked(downloadModel).mockImplementation(() => {})
    const { emitted } = renderMissingModelOnlyOverlay([
      'a.safetensors',
      'b.safetensors',
    ])

    await userEvent.click(
      screen.getByTestId('error-overlay-download-all-models'),
    )

    expect(downloadModel).toHaveBeenCalledTimes(2)
    expect(emitted('viewErrors')).toEqual([[['missing_model']]])
  })

  it('offers no download from the toast when other issues accompany missing models', () => {
    mockAllErrorGroups.value = [
      missingModelErrorGroup(1),
      {
        type: 'missing_media',
        severity: 'missing',
        groupKey: 'missing_media',
        displayTitle: 'Missing media',
        count: 1,
        priority: 0,
        blockedLastRun: false,
      },
    ]
    mockErrorGroups.missingModelGroups.value = [
      downloadableMissingModelGroup(['a.safetensors']),
    ]
    useMissingMediaStore().setMissingMedia(ROOT, [missingPortrait])
    useErrorOverlayStore().showErrorOverlay(ROOT)
    renderOverlay()

    expect(screen.getByRole('status')).toBeVisible()
    expect(
      screen.queryByTestId('error-overlay-download-all-models'),
    ).not.toBeInTheDocument()
  })

  it('withdraws the toast download once a missing model is known to be gated', async () => {
    renderMissingModelOnlyOverlay()
    expect(
      screen.getByTestId('error-overlay-download-all-models'),
    ).toBeVisible()

    useMissingModelStore().gatedRepoUrls[modelUrl] =
      'https://huggingface.co/comfy/test'
    await nextTick()

    expect(
      screen.queryByTestId('error-overlay-download-all-models'),
    ).not.toBeInTheDocument()
  })

  it('keeps the toast label free of the download size', async () => {
    renderMissingModelOnlyOverlay()

    useMissingModelStore().fileSizes[modelUrl] = 2 * 1024 * 1024
    await nextTick()

    expect(
      screen.getByTestId('error-overlay-download-all-models'),
    ).toHaveTextContent(/^Download all$/)
  })

  it('renders a single overlay message without list markup', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Execution failed',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [{ message: 'Only error' }],
          },
        ],
      },
    ]
    const { emitted } = renderOverlay()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Only error']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByRole('status')).toHaveTextContent('Only error')
    expect(screen.getByRole('status')).not.toHaveTextContent('1 ERROR')
    expect(screen.getByTestId('error-overlay-see-errors')).toHaveTextContent(
      'View details',
    )
    expect(screen.getByTestId('error-overlay-dismiss')).toHaveAccessibleName(
      'Close',
    )
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'View details' }))
    expect(emitted('viewErrors')).toEqual([[['execution:KSampler']]])
  })

  it('hands the toast error to the agent without sending when enabled', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Execution failed',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            graphNodeId: '1',
            errors: [{ message: 'Only error' }],
          },
        ],
      },
    ]
    renderOverlay()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Only error']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    const askAgent = screen.getByTestId('error-overlay-ask-agent')
    expect(askAgent).toHaveTextContent('Ask agent')
    askAgent.click()
    await nextTick()

    expect(askAgentMock.askAgentAboutIssues).toHaveBeenCalledTimes(1)
    const [context] = askAgentMock.askAgentAboutIssues.mock.calls[0]
    expect(context).toMatchObject({
      scope: 'card',
      label: 'Execution failed',
      severity: 'error',
    })
    expect(context.problems[0]).toMatchObject({
      category: 'validation',
      message: 'Only error',
    })
  })

  it('labels the toast chip with the toast title, not the group title', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'missing_media',
        severity: 'missing',
        groupKey: 'missing_media',
        displayTitle: 'Missing Inputs',
        toastTitle: 'Media input missing',
        toastMessage: 'Load image is missing a required media file.',
        count: 1,
        priority: 0,
        blockedLastRun: false,
      },
    ]
    mockErrorGroups.missingMediaGroups.value = [
      {
        mediaType: 'image',
        items: [
          {
            name: 'portrait.png',
            mediaType: 'image',
            representative: missingPortrait,
            referencingNodes: [
              { nodeId: '3', nodeType: 'LoadImage', widgetName: 'image' },
            ],
          },
        ],
      },
    ]
    useMissingMediaStore().setMissingMedia(ROOT, [missingPortrait])
    renderOverlay()
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    const askAgent = screen.getByTestId('error-overlay-ask-agent')
    askAgent.click()
    await nextTick()

    const [context] = askAgentMock.askAgentAboutIssues.mock.calls.at(-1)!
    expect(context.label).toBe('Media input missing')
  })

  it('labels the chip without a number when several issues are found', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'missing_media',
        severity: 'missing',
        groupKey: 'missing_media',
        displayTitle: 'Missing media',
        count: 1,
        priority: 0,
        blockedLastRun: false,
      },
      {
        type: 'missing_model',
        severity: 'missing',
        groupKey: 'missing_model',
        displayTitle: 'Missing models',
        count: 1,
        priority: 0,
        blockedLastRun: false,
      },
    ]
    useMissingMediaStore().setMissingMedia(ROOT, [missingPortrait])
    renderOverlay()
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    await userEvent.click(screen.getByTestId('error-overlay-ask-agent'))

    const [context] = askAgentMock.askAgentAboutIssues.mock.calls.at(-1)!
    expect(context.label).toBe('All issues')
  })

  it('omits the Ask agent toast action when the agent is unavailable', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Execution failed',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          { id: '1', title: 'KSampler', errors: [{ message: 'Only error' }] },
        ],
      },
    ]
    askAgentMock.canAskAgent.value = false
    useExecutionErrorStore().recordNodeErrors(ROOT, {
      '1': makeNodeError(['Only error']),
    })
    renderOverlay()
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByRole('status')).toBeVisible()
    expect(screen.queryByTestId('error-overlay-ask-agent')).toBeNull()
  })

  it('keeps the app mode button label', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Execution failed',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [{ message: 'Only error' }],
          },
        ],
      },
    ]
    renderOverlay({ appMode: true })

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Only error']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('error-overlay-see-errors')).toHaveTextContent(
      'Show errors in graph',
    )
  })

  it('scopes view details to the toast groups', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:missing_connection',
        displayTitle: 'Missing connection',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [{ message: 'Required input is missing' }],
          },
        ],
      },
      {
        type: 'missing_node',
        severity: 'missing',
        groupKey: 'missing_node',
        displayTitle: 'Missing nodes',
        count: 1,
        priority: 1,
        blockedLastRun: false,
      },
    ]
    const { emitted } = renderOverlay()
    useExecutionErrorStore().recordNodeErrors(ROOT, {
      '1': makeNodeError(['Required input is missing']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    await userEvent
      .setup()
      .click(screen.getByTestId('error-overlay-see-errors'))

    expect(emitted('viewErrors')).toEqual([
      [['execution:missing_connection', 'missing_node']],
    ])
  })

  describe('Custom Build offer', () => {
    beforeEach(() => {
      distribution.isCloud = true
    })

    async function showMissingNodesToast(props: { appMode?: boolean } = {}) {
      mockAllErrorGroups.value = [
        {
          type: 'missing_node',
          severity: 'missing',
          groupKey: 'missing_node',
          displayTitle: 'Missing node packs',
          displayMessage: CLOUD_MISSING_NODES_MESSAGE,
          count: 1,
          priority: 1,
          blockedLastRun: false,
        },
      ]
      useMissingNodesErrorStore().setMissingNodeTypes(ROOT, ['MissingNode'])
      renderOverlay(props)
      useErrorOverlayStore().showErrorOverlay(ROOT)
      await nextTick()
    }

    it('offers no Custom Build and keeps the full message without an offer', async () => {
      await showMissingNodesToast()

      expect(screen.queryByTestId('error-overlay-custom-build')).toBeNull()
      expect(screen.getByRole('status')).toHaveTextContent(
        CLOUD_MISSING_NODES_MESSAGE,
      )
    })

    it('offers to switch to the build that runs the workflow, last in the footer', async () => {
      buildOffer.value = { kind: 'switch', buildName: 'Portrait Studio' }
      await showMissingNodesToast()

      const button = screen.getByTestId('error-overlay-custom-build')
      expect(button).toHaveTextContent('Switch build')
      expect(button).toHaveAttribute('title', 'Switch to Portrait Studio')
      expect(screen.getAllByRole('button').at(-2)).toBe(button)
      expect(screen.getByRole('status')).not.toHaveTextContent(
        'Replace them with supported nodes.',
      )
    })

    it('offers to create a Custom Build and opens the offer on click', async () => {
      buildOffer.value = { kind: 'create', basis: 'editor_missing_list' }
      await showMissingNodesToast()
      const offer = {
        surface: 'issues_toast',
        offer: 'create',
        basis: 'editor_missing_list',
      }
      expect(trackBuildOfferShown).toHaveBeenCalledExactlyOnceWith(offer)

      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Create Custom Build' }))

      expect(openBuildOffer).toHaveBeenCalledOnce()
      expect(trackBuildOfferClicked).toHaveBeenCalledExactlyOnceWith(offer)
      expect(
        screen.getByTestId('error-overlay-custom-build'),
      ).not.toHaveAttribute('title')
    })

    it('holds the Custom Build button disabled and spinning while the check runs', async () => {
      buildOffer.value = { kind: 'checking' }
      await showMissingNodesToast()

      expect(trackBuildOfferShown).not.toHaveBeenCalled()

      const button = screen.getByTestId('error-overlay-custom-build')
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-busy', 'true')
      expect(button).toHaveTextContent(
        'Checking which builds can run this workflow',
      )
      expect(screen.getByRole('status')).not.toHaveTextContent(
        'Replace them with supported nodes.',
      )
    })

    it('lets the Custom Build dialog hand focus back to the offer until the toast goes', async () => {
      buildOffer.value = { kind: 'create', basis: 'check' }
      await showMissingNodesToast()

      expect(issuesToastBuildOfferButton.value).toBe(
        screen.getByTestId('error-overlay-custom-build'),
      )

      useErrorOverlayStore().dismissErrorOverlay(ROOT)
      await nextTick()

      expect(issuesToastBuildOfferButton.value).toBeNull()
    })

    it('offers no Custom Build on a toast that shows no missing nodes', async () => {
      buildOffer.value = { kind: 'create', basis: 'check' }
      mockAllErrorGroups.value = [
        {
          type: 'missing_model',
          severity: 'missing',
          groupKey: 'missing_model',
          displayTitle: 'Missing models',
          displayMessage: 'A required model is missing.',
          count: 1,
          priority: 1,
          blockedLastRun: false,
        },
      ]
      const { models } = downloadableMissingModelGroup(['a.safetensors'])
      useMissingModelStore().setMissingModels(
        ROOT,
        models.map(({ representative }) => representative),
      )
      renderOverlay()
      useErrorOverlayStore().showErrorOverlay(ROOT)
      await nextTick()

      expect(screen.getByRole('status')).toHaveTextContent(
        'A required model is missing.',
      )
      expect(screen.queryByTestId('error-overlay-custom-build')).toBeNull()
    })

    it('offers no Custom Build in app mode', async () => {
      buildOffer.value = { kind: 'create', basis: 'check' }
      await showMissingNodesToast({ appMode: true })

      expect(screen.queryByTestId('error-overlay-custom-build')).toBeNull()
    })
  })
})
