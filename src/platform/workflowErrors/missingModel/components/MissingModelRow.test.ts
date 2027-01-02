import type { ComfyDownloadProgress } from '@comfyorg/comfyui-desktop-bridge-types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type {
  UploadModelDialogContext,
  UploadModelSuccess,
} from '@/platform/assets/types/modelImport'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import type { AskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import {
  downloadModel,
  fetchModelMetadata,
  openGatedRepoPage,
} from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { useMissingModelDownloadStore } from '@/platform/workflowErrors/missingModel/missingModelDownloadStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'

vi.mock(import('@comfyorg/telemetry'))
import type {
  MissingModelCandidate,
  MissingModelViewModel,
} from '@/platform/workflowErrors/missingModel/types'
import { api } from '@/scripts/api'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

const ROOT_GRAPH_ID = toRootGraphId('2e8c5a1f-6b3d-4f9e-a0c7-5d1b8e4f2a9c')
const mockIsCloud = vi.hoisted(() => ({ value: true }))
const mockIsDesktop = vi.hoisted(() => ({ value: false }))
const mockShowUploadDialog = vi.hoisted(() => vi.fn())
const mockCopyToClipboard = vi.hoisted(() => vi.fn())
const mockDownloadModel = vi.mocked(downloadModel)
const mockFetchModelMetadata = vi.mocked(fetchModelMetadata)
const mockOpenGatedRepoPage = vi.mocked(openGatedRepoPage)
const mockRootGraph = vi.hoisted<{
  value: { id: string } | null
}>(() => ({ value: null }))
const mockGetNodeByExecutionId = vi.hoisted(() => vi.fn())
const mockApiListeners = vi.hoisted(
  () => new Map<string, (event: CustomEvent) => void>(),
)
type UploadModelContextResolver = () => UploadModelDialogContext | undefined
const mockUploadContext = vi.hoisted(() => ({
  resolver: undefined as UploadModelContextResolver | undefined,
}))
const mockUploadCallbacks = vi.hoisted(() => ({
  onUploadSuccess: undefined as
    | ((result: UploadModelSuccess) => unknown)
    | undefined,
}))

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    get rootGraph() {
      return mockRootGraph.value
    },
    get rootGraphOrUndefined() {
      return mockRootGraph.value
    },
  },
}))

vi.mock(import('@/scripts/api'))

vi.mock<unknown>(import('@/utils/graphTraversalUtil'), () => ({
  getNodeByExecutionId: mockGetNodeByExecutionId,
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
  get isDesktop() {
    return mockIsDesktop.value
  },
}))

vi.mock<unknown>(
  import('@/platform/assets/composables/useModelUpload'),
  () => ({
    useModelUpload: (
      onUploadSuccess?: (result: UploadModelSuccess) => unknown,
      uploadContext?: UploadModelDialogContext | UploadModelContextResolver,
    ) => {
      mockUploadCallbacks.onUploadSuccess = onUploadSuccess
      mockUploadContext.resolver =
        typeof uploadContext === 'function'
          ? uploadContext
          : () => uploadContext

      return {
        isUploadButtonEnabled: { value: true },
        showUploadDialog: mockShowUploadDialog,
      }
    },
  }),
)

vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: () => ({
    copied: ref(false),
    copyToClipboard: mockCopyToClipboard,
  }),
}))

vi.mock(import('@/platform/workflowErrors/missingModel/missingModelDownload'), {
  spy: true,
})

import MissingModelRow from './MissingModelRow.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: { en: enMessages },
  missingWarn: false,
  fallbackWarn: false,
})

const TransitionCollapseStub = {
  name: 'TransitionCollapse',
  template: '<div><slot /></div>',
}

function makeModel(
  refs: MissingModelViewModel['referencingNodes'],
): MissingModelViewModel {
  return {
    name: 'model.safetensors',
    representative: {
      nodeId: refs[0]?.nodeId,
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      isAssetSupported: true,
      name: 'model.safetensors',
      directory: 'checkpoints',
      url: 'https://example.com/model.safetensors',
      isMissing: true,
    },
    referencingNodes: refs,
  }
}

function renderRow(
  model: MissingModelViewModel,
  onLocateModel = vi.fn(),
  isAssetSupported = true,
  directory: string | null = 'checkpoints',
  canCloudImport = true,
  askAgentPort?: AskAgentPort,
) {
  const pinia = getActivePinia()!

  render(MissingModelRow, {
    props: {
      model,
      directory,
      isAssetSupported,
      canCloudImport,
      onLocateModel,
    },
    global: {
      plugins: [pinia, i18n],
      provide: askAgentPort ? { [AskAgentPortKey]: askAgentPort } : {},
      stubs: {
        TransitionCollapse: TransitionCollapseStub,
      },
    },
  })

  return { onLocateModel }
}

function agentPort() {
  return { canAskAgent: ref(true), askAgentAboutIssues: vi.fn() }
}

function makeDownloadableModel() {
  const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
  model.representative.url =
    'https://huggingface.co/comfy/test/resolve/main/model.safetensors'
  return model
}

function makeUnresolvableModel() {
  const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
  model.representative.url = 'http://localhost:6379/model.safetensors'
  return model
}

describe('MissingModelRow', () => {
  beforeEach(() => {
    i18n.global.setLocaleMessage('en', enMessages)
    delete window.__comfyDesktop2
    mockIsCloud.value = true
    mockIsDesktop.value = false
    mockRootGraph.value = null
    mockApiListeners.clear()
    vi.mocked(api.addEventListener).mockImplementation((event, handler) => {
      if (typeof handler === 'function') mockApiListeners.set(event, handler)
    })
    vi.mocked(api.getServerFeature).mockReturnValue(false)
    mockUploadContext.resolver = undefined
    mockUploadCallbacks.onUploadSuccess = undefined
    mockDownloadModel.mockResolvedValue(undefined)
    mockFetchModelMetadata.mockResolvedValue({
      fileSize: null,
      gatedRepoUrl: null,
    })
  })

  describe('ask agent', () => {
    it('offers the agent when no download or import can resolve the model', async () => {
      mockIsCloud.value = false
      const port = agentPort()

      renderRow(
        makeUnresolvableModel(),
        vi.fn(),
        true,
        'checkpoints',
        true,
        port,
      )

      const button = screen.getByTestId('missing-model-ask-agent')
      expect(button).toHaveAccessibleName('Ask agent about model.safetensors')

      expect(useTelemetry()?.trackUiButtonClicked).not.toHaveBeenCalled()
      await userEvent.click(button)

      expect(
        useTelemetry()?.trackUiButtonClicked,
      ).toHaveBeenCalledExactlyOnceWith({
        button_id: 'error_tab_ask_agent_missing_model_clicked',
        element_group: 'errors_panel',
      })

      expect(port.askAgentAboutIssues).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'card',
          count: 1,
          label: 'model.safetensors',
          severity: 'warning',
          problems: [
            expect.objectContaining({
              category: 'missing_model',
              message: expect.stringContaining(
                'Missing model "model.safetensors" in checkpoints',
              ),
              nodeId: '1',
              nodeType: 'CheckpointLoaderSimple',
            }),
          ],
        }),
      )
    })

    it('still hands off when telemetry is unavailable', async () => {
      mockIsCloud.value = false
      vi.mocked(useTelemetry).mockReturnValue(null)
      const port = agentPort()

      renderRow(
        makeUnresolvableModel(),
        vi.fn(),
        true,
        'checkpoints',
        true,
        port,
      )

      await userEvent.click(screen.getByTestId('missing-model-ask-agent'))

      expect(port.askAgentAboutIssues).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'card',
          problems: [expect.objectContaining({ category: 'missing_model' })],
        }),
      )
    })

    it('offers the agent in cloud when the model cannot be imported', () => {
      renderRow(
        makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]),
        vi.fn(),
        true,
        'checkpoints',
        false,
        agentPort(),
      )

      expect(screen.getByTestId('missing-model-ask-agent')).toBeInTheDocument()
    })

    it('stays out of the way of a download that can resolve the model', () => {
      mockIsCloud.value = false

      renderRow(
        makeDownloadableModel(),
        vi.fn(),
        true,
        'checkpoints',
        true,
        agentPort(),
      )

      expect(screen.getByTestId('missing-model-download')).toBeInTheDocument()
      expect(screen.queryByTestId('missing-model-ask-agent')).toBeNull()
    })

    it('stays out of the way of an import that can resolve the model', () => {
      renderRow(
        makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]),
        vi.fn(),
        true,
        'checkpoints',
        true,
        agentPort(),
      )

      expect(screen.getByTestId('missing-model-import')).toBeInTheDocument()
      expect(screen.queryByTestId('missing-model-ask-agent')).toBeNull()
    })

    it('keeps the model path intact in the accessible name', () => {
      mockIsCloud.value = false
      const model = makeUnresolvableModel()
      model.name = 'SD1.5/model.safetensors'

      renderRow(model, vi.fn(), true, 'checkpoints', true, agentPort())

      expect(
        screen.getByTestId('missing-model-ask-agent'),
      ).toHaveAccessibleName('Ask agent about SD1.5/model.safetensors')
    })

    it('stays out of the way of an available replacement', () => {
      mockIsCloud.value = false
      const model = makeUnresolvableModel()
      model.replacements = ['other-model.safetensors']

      renderRow(model, vi.fn(), true, 'checkpoints', true, agentPort())

      expect(
        screen.getByTestId('missing-model-use-replacement'),
      ).toBeInTheDocument()
      expect(screen.queryByTestId('missing-model-ask-agent')).toBeNull()
    })

    it('offers nothing when the agent is unavailable', () => {
      mockIsCloud.value = false

      renderRow(makeUnresolvableModel())

      expect(screen.queryByTestId('missing-model-download')).toBeNull()
      expect(screen.queryByTestId('missing-model-ask-agent')).toBeNull()
    })
  })

  it('does not offer or probe arbitrary localhost URLs outside cloud', () => {
    mockIsCloud.value = false
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url = 'http://localhost:6379/model.safetensors'

    renderRow(model)

    expect(screen.queryByTestId('missing-model-download')).toBeNull()
    expect(mockFetchModelMetadata).not.toHaveBeenCalled()
  })

  it('does not prefetch metadata in cloud', () => {
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'

    renderRow(model)

    expect(mockFetchModelMetadata).not.toHaveBeenCalled()
  })

  it('prefetches metadata for allowlisted URLs outside cloud', () => {
    mockIsCloud.value = false
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'

    renderRow(model)

    expect(mockFetchModelMetadata).toHaveBeenCalledWith(
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors',
    )
  })

  it('opens the model import dialog from the cloud row', async () => {
    const user = userEvent.setup()
    renderRow(makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]))

    await user.click(screen.getByRole('button', { name: 'Import' }))

    expect(mockShowUploadDialog).toHaveBeenCalledTimes(1)
    expect(mockUploadContext.resolver?.()).toEqual({
      kind: 'missing-model-resolution',
      missingModelName: 'model.safetensors',
      requiredModelType: 'checkpoints',
      replacementTargets: [
        {
          nodeId: '1',
          nodeLabel: 'CheckpointLoaderSimple',
          widgetName: 'ckpt_name',
        },
      ],
    })
  })

  it('keeps unsupported cloud rows as reference-only rows', () => {
    renderRow(
      makeModel([{ nodeId: '1', widgetName: 'model_name' }]),
      vi.fn(),
      true,
      null,
      false,
    )

    expect(screen.getByText('model.safetensors')).toBeInTheDocument()
    expect(screen.getByText('Unknown')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'CheckpointLoaderSimple' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
  })

  it('shows row progress as soon as the model import starts', async () => {
    renderRow(makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]))
    const store = useMissingModelStore()

    await mockUploadCallbacks.onUploadSuccess?.({
      filename: 'downloaded-model.safetensors',
      modelType: 'checkpoints',
      taskId: 'task-1',
      status: 'processing',
    })
    await nextTick()

    expect(
      store.importTaskIds['supported::checkpoints::model.safetensors'],
    ).toBe('task-1')
    expect(
      screen.getByRole('progressbar', { name: 'Importing...' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Importing...')
    expect(screen.getByText('downloaded-model.safetensors')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
  })

  it('applies the completed imported model to every referencing node', async () => {
    const graph = { id: ROOT_GRAPH_ID }
    const firstWidget = {
      name: 'ckpt_name',
      value: 'old-first.safetensors',
      callback: vi.fn(),
    }
    const secondWidget = {
      name: 'ckpt_name',
      value: 'old-second.safetensors',
      callback: vi.fn(),
    }
    const firstSetDirtyCanvas = vi.fn()
    const secondSetDirtyCanvas = vi.fn()
    mockRootGraph.value = graph
    mockGetNodeByExecutionId.mockImplementation((_graph, nodeId) => {
      if (nodeId === '1') {
        return {
          widgets: [firstWidget],
          graph: { setDirtyCanvas: firstSetDirtyCanvas },
        }
      }
      if (nodeId === '2') {
        return {
          widgets: [secondWidget],
          graph: { setDirtyCanvas: secondSetDirtyCanvas },
        }
      }
      return null
    })

    renderRow(
      makeModel([
        { nodeId: '1', widgetName: 'ckpt_name' },
        { nodeId: '2', widgetName: 'ckpt_name' },
      ]),
    )

    await mockUploadCallbacks.onUploadSuccess?.({
      filename: 'client-name.safetensors',
      modelType: 'checkpoints',
      taskId: 'task-1',
      status: 'processing',
    })
    await nextTick()

    const handler = mockApiListeners.get('asset_download')
    expect(handler).toBeDefined()
    handler!(
      new CustomEvent('asset_download', {
        detail: {
          task_id: 'task-1',
          asset_name: 'server-name.safetensors',
          bytes_total: 100,
          bytes_downloaded: 100,
          progress: 1,
          status: 'completed',
        },
      }),
    )

    await waitFor(() => {
      expect(firstWidget.value).toBe('server-name.safetensors')
      expect(secondWidget.value).toBe('server-name.safetensors')
    })
    expect(firstWidget.callback).toHaveBeenCalledWith('server-name.safetensors')
    expect(secondWidget.callback).toHaveBeenCalledWith(
      'server-name.safetensors',
    )
    expect(firstSetDirtyCanvas).toHaveBeenCalledWith(true, true)
    expect(secondSetDirtyCanvas).toHaveBeenCalledWith(true, true)
  })

  it('points every referencing node at a suggested replacement', async () => {
    mockIsCloud.value = false
    const firstWidget = { name: 'ckpt_name', value: 'model.safetensors' }
    const secondWidget = { name: 'ckpt_name', value: 'model.safetensors' }
    const firstOnWidgetChanged = vi.fn()
    const secondOnWidgetChanged = vi.fn()
    mockRootGraph.value = { id: ROOT_GRAPH_ID }
    mockGetNodeByExecutionId.mockImplementation((_graph, nodeId) =>
      nodeId === '1'
        ? { widgets: [firstWidget], onWidgetChanged: firstOnWidgetChanged }
        : { widgets: [secondWidget], onWidgetChanged: secondOnWidgetChanged },
    )
    const model = makeModel([
      { nodeId: '1', widgetName: 'ckpt_name' },
      { nodeId: '2', widgetName: 'ckpt_name' },
    ])
    model.replacements = ['sub/model.safetensors', 'model_bf16.safetensors']
    const unrelated = {
      ...model.representative,
      nodeId: '3',
      name: 'other.safetensors',
    }
    const store = useMissingModelStore()
    store.setMissingModels(ROOT_GRAPH_ID, [
      { ...model.representative, nodeId: '1' },
      { ...model.representative, nodeId: '2' },
      unrelated,
    ])
    const recordedValues: string[][] = []
    useWorkflowStore().activeWorkflow = fromPartial({
      changeTracker: {
        captureCanvasState: () =>
          recordedValues.push([firstWidget.value, secondWidget.value]),
      },
    })
    renderRow(model, vi.fn(), false, 'checkpoints')

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Use model_bf16.safetensors instead',
      }),
    )

    expect([firstWidget.value, secondWidget.value]).toEqual([
      'model_bf16.safetensors',
      'model_bf16.safetensors',
    ])
    expect(store.missingModelCandidatesFor(ROOT_GRAPH_ID)).toEqual([unrelated])
    expect(recordedValues).toEqual([
      ['model_bf16.safetensors', 'model_bf16.safetensors'],
    ])
    expect(firstOnWidgetChanged.mock.calls).toEqual([
      ['ckpt_name', 'model_bf16.safetensors', 'model.safetensors', firstWidget],
    ])
    expect(secondOnWidgetChanged.mock.calls).toEqual([
      [
        'ckpt_name',
        'model_bf16.safetensors',
        'model.safetensors',
        secondWidget,
      ],
    ])
  })

  it('locates the parent row directly when a cloud model has one reference', async () => {
    const user = userEvent.setup()
    const { onLocateModel } = renderRow(
      makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]),
    )

    await user.click(screen.getByRole('button', { name: 'model.safetensors' }))

    expect(onLocateModel).toHaveBeenCalledWith('1')
  })

  it('moves locate actions to expanded child rows when a cloud model has multiple references', async () => {
    const user = userEvent.setup()
    const { onLocateModel } = renderRow(
      makeModel([
        { nodeId: '1', widgetName: 'ckpt_name' },
        { nodeId: '2', widgetName: 'ckpt_name' },
      ]),
    )

    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.queryAllByTestId('missing-model-locate')).toHaveLength(0)

    await user.click(
      screen.getByRole('button', { name: 'Show referencing nodes' }),
    )

    const locateButtons = screen.getAllByTestId('missing-model-locate')
    expect(locateButtons).toHaveLength(2)

    await user.click(locateButtons[1])

    expect(onLocateModel).toHaveBeenCalledWith('2')
  })

  it('locates the parent row directly when an OSS model has one reference', async () => {
    mockIsCloud.value = false
    const user = userEvent.setup()
    const { onLocateModel } = renderRow(
      makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]),
    )

    await user.click(screen.getByRole('button', { name: 'model.safetensors' }))

    expect(onLocateModel).toHaveBeenCalledWith('1')
  })

  it('shows no resolution action in OSS rows without a download url', () => {
    mockIsCloud.value = false

    renderRow(makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]))

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('missing-model-download'),
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId('missing-model-import')).not.toBeInTheDocument()
  })

  it('shows model type metadata below the model name', () => {
    renderRow(makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]))

    expect(screen.getByText('checkpoints')).toBeInTheDocument()
  })

  it('shows downloadable model size beside the model type metadata', async () => {
    mockIsCloud.value = false
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'

    renderRow(model, vi.fn(), false)
    const store = useMissingModelStore()
    store.fileSizes[model.representative.url] = 14 * 1024 ** 3
    await nextTick()

    expect(screen.getByText('checkpoints · 14 GB')).toBeInTheDocument()
    expect(screen.getByTestId('missing-model-download')).toHaveTextContent(
      'Download',
    )
  })

  it('exposes gated browser access as a focus-described link', async () => {
    mockIsCloud.value = false
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/bfl/FLUX.1/resolve/main/model.safetensors'
    mockFetchModelMetadata.mockResolvedValueOnce({
      fileSize: null,
      gatedRepoUrl: 'https://huggingface.co/bfl/FLUX.1',
    })

    renderRow(model, vi.fn(), false)
    const store = useMissingModelStore()

    await waitFor(() => {
      expect(store.gatedRepoUrls[model.representative.url!]).toBe(
        'https://huggingface.co/bfl/FLUX.1',
      )
    })

    const gatedModelTooltip =
      'This model is gated. Sign in to Hugging Face and accept its license agreement to access it.'
    const gatedModelDownloadTooltip =
      'To download this gated model, sign in to Hugging Face and accept its license agreement.'
    const gatedAccess = screen.getByRole('link', {
      name: 'Open Hugging Face repository for model.safetensors in a new tab',
    })
    expect(gatedAccess).toHaveAttribute(
      'href',
      'https://huggingface.co/bfl/FLUX.1',
    )
    expect(gatedAccess).toHaveAttribute('target', '_blank')
    expect(gatedAccess).toHaveAttribute('rel', 'noopener noreferrer')

    gatedAccess.focus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      gatedModelTooltip,
    )
    expect(gatedAccess).toHaveAccessibleDescription(gatedModelTooltip)

    const download = screen.getByTestId('missing-model-download')
    expect(download).not.toHaveAttribute('title')
    expect(download).toHaveAccessibleDescription(gatedModelDownloadTooltip)
  })

  it('uses parameterized accessible labels for gated model actions', async () => {
    mockIsCloud.value = false
    i18n.global.setLocaleMessage('en', {
      ...enMessages,
      g: {
        ...enMessages.g,
        download: 'Visible download',
      },
      rightSidePanel: {
        ...enMessages.rightSidePanel,
        missingModels: {
          ...enMessages.rightSidePanel.missingModels,
          downloadModel: '{model} download action',
          openHuggingFaceRepoNewTab: '{model} repository action in a new tab',
        },
      },
    })
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.name = 'SD1.5/v1-5-pruned-emaonly.safetensors'
    model.representative.url =
      'https://huggingface.co/bfl/FLUX.1/resolve/main/model.safetensors'

    renderRow(model, vi.fn(), false)
    const store = useMissingModelStore()
    store.setGatedRepoUrl(
      model.representative.url,
      'https://huggingface.co/bfl/FLUX.1',
    )
    await nextTick()

    expect(screen.getByTestId('missing-model-download')).toHaveAccessibleName(
      'SD1.5/v1-5-pruned-emaonly.safetensors download action',
    )
    expect(
      screen.getByTestId('missing-model-gated-access'),
    ).toHaveAccessibleName(
      'SD1.5/v1-5-pruned-emaonly.safetensors repository action in a new tab',
    )
  })

  it('exposes legacy Electron gated access as a link', async () => {
    mockIsCloud.value = false
    mockIsDesktop.value = true
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/bfl/FLUX.1/resolve/main/model.safetensors'

    renderRow(model, vi.fn(), false)
    const store = useMissingModelStore()
    store.setGatedRepoUrl(
      model.representative.url,
      'https://huggingface.co/bfl/FLUX.1',
    )
    await nextTick()

    const gatedAccess = screen.getByRole('link', {
      name: 'Open Hugging Face repository for model.safetensors in a new tab',
    })
    expect(gatedAccess).toHaveAttribute(
      'href',
      'https://huggingface.co/bfl/FLUX.1',
    )
    expect(gatedAccess).toHaveAttribute('target', '_blank')
    expect(gatedAccess).toHaveAttribute('rel', 'noopener noreferrer')
    expect(
      screen.queryByRole('button', {
        name: /Open Hugging Face repository for model.safetensors/,
      }),
    ).not.toBeInTheDocument()
    expect(mockOpenGatedRepoPage).not.toHaveBeenCalled()
  })

  it('ignores an untrusted gated repository URL from the store', async () => {
    mockIsCloud.value = false
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'

    renderRow(model, vi.fn(), false)
    useMissingModelStore().setGatedRepoUrl(
      model.representative.url,
      'https://example.com/untrusted',
    )
    await nextTick()

    expect(
      screen.queryByTestId('missing-model-gated-access'),
    ).not.toBeInTheDocument()
    const download = screen.getByTestId('missing-model-download')
    expect(download).not.toHaveAttribute('aria-describedby')
    expect(download).not.toHaveAccessibleDescription()
  })

  it('falls back from Desktop2 gated access while keeping button semantics', async () => {
    mockIsCloud.value = false
    const openModelAccessPage = vi.fn().mockResolvedValue(false)
    window.__comfyDesktop2 = {
      isRemote: () => false,
      openModelAccessPage,
    }
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/bfl/FLUX.1/resolve/main/model.safetensors'

    renderRow(model, vi.fn(), false)
    useMissingModelStore().setGatedRepoUrl(
      model.representative.url,
      'https://huggingface.co/bfl/FLUX.1',
    )
    await nextTick()

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Open Hugging Face repository for model.safetensors in the desktop app; may open in a new tab',
      }),
    )

    expect(openModelAccessPage).toHaveBeenCalledWith(
      'https://huggingface.co/bfl/FLUX.1',
    )
    expect(mockOpenGatedRepoPage).toHaveBeenCalledWith(
      'https://huggingface.co/bfl/FLUX.1',
    )
  })

  it('shows unknown category metadata for models without a directory', () => {
    renderRow(
      makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }]),
      vi.fn(),
      true,
      null,
    )

    expect(screen.getByText('Unknown')).toBeInTheDocument()
  })

  it('moves locate actions to expanded child rows when an OSS model has multiple references', async () => {
    mockIsCloud.value = false
    const user = userEvent.setup()
    const { onLocateModel } = renderRow(
      makeModel([
        { nodeId: '1', widgetName: 'ckpt_name' },
        { nodeId: '2', widgetName: 'ckpt_name' },
      ]),
    )

    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.queryAllByTestId('missing-model-locate')).toHaveLength(0)

    await user.click(
      screen.getByRole('button', { name: 'Show referencing nodes' }),
    )

    const locateButtons = screen.getAllByTestId('missing-model-locate')
    expect(locateButtons).toHaveLength(2)

    await user.click(locateButtons[1])

    expect(onLocateModel).toHaveBeenCalledWith('2')
  })

  it('shows the OSS download action in the row for downloadable models', async () => {
    mockIsCloud.value = false
    const user = userEvent.setup()
    const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
    model.representative.url =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'

    renderRow(model, vi.fn(), false)

    const download = screen.getByTestId('missing-model-download')
    expect(download).not.toHaveAttribute('aria-describedby')
    expect(download).not.toHaveAccessibleDescription()

    await user.click(download)

    expect(mockDownloadModel).toHaveBeenCalledWith(
      {
        name: 'model.safetensors',
        url: 'https://huggingface.co/comfy/test/resolve/main/model.safetensors',
        directory: 'checkpoints',
      },
      {},
    )
  })

  describe('on the Desktop 2 host', () => {
    const hostUrl =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'
    const progressListeners: ((progress: ComfyDownloadProgress) => void)[] = []
    const hostDownloadModel =
      vi.fn<
        (url: string, filename: string, directory: string) => Promise<boolean>
      >()
    const hostPauseDownload = vi.fn<(ref: string) => Promise<boolean>>()
    const hostResumeDownload = vi.fn<(ref: string) => Promise<boolean>>()
    const hostCancelDownload = vi.fn<(ref: string) => Promise<boolean>>()

    function emitHostProgress(progress: Partial<ComfyDownloadProgress>) {
      const event: ComfyDownloadProgress = {
        id: 'job-1',
        url: hostUrl,
        filename: 'model.safetensors',
        directory: 'checkpoints',
        progress: 0,
        status: 'downloading',
        ...progress,
      }
      for (const listener of progressListeners) listener(event)
    }

    function renderHostRow() {
      const model = makeModel([{ nodeId: '1', widgetName: 'ckpt_name' }])
      model.representative.url = hostUrl
      renderRow(model, vi.fn(), false)
    }

    beforeEach(() => {
      mockIsCloud.value = false
      progressListeners.length = 0
      hostDownloadModel.mockReset().mockImplementation(async () => {
        emitHostProgress({
          id: `host-job-${hostDownloadModel.mock.calls.length}`,
          status: 'pending',
        })
        return true
      })
      window.__comfyDesktop2 = {
        isRemote: () => false,
        downloadModel: hostDownloadModel,
        pauseDownload: hostPauseDownload.mockResolvedValue(true),
        resumeDownload: hostResumeDownload.mockResolvedValue(true),
        cancelDownload: hostCancelDownload.mockResolvedValue(true),
        onDownloadProgress: (listener) => {
          progressListeners.push(listener)
          return () => {}
        },
      }
      useMissingModelDownloadStore().startTracking()
    })

    it('shows download progress in place of the Download button', async () => {
      renderHostRow()

      await userEvent.click(screen.getByTestId('missing-model-download'))
      emitHostProgress({
        receivedBytes: 512 * 1024 * 1024,
        totalBytes: 1024 * 1024 * 1024,
      })
      await nextTick()

      expect(hostDownloadModel).toHaveBeenCalledWith(
        hostUrl,
        'model.safetensors',
        'checkpoints',
      )
      expect(
        screen.getByRole('progressbar', {
          name: 'Downloading model.safetensors',
        }),
      ).toHaveAttribute('aria-valuetext', '512 MB / 1 GB')
      expect(
        screen.getByTestId('missing-model-download-progress'),
      ).toHaveTextContent(/^50%$/)
      expect(
        screen.getByText('checkpoints · 512 MB / 1 GB'),
      ).toBeInTheDocument()
      expect(screen.queryByTestId('missing-model-download')).toBeNull()
    })

    it('marks the model downloaded and re-checks missing models once the download completes', async () => {
      const missingModelStore = useMissingModelStore()
      showGraphOnCanvas(
        fromPartial<LGraph>({
          rootGraph: fromPartial<LGraph>({ id: ROOT_GRAPH_ID }),
        }),
      )
      missingModelStore.setMissingModels(ROOT_GRAPH_ID, [
        fromPartial<MissingModelCandidate>({
          name: 'model.safetensors',
          directory: 'checkpoints',
          isMissing: true,
        }),
      ])
      const refreshMissingModels = vi
        .spyOn(missingModelStore, 'refreshMissingModels')
        .mockReturnValue(new Promise(() => {}))
      renderHostRow()

      await userEvent.click(screen.getByTestId('missing-model-download'))
      emitHostProgress({ status: 'pending' })
      emitHostProgress({ status: 'completed', progress: 1 })
      await nextTick()

      expect(screen.getByTestId('missing-model-downloaded')).toHaveTextContent(
        'Downloaded',
      )
      expect(refreshMissingModels).toHaveBeenCalledOnce()
    })

    it('offers Download again when the model is still missing after the re-check', async () => {
      const missingModelStore = useMissingModelStore()
      showGraphOnCanvas(
        fromPartial<LGraph>({
          rootGraph: fromPartial<LGraph>({ id: ROOT_GRAPH_ID }),
        }),
      )
      missingModelStore.setMissingModels(ROOT_GRAPH_ID, [
        fromPartial<MissingModelCandidate>({
          name: 'model.safetensors',
          directory: 'checkpoints',
          isMissing: true,
        }),
      ])
      vi.spyOn(missingModelStore, 'refreshMissingModels').mockImplementation(
        async () => {
          missingModelStore.isRefreshingMissingModels = true
          await nextTick()
          missingModelStore.isRefreshingMissingModels = false
        },
      )
      renderHostRow()

      await userEvent.click(screen.getByTestId('missing-model-download'))
      emitHostProgress({ status: 'pending' })
      emitHostProgress({ status: 'completed', progress: 1 })

      expect(await screen.findByTestId('missing-model-download')).toBeVisible()
      expect(screen.queryByTestId('missing-model-downloaded')).toBeNull()
    })

    it('offers Retry after a failed download and starts it again', async () => {
      renderHostRow()

      await userEvent.click(screen.getByTestId('missing-model-download'))
      emitHostProgress({ status: 'pending' })
      emitHostProgress({ status: 'error' })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Retry download for model.safetensors',
        }),
      )

      expect(hostDownloadModel).toHaveBeenCalledTimes(2)
      expect(
        screen.getByRole('progressbar', {
          name: 'Downloading model.safetensors',
        }),
      ).toBeVisible()
    })

    it('pauses and resumes a running download through the host job', async () => {
      renderHostRow()
      await userEvent.click(screen.getByTestId('missing-model-download'))
      emitHostProgress({ receivedBytes: 1, totalBytes: 4 })

      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Pause download for model.safetensors',
        }),
      )
      emitHostProgress({ status: 'paused', receivedBytes: 1, totalBytes: 4 })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Resume download for model.safetensors',
        }),
      )

      expect(hostPauseDownload).toHaveBeenCalledWith('job-1')
      expect(hostResumeDownload).toHaveBeenCalledWith('job-1')
    })

    it('offers Download again after cancelling a running download', async () => {
      renderHostRow()
      await userEvent.click(screen.getByTestId('missing-model-download'))
      emitHostProgress({ receivedBytes: 1, totalBytes: 4 })

      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Cancel download for model.safetensors',
        }),
      )
      emitHostProgress({ status: 'cancelled' })

      expect(hostCancelDownload).toHaveBeenCalledWith('job-1')
      expect(await screen.findByTestId('missing-model-download')).toBeVisible()
    })

    it('offers no pause toggle on a host that cannot resume', async () => {
      window.__comfyDesktop2 = {
        ...window.__comfyDesktop2,
        resumeDownload: undefined,
      }
      renderHostRow()
      await userEvent.click(screen.getByTestId('missing-model-download'))
      emitHostProgress({ receivedBytes: 1, totalBytes: 4 })
      await nextTick()

      expect(screen.queryByTestId('missing-model-download-pause')).toBeNull()
      expect(screen.getByTestId('missing-model-download-cancel')).toBeVisible()
    })
  })
})
