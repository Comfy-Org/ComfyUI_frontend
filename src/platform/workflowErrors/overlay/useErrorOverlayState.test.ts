import type { NodeError } from '@comfyorg/api-client/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { LGraph } from '@comfyorg/litegraph/litegraph'
import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import '@/scripts/changeTracker'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import type { ErrorGroup } from '@/platform/workflowErrors/panel/types'
import type {
  MissingPackGroup,
  SwapNodeGroup,
} from '@/platform/workflowErrors/panel/useErrorGroups'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

import { useErrorOverlayState } from './useErrorOverlayState'

const ROOT = toRootGraphId('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')
const OTHER_ROOT = toRootGraphId('5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a')

const mockErrorGroups = vi.hoisted(() => ({
  allErrorGroups: { value: [] as ErrorGroup[] },
  missingPackGroups: { value: [] as MissingPackGroup[] },
  missingModelGroups: { value: [] as MissingModelGroup[] },
  missingMediaGroups: { value: [] as MissingMediaGroup[] },
  swapNodeGroups: { value: [] as SwapNodeGroup[] },
}))

const mockAllErrorGroups = mockErrorGroups.allErrorGroups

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
        errorOverlay: {
          multipleIssueCount: '{count} issue found | {count} issues found',
          multipleIssuesMessage:
            'Resolve these issues before running the workflow.',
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

function mountOverlayState() {
  const pinia = getActivePinia()!

  const Harness = defineComponent({
    setup() {
      return useErrorOverlayState()
    },
    template: `
      <section>
        <span data-testid="visible">{{ isVisible }}</span>
        <span data-testid="has-error">{{ hasError }}</span>
        <span data-testid="title">{{ overlayTitle }}</span>
        <span data-testid="message">{{ overlayMessage }}</span>
        <span data-testid="downloads">{{ downloadableMissingModelGroups.length }}</span>
      </section>
    `,
  })

  return render(Harness, {
    global: {
      plugins: [pinia, createTestI18n()],
    },
  })
}

describe('useErrorOverlayState', () => {
  beforeEach(() => {
    const root = new LGraph()
    root.id = ROOT
    showGraphOnCanvas(root)
    mockAllErrorGroups.value = []
    mockErrorGroups.missingPackGroups.value = []
    mockErrorGroups.missingModelGroups.value = []
    mockErrorGroups.missingMediaGroups.value = []
    mockErrorGroups.swapNodeGroups.value = []
  })

  it.for([
    'missing_node',
    'swap_nodes',
    'missing_model',
    'missing_media',
  ] as const)(
    'treats %s as a warning even if it blocked the last run',
    (type) => {
      mockAllErrorGroups.value = [
        {
          type,
          severity: 'missing',
          groupKey: type,
          displayTitle: 'Setup required',
          count: 1,
          priority: 0,
          blockedLastRun: true,
        },
      ]
      mountOverlayState()

      expect(screen.getByTestId('has-error')).toHaveTextContent('false')
    },
  )

  it('keeps error severity when missing resources and an execution error coexist', () => {
    mockAllErrorGroups.value = [
      {
        type: 'missing_model',
        severity: 'missing',
        groupKey: 'missing_model',
        displayTitle: 'Missing Models',
        count: 2,
        priority: 2,
        blockedLastRun: false,
      },
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Execution failed',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          { id: '1', title: 'KSampler', errors: [{ message: 'Failed' }] },
        ],
      },
    ]
    mountOverlayState()

    expect(screen.getByTestId('has-error')).toHaveTextContent('true')
    expect(screen.getByTestId('title')).toHaveTextContent('3 issues found')
  })

  it('uses the raw message for a single uncataloged execution error', async () => {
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
    mountOverlayState()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Only error']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('visible')).toHaveTextContent('true')
    expect(screen.getByTestId('title')).toHaveTextContent('Execution failed')
    expect(screen.getByTestId('message')).toHaveTextContent('Only error')
    expect(screen.getByTestId('has-error')).toHaveTextContent('true')
  })

  it('uses toast copy for a single validation error', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Required input is missing',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [
              {
                message: 'Required input is missing',
                toastTitle: 'Required input missing',
                toastMessage: 'KSampler is missing a required input: model',
              },
            ],
          },
        ],
      },
    ]
    mountOverlayState()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Required input is missing']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('title')).toHaveTextContent(
      'Required input missing',
    )
    expect(screen.getByTestId('message')).toHaveTextContent(
      'KSampler is missing a required input: model',
    )
  })

  it('uses display copy before raw copy when toast copy is absent', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Friendly validation title',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [
              {
                message: 'Raw validation error',
                displayMessage: 'Friendly validation message',
              },
            ],
          },
        ],
      },
    ]
    mountOverlayState()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Raw validation error']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('title')).toHaveTextContent(
      'Friendly validation title',
    )
    expect(screen.getByTestId('message')).toHaveTextContent(
      'Friendly validation message',
    )
  })

  it('uses toast copy for a single runtime error', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Generation failed',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [
              {
                message: 'torch.OutOfMemoryError: CUDA out of memory',
                toastTitle: 'Generation failed',
                toastMessage:
                  'Not enough GPU memory. Try reducing image resolution or batch size and run again.',
              },
            ],
          },
        ],
      },
    ]
    mountOverlayState()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordExecutionError(ROOT, {
      prompt_id: 'prompt',
      node_id: 1,
      node_type: 'KSampler',
      executed: [],
      exception_message: 'CUDA out of memory',
      exception_type: 'torch.OutOfMemoryError',
      traceback: [],
      timestamp: Date.now(),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('title')).toHaveTextContent('Generation failed')
    expect(screen.getByTestId('message')).toHaveTextContent(
      'Not enough GPU memory. Try reducing image resolution or batch size and run again.',
    )
  })

  it('uses group toast copy for a single missing media error', async () => {
    mockErrorGroups.missingMediaGroups.value = [
      {
        mediaType: 'image',
        items: [
          {
            name: 'image.png',
            mediaType: 'image',
            representative: {
              nodeId: '1',
              nodeType: 'LoadImage',
              widgetName: 'image',
              mediaType: 'image',
              name: 'image.png',
              isMissing: true,
            },
            referencingNodes: [
              {
                nodeId: '1',
                nodeType: 'LoadImage',
                widgetName: 'image',
              },
            ],
          },
        ],
      },
    ]
    mockAllErrorGroups.value = [
      {
        type: 'missing_media',
        severity: 'missing',
        groupKey: 'missing_media',
        displayTitle: 'Media input missing',
        displayMessage: 'A required media input has no file selected.',
        toastTitle: 'Media input missing',
        toastMessage: 'Load Image is missing a required media file.',
        count: 1,
        priority: 3,
        blockedLastRun: false,
      },
    ]
    mountOverlayState()

    useExecutionErrorStore()
    const missingMediaStore = useMissingMediaStore()
    missingMediaStore.setMissingMedia(ROOT, [
      {
        nodeId: '1',
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'image.png',
        isMissing: true,
      },
    ])
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('title')).toHaveTextContent('Media input missing')
    expect(screen.getByTestId('message')).toHaveTextContent(
      'Load Image is missing a required media file.',
    )
  })

  it('uses group copy for one missing model referenced by multiple nodes', async () => {
    mockErrorGroups.missingModelGroups.value = [
      {
        directory: 'checkpoints',
        isAssetSupported: true,
        models: [
          {
            name: 'missing.safetensors',
            representative: {
              nodeId: '1',
              nodeType: 'CheckpointLoaderSimple',
              widgetName: 'ckpt_name',
              name: 'missing.safetensors',
              directory: 'checkpoints',
              isAssetSupported: true,
              isMissing: true,
            },
            referencingNodes: [
              { nodeId: '1', widgetName: 'ckpt_name' },
              { nodeId: '2', widgetName: 'ckpt_name' },
            ],
          },
        ],
      },
    ]
    mockAllErrorGroups.value = [
      {
        type: 'missing_model',
        severity: 'missing',
        groupKey: 'missing_model',
        displayTitle: 'Missing Models',
        displayMessage: 'Import a model, or open the node to replace it.',
        toastTitle: 'Model missing',
        toastMessage: 'CheckpointLoaderSimple is missing missing.safetensors.',
        count: 1,
        priority: 2,
        blockedLastRun: false,
      },
    ]
    const groups = mockAllErrorGroups.value
    groups.push({ ...groups[0], type: 'missing_media', severity: 'warning' })
    mountOverlayState()

    useExecutionErrorStore()
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('title')).toHaveTextContent('Missing Models')
    expect(screen.getByTestId('message')).toHaveTextContent(
      'Import a model, or open the node to replace it.',
    )
    expect(screen.getByTestId('downloads')).toHaveTextContent('1')
  })

  it('uses group copy for one execution group with multiple errors', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:required_input_missing',
        displayTitle: 'Missing connection',
        displayMessage: 'Required input slots have no connection feeding them.',
        count: 2,
        priority: 1,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [
              { message: 'KSampler is missing model' },
              { message: 'KSampler is missing positive' },
            ],
          },
        ],
      },
    ]
    mountOverlayState()

    useExecutionErrorStore()
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('title')).toHaveTextContent('Missing connection')
    expect(screen.getByTestId('message')).toHaveTextContent(
      'Required input slots have no connection feeding them.',
    )
  })

  it('uses aggregate copy for one missing model group with multiple rows', async () => {
    mockErrorGroups.missingModelGroups.value = [
      {
        directory: 'checkpoints',
        isAssetSupported: true,
        models: [
          {
            name: 'first.safetensors',
            representative: {
              nodeId: '1',
              nodeType: 'CheckpointLoaderSimple',
              widgetName: 'ckpt_name',
              name: 'first.safetensors',
              directory: 'checkpoints',
              isAssetSupported: true,
              isMissing: true,
            },
            referencingNodes: [{ nodeId: '1', widgetName: 'ckpt_name' }],
          },
          {
            name: 'second.safetensors',
            representative: {
              nodeId: '2',
              nodeType: 'CheckpointLoaderSimple',
              widgetName: 'ckpt_name',
              name: 'second.safetensors',
              directory: 'checkpoints',
              isAssetSupported: true,
              isMissing: true,
            },
            referencingNodes: [{ nodeId: '2', widgetName: 'ckpt_name' }],
          },
        ],
      },
    ]
    mockAllErrorGroups.value = [
      {
        type: 'missing_model',
        severity: 'missing',
        groupKey: 'missing_model',
        displayTitle: 'Missing Models',
        displayMessage: 'Import a model, or open the node to replace it.',
        toastTitle: 'Missing models',
        toastMessage: '2 model files are missing.',
        count: 2,
        priority: 2,
        blockedLastRun: false,
      },
    ]
    mountOverlayState()

    useExecutionErrorStore()
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('title')).toHaveTextContent('2 issues found')
    expect(screen.getByTestId('message')).toHaveTextContent(
      'Resolve these issues before running the workflow.',
    )
  })

  it('shows only the overlay opened for the workflow on screen', async () => {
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
          { id: '1', title: 'KSampler', errors: [{ message: 'Failed' }] },
        ],
      },
    ]
    mountOverlayState()

    useExecutionErrorStore().recordNodeErrors(ROOT, {
      '1': makeNodeError(['Failed']),
    })
    useErrorOverlayStore().showErrorOverlay(OTHER_ROOT)
    await nextTick()
    expect(screen.getByTestId('visible')).toHaveTextContent('false')

    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()
    expect(screen.getByTestId('visible')).toHaveTextContent('true')
  })

  it('hides an open overlay while the issues tab setting is off', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Required input is missing',
        count: 1,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [
              {
                message: 'Required input is missing',
                toastTitle: 'Required input missing',
                toastMessage: 'KSampler is missing a required input: model',
              },
            ],
          },
        ],
      },
    ]
    mountOverlayState()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Required input is missing']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()
    expect(screen.getByTestId('visible')).toHaveTextContent('true')

    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
      false
    await nextTick()

    expect(screen.getByTestId('visible')).toHaveTextContent('false')

    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    await nextTick()

    expect(screen.getByTestId('visible')).toHaveTextContent('true')
  })

  it('does not show when a raw error has no resolved overlay message', async () => {
    mountOverlayState()

    const executionErrorStore = useExecutionErrorStore()
    executionErrorStore.recordNodeErrors(ROOT, {
      '1': makeNodeError(['Only error']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('visible')).toHaveTextContent('false')
    expect(screen.getByTestId('message')).toBeEmptyDOMElement()
  })

  it('uses grouped error counts for aggregate copy', async () => {
    mockAllErrorGroups.value = [
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:KSampler',
        displayTitle: 'Execution failed',
        displayMessage: 'First group message',
        count: 2,
        priority: 0,
        blockedLastRun: false,
        cards: [
          {
            id: '1',
            title: 'KSampler',
            errors: [{ message: 'First error' }],
          },
        ],
      },
      {
        type: 'execution',
        severity: 'error',
        groupKey: 'execution:CLIPTextEncode',
        displayTitle: 'Invalid CLIP input',
        displayMessage: 'Second group message',
        count: 3,
        priority: 1,
        blockedLastRun: false,
        cards: [
          {
            id: '2',
            title: 'CLIPTextEncode',
            errors: [{ message: 'Second error' }],
          },
        ],
      },
    ]
    mountOverlayState()

    useExecutionErrorStore().recordNodeErrors(ROOT, {
      '1': makeNodeError(['First error']),
      '2': makeNodeError(['Second error']),
    })
    useErrorOverlayStore().showErrorOverlay(ROOT)
    await nextTick()

    expect(screen.getByTestId('visible')).toHaveTextContent('true')
    expect(screen.getByTestId('title')).toHaveTextContent('5 issues found')
    expect(screen.getByTestId('message')).toHaveTextContent(
      'Resolve these issues before running the workflow.',
    )
  })
})
