import type {
  TemplateInfo,
  TemplateGroup,
  WorkflowTemplates,
} from '@comfyorg/api-client/templateTypes'
import type { ComfyTemplateInputAsset } from '@comfyorg/comfyui-desktop-bridge-types'
import type { ModelFile } from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { TemplateSortMode } from '@comfyorg/shared-frontend-utils/templateFilters'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { useTemplateFiltering } from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { useTemplateModelRowDownloads } from '@/platform/workflow/templates/composables/useTemplateModelRowDownloads'
import type {
  PreparedWorkflowTemplate,
  useTemplateWorkflows,
} from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'
import type { TemplateModelDownloadState } from '@/platform/workflow/templates/utils/templateModelDownloadState'
import type { resolveTemplateModelMetadata } from '@/platform/workflow/templates/utils/templateModelMetadata'

const fixtures = await vi.hoisted(async () => {
  const { zComfyWorkflow } =
    await import('@comfyorg/graph-model/workflowSchema')
  const activeModel = {
    name: 'active-model.safetensors',
    directory: 'checkpoints',
    url: 'https://example.com/active-model.safetensors',
  }
  const bypassedModel = {
    name: 'bypassed-model.safetensors',
    directory: 'loras',
    url: 'https://example.com/bypassed-model.safetensors',
  }
  const failedModel = {
    name: 'failed-model.safetensors',
    directory: 'checkpoints',
    url: 'https://example.com/failed-model.safetensors',
  }
  const activeDownloadModel = {
    name: 'downloading-model.safetensors',
    directory: 'checkpoints',
    url: 'https://example.com/downloading-model.safetensors',
  }
  const doneModel = {
    name: 'done-model.safetensors',
    directory: 'checkpoints',
    url: 'https://example.com/done-model.safetensors',
  }
  const template = {
    name: 'starter-detail',
    title: 'Starter Detail',
    description: 'Inspect this workflow before opening it.',
    mediaType: 'image',
    mediaSubtype: 'webp',
    sourceModule: 'default',
  }
  const prepared = {
    id: template.name,
    sourceModule: 'default',
    workflowName: template.title,
    controller: new AbortController(),
    data: {
      strict: true,
      template,
      json: zComfyWorkflow.parse({
        version: 0.4,
        last_node_id: 5,
        last_link_id: 0,
        nodes: [
          {
            id: 1,
            type: 'CheckpointLoaderSimple',
            title: 'Active loader',
            properties: { models: [activeModel] },
            widgets_values: [activeModel.name],
          },
          {
            id: 2,
            type: 'LoraLoaderModelOnly',
            title: 'Bypassed loader',
            mode: 4,
            properties: { models: [bypassedModel] },
            widgets_values: [bypassedModel.name],
          },
          ...[failedModel, activeDownloadModel, doneModel].map(
            (model, index) => ({
              id: index + 3,
              type: 'CheckpointLoaderSimple',
              properties: { models: [model] },
              widgets_values: [model.name],
            }),
          ),
        ].map((node) => ({
          pos: [0, 0],
          size: [200, 100],
          flags: {},
          order: 0,
          mode: 0,
          ...node,
        })),
        links: [],
      }),
    },
  } satisfies PreparedWorkflowTemplate
  const customPrepared = {
    ...prepared,
    sourceModule: 'custom.extension',
  }
  const inputAsset = {
    assetId: 'subject-asset',
    filename: 'subject.png',
    mediaType: 'image' as const,
    previewUrl: 'https://example.com/subject.png',
    availability: 'missing' as const,
  }

  return {
    activeDownloadModel,
    activeModel,
    bypassedModel,
    customPrepared,
    doneModel,
    failedModel,
    inputAsset,
    prepared,
    template,
  }
})

const runtime = vi.hoisted(() => ({ isCloud: false, isDesktop: false }))
const mocks = vi.hoisted(() => ({
  filterTemplatesByCategory: vi.fn(() => [fixtures.template]),
  getTemplateDescription: vi.fn(
    (template: { description: string }) => template.description,
  ),
  getTemplateThumbnailUrl: vi.fn(() => '/thumbnail.webp'),
  getTemplateTitle: vi.fn(
    (template: TemplateInfo) => template.title ?? template.name,
  ),
  getTemplateInputAssets: vi.fn(
    async (): Promise<ComfyTemplateInputAsset[] | null> => [
      fixtures.inputAsset,
    ],
  ),
  isModelDownloadable: vi.fn(() => true),
  loadTemplates: vi.fn(async () => true),
  downloadTemplateInputAsset: vi.fn(async () => ({
    status: 'accepted' as const,
    download: {
      downloadId: 'input-download-1',
      filename: fixtures.inputAsset.filename,
      progress: 0,
      status: 'pending' as const,
    },
  })),
  onClose: vi.fn(),
  discardPreparedWorkflowTemplate: vi.fn(),
  openPreparedWorkflowTemplate: vi.fn<
    () => Promise<'loaded' | 'graph-failed' | 'not-started'>
  >(async () => 'loaded'),
  prepareWorkflowTemplate: vi.fn<
    ReturnType<typeof useTemplateWorkflows>['prepareWorkflowTemplate']
  >(async () => fixtures.prepared),
  resolveAvailability: vi.fn<
    () => Promise<ResolvedTemplateModelAvailability[]>
  >(async () => [{ model: fixtures.activeModel, status: 'missing' }]),
  resolveTemplateModelMetadata: vi.fn<typeof resolveTemplateModelMetadata>(
    async () => ({
      status: 'completed',
      entries: [
        fixtures.activeModel,
        fixtures.failedModel,
        fixtures.activeDownloadModel,
        fixtures.doneModel,
      ].map((model) => ({ model, fileSize: 1024, gatedRepoUrl: null })),
    }),
  ),
  downloadModel: vi.fn(),
  rowDownloadDispose: vi.fn(),
  rowDownloadRequest: vi.fn(),
  rowDownloadStateFor: vi.fn<(model: ModelFile) => TemplateModelDownloadState>(
    () => ({ status: 'idle', attempt: 0 }),
  ),
  trackTemplateLibraryClosed: vi.fn(),
  reportError: vi.fn(),
  modelDownloadNeedsFolderPaths: vi.fn(() => true),
  loadFolderPathsOnce: vi.fn<
    () => Promise<Record<string, string[]> | undefined>
  >(async () => ({
    checkpoints: ['/models/checkpoints'],
  })),
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return runtime.isCloud
  },
  get isDesktop() {
    return runtime.isDesktop
  },
}))

vi.mock(
  import('@/platform/workflowErrors/missingModel/missingModelDownload'),
  () => ({
    downloadModel: mocks.downloadModel,
    hostReportsModelDownloadProgress: () => false,
    isModelDownloadable: mocks.isModelDownloadable,
    modelDownloadNeedsFolderPaths: mocks.modelDownloadNeedsFolderPaths,
  }),
)

vi.mock(
  import('@/platform/workflowErrors/missingModel/folderPathCache'),
  () => ({
    loadFolderPathsOnce: mocks.loadFolderPathsOnce,
  }),
)

vi.mock(
  import('@/platform/workflow/templates/composables/useTemplateWorkflows'),
  () => ({
    useTemplateWorkflows: (): ReturnType<typeof useTemplateWorkflows> => ({
      selectedTemplate: ref<WorkflowTemplates | null>(null),
      loadingTemplateId: computed(() => null),
      isTemplatesLoaded: computed(() => true),
      allTemplateGroups: computed<TemplateGroup[]>(() => []),
      loadTemplates: mocks.loadTemplates,
      selectFirstTemplateCategory: vi.fn(),
      selectTemplateCategory: (
        category: WorkflowTemplates | null,
      ): category is WorkflowTemplates => category !== null,
      getTemplateThumbnailUrl: mocks.getTemplateThumbnailUrl,
      getTemplateTitle: mocks.getTemplateTitle,
      getTemplateDescription: mocks.getTemplateDescription,
      prepareWorkflowTemplate: mocks.prepareWorkflowTemplate,
      openPreparedWorkflowTemplate: mocks.openPreparedWorkflowTemplate,
      discardPreparedWorkflowTemplate: mocks.discardPreparedWorkflowTemplate,
      loadWorkflowTemplate: vi.fn(async () => 'loaded' as const),
    }),
  }),
)

vi.mock(
  import('@/platform/workflow/templates/composables/useTemplateModelAvailability'),
  () => ({
    useTemplateModelAvailability: () => ({
      resolveAvailability: mocks.resolveAvailability,
    }),
  }),
)

vi.mock(
  import('@/platform/workflow/templates/composables/useTemplateModelRowDownloads'),
  () => ({
    useTemplateModelRowDownloads: vi.fn(
      (_options: Parameters<typeof useTemplateModelRowDownloads>[0]) => ({
        dispose: mocks.rowDownloadDispose,
        request: mocks.rowDownloadRequest,
        stateFor: mocks.rowDownloadStateFor,
        canResume: () => false,
      }),
    ),
  }),
)

vi.mock(
  import('@/platform/workflow/templates/utils/templateModelMetadata'),
  () => ({
    resolveTemplateModelMetadata: mocks.resolveTemplateModelMetadata,
  }),
)

vi.mock(
  import('@/platform/workflow/templates/composables/useTemplateFiltering'),
  () => ({
    useTemplateFiltering: <T extends TemplateInfo>(
      templates: Ref<T[]> | T[],
    ): ReturnType<typeof useTemplateFiltering<T>> => {
      const items = computed(() =>
        'value' in templates ? templates.value : templates,
      )
      const searchQuery = ref('')
      const selectedModels = ref<string[]>([])
      const selectedUseCases = ref<string[]>([])
      const selectedRunsOn = ref<string[]>([])
      const selectedSort = ref<TemplateSortMode>('newest')
      const sortSelection = computed({
        get: () => selectedSort.value,
        set: (value: TemplateSortMode) => {
          selectedSort.value = value
        },
      })

      return {
        searchQuery,
        selectedModels,
        selectedUseCases,
        selectedRunsOn,
        sortBy: ref<Exclude<TemplateSortMode, 'relevance'>>('newest'),
        sortSelection,
        categorySort: ref<Exclude<TemplateSortMode, 'relevance'> | null>(null),
        hasActiveQuery: computed(() => false),
        activeModels: computed(() => selectedModels.value),
        activeUseCases: computed(() => selectedUseCases.value),
        inactiveModels: computed(() => []),
        inactiveUseCases: computed(() => []),
        filteredTemplates: items,
        availableModels: computed(() => []),
        availableUseCases: computed(() => []),
        availableRunsOn: computed(() => []),
        filteredCount: computed(() => items.value.length),
        totalCount: computed(() => items.value.length),
        resetFilters: vi.fn(),
        removeModelFilter: vi.fn(),
        removeUseCaseFilter: vi.fn(),
        removeRunsOnFilter: vi.fn(),
        reportCatalogAnswer: vi.fn(),
        holdUnanswered: vi.fn(),
        flushHeld: vi.fn(),
      }
    },
  }),
)

vi.mock(
  import('@/platform/workflow/templates/composables/useLazyPagination'),
  () => ({
    useLazyPagination: <T>(items: Ref<T[]> | T[]) => ({
      paginatedItems: computed(() => ('value' in items ? items.value : items)),
      isLoading: ref(false),
      hasMoreItems: computed(() => false),
      currentPage: ref(1),
      totalPages: computed(() => 1),
      loadNextPage: vi.fn(async () => {}),
      reset: vi.fn(),
    }),
  }),
)

vi.mock(import('@/composables/useIntersectionObserver'), () => ({
  useIntersectionObserver: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mocks.reportError,
}))

vi.mock(import('@comfyorg/telemetry'))

import WorkflowTemplateSelectorDialog from './WorkflowTemplateSelectorDialog.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function samplePrepared({
  strict = true,
  nodeType = 'LoadImage',
  sourceRevision = '0123456789abcdef0123456789abcdef01234567',
}: {
  strict?: boolean
  nodeType?: string
  sourceRevision?: string | null
} = {}): PreparedWorkflowTemplate {
  const models: ModelFile[] = []
  const json = zComfyWorkflow.parse({
    ...fixtures.prepared.data.json,
    nodes: [
      {
        ...fixtures.prepared.data.json.nodes[0],
        type: nodeType,
        properties: { models },
        widgets_values: ['subject.png'],
      },
    ],
    links: [],
  })
  return {
    ...fixtures.prepared,
    data: {
      ...(strict ? { strict: true, json } : { strict: false, json }),
      template: {
        ...fixtures.template,
        io: {
          inputs: [
            {
              nodeId: 1,
              nodeType: 'LoadImage',
              file: 'subject.png',
              mediaType: 'image' as const,
              sourceRevision: sourceRevision ?? undefined,
            },
          ],
        },
      },
    },
  }
}

function renderDialog() {
  return render(WorkflowTemplateSelectorDialog, {
    props: { onClose: mocks.onClose },
    global: {
      plugins: [i18n],
      stubs: {
        LeftSidePanel: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            "<button @click=\"$emit('update:modelValue', 'popular')\">Popular</button>",
        },
        CardContainer: {
          inheritAttrs: false,
          template:
            '<button v-bind="$attrs"><slot name="top" /><slot name="bottom" /></button>',
        },
        CardTop: {
          template:
            '<div><slot /><slot name="top-left" /><slot name="top-right" /></div>',
        },
        CardBottom: { template: '<div><slot /></div>' },
        TemplatePreview: {
          props: ['isHovered'],
          template:
            '<div :data-hovered="String(isHovered)"><slot name="overlay" /></div>',
        },
        TemplateFilterControls: true,
        AsyncSearchInput: true,
        Tag: { props: ['label'], template: '<span>{{ label }}</span>' },
      },
    },
  })
}

async function clickTemplateCard() {
  const user = userEvent.setup()
  const card = await screen.findByTestId(
    `template-workflow-${fixtures.template.name}`,
  )
  await user.click(card)
  return { card, user }
}

async function clickTemplateCardAfterRender() {
  renderDialog()
  return clickTemplateCard()
}

function nativeDesktopBridge() {
  return {
    isRemote: () => false,
    getTemplateInputAssets: mocks.getTemplateInputAssets,
    downloadTemplateInputAsset: mocks.downloadTemplateInputAsset,
  }
}

const LOCAL_DESKTOP_HOSTS = [
  { name: 'native Desktop', isDesktop: false, bridge: nativeDesktopBridge },
  { name: 'legacy Desktop', isDesktop: true, bridge: () => undefined },
]

describe('WorkflowTemplateSelectorDialog detail routing', () => {
  beforeEach(() => {
    const workflowTemplatesStore = useWorkflowTemplatesStore()
    Object.assign(workflowTemplatesStore, {
      enhancedTemplates: [fixtures.template],
      navGroupedTemplates: [
        { id: 'all', label: 'All Templates' },
        { id: 'popular', label: 'Popular' },
      ],
    })
    vi.mocked(
      workflowTemplatesStore.filterTemplatesByCategory,
    ).mockImplementation(mocks.filterTemplatesByCategory)
    vi.mocked(workflowTemplatesStore.loadWorkflowTemplates).mockResolvedValue()
    runtime.isCloud = false
    runtime.isDesktop = false
    mocks.prepareWorkflowTemplate.mockResolvedValue(fixtures.prepared)
    mocks.openPreparedWorkflowTemplate.mockResolvedValue('loaded')
    mocks.resolveAvailability.mockResolvedValue([
      { model: fixtures.activeModel, status: 'missing' },
    ])
    mocks.rowDownloadStateFor.mockImplementation(() => ({
      status: 'idle',
      attempt: 0,
    }))
    vi.stubGlobal('__comfyDesktop2', nativeDesktopBridge())
  })

  it.for(LOCAL_DESKTOP_HOSTS)(
    'shows only active requirements when a $name model is missing',
    async ({ isDesktop, bridge }) => {
      runtime.isDesktop = isDesktop
      vi.stubGlobal('__comfyDesktop2', bridge())
      renderDialog()
      await clickTemplateCard()

      const detail = await screen.findByRole('article', {
        name: fixtures.template.title,
      })
      expect(detail).toHaveFocus()
      expect(mocks.prepareWorkflowTemplate).toHaveBeenCalledWith(
        fixtures.template.name,
        'default',
      )
      expect(mocks.openPreparedWorkflowTemplate).not.toHaveBeenCalled()

      const requirements = within(detail).getByRole('region', {
        name: 'Template requirements',
      })
      expect(
        within(requirements).getByText(fixtures.activeModel.name),
      ).toBeInTheDocument()
      expect(
        within(requirements).queryByText(fixtures.bypassedModel.name),
      ).not.toBeInTheDocument()
    },
  )

  it.for(LOCAL_DESKTOP_HOSTS)(
    'keeps an individual $name model download inside the mounted Detail',
    async ({ isDesktop, bridge }) => {
      runtime.isDesktop = isDesktop
      vi.stubGlobal('__comfyDesktop2', bridge())
      const { user } = await clickTemplateCardAfterRender()

      await user.click(
        await screen.findByRole('button', {
          name: `Download ${fixtures.activeModel.name}`,
        }),
      )

      expect(mocks.rowDownloadRequest).toHaveBeenCalledWith(
        fixtures.activeModel,
      )
      expect(
        screen.getByRole('article', { name: fixtures.template.title }),
      ).toBeInTheDocument()
      expect(mocks.openPreparedWorkflowTemplate).not.toHaveBeenCalled()
    },
  )

  it.for([
    { name: 'the bridge lists none', assets: [] },
    { name: 'the bridge answers nullish', assets: null },
  ])('omits the input inventory when $name', async ({ assets }) => {
    mocks.getTemplateInputAssets.mockResolvedValueOnce(assets)
    await clickTemplateCardAfterRender()

    const requirements = await screen.findByRole('region', {
      name: 'Template requirements',
    })
    expect(
      within(requirements).queryByRole('region', { name: 'Input Assets' }),
    ).not.toBeInTheDocument()
    expect(
      within(requirements).getByText(fixtures.activeModel.name),
    ).toBeVisible()
  })

  it('keeps Detail usable when the input lookup rejects', async () => {
    mocks.getTemplateInputAssets.mockRejectedValueOnce(
      new Error('bridge unavailable'),
    )
    const { user } = await clickTemplateCardAfterRender()

    const requirements = await screen.findByRole('region', {
      name: 'Template requirements',
    })
    expect(
      within(requirements).queryByRole('region', { name: 'Input Assets' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Just open' }))
    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledOnce()
    })
  })

  it('shows official input assets as a read-only Detail inventory', async () => {
    const { user } = await clickTemplateCardAfterRender()
    const requirements = await screen.findByRole('region', {
      name: 'Template requirements',
    })
    const assets = within(requirements).getByRole('region', {
      name: 'Input Assets',
    })

    expect(within(assets).getByText(fixtures.inputAsset.filename)).toBeVisible()
    expect(within(assets).queryByRole('button')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Just open' }))
    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledOnce()
    })
  })

  it('does not grant custom templates access to trusted input assets', async () => {
    mocks.prepareWorkflowTemplate.mockResolvedValueOnce(fixtures.customPrepared)
    const { user } = await clickTemplateCardAfterRender()
    await screen.findByRole('article', { name: fixtures.template.title })

    expect(mocks.getTemplateInputAssets).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('region', { name: 'Input Assets' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Just open' }))
    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledOnce()
    })
    expect(mocks.downloadTemplateInputAsset).not.toHaveBeenCalled()
  })

  it('keeps Just open passive for idle models', async () => {
    const { user } = await clickTemplateCardAfterRender()
    await user.click(await screen.findByRole('button', { name: 'Just open' }))

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledOnce()
    })
    expect(mocks.prepareWorkflowTemplate).toHaveBeenCalledOnce()
    expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
      fixtures.prepared,
      { downloadAssets: false },
    )
    expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
  })

  it('keeps Just open download-free if host detection fails after setup', async () => {
    const { user } = await clickTemplateCardAfterRender()
    const justOpen = await screen.findByRole('button', { name: 'Just open' })
    vi.stubGlobal('__comfyDesktop2', {
      isRemote: () => {
        throw new Error('Host detection failed')
      },
    })

    await user.click(justOpen)

    await waitFor(() =>
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        fixtures.prepared,
        { downloadAssets: false },
      ),
    )
    expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
    expect(mocks.downloadTemplateInputAsset).not.toHaveBeenCalled()
  })

  it('starts eligible rows before Download assets & open opens the workflow', async () => {
    mocks.resolveAvailability.mockResolvedValueOnce(
      [
        fixtures.activeModel,
        fixtures.failedModel,
        fixtures.activeDownloadModel,
        fixtures.doneModel,
      ].map((model) => ({ model, status: 'missing' as const })),
    )
    mocks.rowDownloadStateFor.mockImplementation((model) => {
      if (model.name === fixtures.failedModel.name) {
        return {
          status: 'failed',
          attempt: 1,
          reason: 'error',
        }
      }
      if (model.name === fixtures.activeDownloadModel.name) {
        return {
          status: 'downloading',
          attempt: 1,
          activity: 'active',
          receivedBytes: 1,
          totalBytes: 2,
          fraction: 0.5,
        }
      }
      if (model.name === fixtures.doneModel.name) {
        return { status: 'done', attempt: 1 }
      }
      return { status: 'idle', attempt: 0 }
    })
    const { user } = await clickTemplateCardAfterRender()
    await user.click(
      await screen.findByRole('button', { name: /^Download assets & open/ }),
    )

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledOnce()
    })
    expect(mocks.prepareWorkflowTemplate).toHaveBeenCalledOnce()
    expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
      fixtures.prepared,
      { downloadAssets: true, inputAssets: [fixtures.inputAsset] },
    )
    expect(mocks.rowDownloadRequest.mock.calls).toEqual([
      [fixtures.activeModel],
      [fixtures.failedModel],
    ])
    expect(mocks.rowDownloadRequest.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.openPreparedWorkflowTemplate.mock.invocationCallOrder[0],
    )
  })

  it('offers the asset choice for missing media without missing models', async () => {
    mocks.resolveAvailability.mockResolvedValueOnce(
      [
        fixtures.activeModel,
        fixtures.failedModel,
        fixtures.activeDownloadModel,
        fixtures.doneModel,
      ].map((model) => ({ model, status: 'installed' as const })),
    )
    const { user } = await clickTemplateCardAfterRender()

    await user.click(
      await screen.findByRole('button', { name: 'Download assets & open' }),
    )

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        fixtures.prepared,
        { downloadAssets: true, inputAssets: [fixtures.inputAsset] },
      )
    })
    expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
  })

  it('opens directly when the host already has the bound pinned sample', async () => {
    mocks.getTemplateInputAssets.mockResolvedValueOnce([
      { ...fixtures.inputAsset, availability: 'present' },
    ])
    mocks.resolveAvailability.mockResolvedValueOnce([])
    const prepared = samplePrepared()
    mocks.prepareWorkflowTemplate.mockResolvedValueOnce(prepared)

    await clickTemplateCardAfterRender()

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        prepared,
        { downloadAssets: false },
      )
    })
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it.for([
    {
      name: 'missing',
      asset: { ...fixtures.inputAsset, availability: 'missing' as const },
    },
    {
      name: 'unknown',
      asset: { ...fixtures.inputAsset, availability: 'unknown' as const },
    },
    {
      name: 'different filename',
      asset: {
        ...fixtures.inputAsset,
        filename: 'other.png',
        availability: 'present' as const,
      },
    },
    {
      name: 'different media type',
      asset: {
        ...fixtures.inputAsset,
        mediaType: 'video' as const,
        availability: 'present' as const,
      },
    },
  ])(
    'keeps sample preparation available for $name native inventory',
    async ({ asset }) => {
      mocks.getTemplateInputAssets.mockResolvedValueOnce([asset])
      mocks.resolveAvailability.mockResolvedValueOnce([])
      const prepared = samplePrepared()
      mocks.prepareWorkflowTemplate.mockResolvedValueOnce(prepared)
      const { user } = await clickTemplateCardAfterRender()

      await user.click(
        await screen.findByRole('button', { name: 'Download assets & open' }),
      )

      await waitFor(() => {
        expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
          prepared,
          { downloadAssets: true, inputAssets: [asset] },
        )
      })
    },
  )

  it('shows only the remaining model size when the sample is already present', async () => {
    const inputAsset = {
      ...fixtures.inputAsset,
      availability: 'present' as const,
    }
    mocks.getTemplateInputAssets.mockResolvedValueOnce([inputAsset])
    const prepared = samplePrepared()
    prepared.data.json.nodes.push({
      ...fixtures.prepared.data.json.nodes[0],
      id: 2,
    })
    mocks.prepareWorkflowTemplate.mockResolvedValueOnce(prepared)
    const { user } = await clickTemplateCardAfterRender()

    await user.click(
      await screen.findByRole('button', {
        name: /Download assets & open.*1 KB/,
      }),
    )

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        prepared,
        { downloadAssets: true, inputAssets: [inputAsset] },
      )
    })
    expect(mocks.rowDownloadRequest).toHaveBeenCalledWith(fixtures.activeModel)
  })

  it('offers the asset choice for catalog samples when the native bridge has no assets', async () => {
    mocks.getTemplateInputAssets.mockResolvedValueOnce([])
    mocks.resolveAvailability.mockResolvedValueOnce([])
    const prepared = samplePrepared()
    mocks.prepareWorkflowTemplate.mockResolvedValueOnce(prepared)
    const { user } = await clickTemplateCardAfterRender()

    expect(
      await screen.findByRole('button', { name: 'Download assets & open' }),
    ).toBeEnabled()
    expect(screen.getByText('subject.png')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Just open' }))

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        prepared,
        { downloadAssets: false },
      )
    })
    expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'legacy workflows', strict: false },
    { name: 'unbound catalog samples', nodeType: 'UnsupportedLoader' },
    { name: 'unpinned catalog samples', sourceRevision: null },
  ])('does not offer an empty sample download for $name', async (options) => {
    mocks.getTemplateInputAssets.mockResolvedValueOnce([])
    mocks.resolveAvailability.mockResolvedValueOnce([])
    const prepared = samplePrepared(options)
    mocks.prepareWorkflowTemplate.mockResolvedValueOnce(prepared)

    await clickTemplateCardAfterRender()

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        prepared,
        { downloadAssets: false },
      )
    })
    expect(
      screen.queryByRole('button', { name: 'Download assets & open' }),
    ).not.toBeInTheDocument()
    expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
  })

  it('applies the resolved model size to the visible row', async () => {
    let resolveMetadata:
      | ((
          value: Awaited<ReturnType<typeof mocks.resolveTemplateModelMetadata>>,
        ) => void)
      | undefined
    mocks.resolveTemplateModelMetadata.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMetadata = resolve
        }),
    )
    renderDialog()
    await clickTemplateCard()

    const detail = await screen.findByRole('article', {
      name: fixtures.template.title,
    })
    expect(
      within(detail).getByText(/^Checkpoints · Used by Active loader$/),
    ).toBeInTheDocument()

    resolveMetadata?.({
      status: 'completed',
      entries: [
        { model: fixtures.activeModel, fileSize: 1024, gatedRepoUrl: null },
      ],
    })

    await waitFor(() => {
      expect(
        within(detail).getByText(
          /^Checkpoints · 1 KB · Used by Active loader$/,
        ),
      ).toBeInTheDocument()
    })
  })

  it.for([
    {
      name: 'a rejected metadata batch',
      outcome: () =>
        mocks.resolveTemplateModelMetadata.mockRejectedValueOnce(
          new Error('metadata unavailable'),
        ),
      reports: true,
    },
    {
      name: 'an aborted metadata batch',
      outcome: () =>
        mocks.resolveTemplateModelMetadata.mockResolvedValueOnce({
          status: 'aborted',
        }),
      reports: false,
    },
  ])('keeps Detail usable after $name', async ({ outcome, reports }) => {
    outcome()
    renderDialog()
    await clickTemplateCard()

    const detail = await screen.findByRole('article', {
      name: fixtures.template.title,
    })

    await waitFor(() => {
      expect(
        within(detail).getByText(/^Checkpoints · Used by Active loader$/),
      ).toBeInTheDocument()
    })
    expect(detail).toBeInTheDocument()
    expect(mocks.openPreparedWorkflowTemplate).not.toHaveBeenCalled()

    if (reports) {
      expect(mocks.reportError).toHaveBeenCalledOnce()
    } else {
      expect(mocks.reportError).not.toHaveBeenCalled()
    }
  })

  it('tracks the pointer over the detail preview', async () => {
    renderDialog()
    const { user } = await clickTemplateCard()

    const detail = await screen.findByRole('article', {
      name: fixtures.template.title,
    })
    const preview = within(detail).getByTestId('detail-preview')
    expect(preview).toHaveAttribute('data-hovered', 'false')

    await user.hover(preview)
    expect(preview).toHaveAttribute('data-hovered', 'true')

    await user.unhover(preview)
    expect(preview).toHaveAttribute('data-hovered', 'false')
  })

  it.for([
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
    {
      name: 'Cloud',
      cloud: true,
      nativeHost: false,
      remote: undefined,
      remoteFlag: undefined,
    },
  ])(
    'opens directly on $name without resolving local model inventory',
    async ({ cloud = false, nativeHost, remote, remoteFlag }) => {
      runtime.isCloud = cloud
      vi.stubGlobal(
        '__comfyDesktop2',
        nativeHost
          ? { ...window.__comfyDesktop2, isRemote: remote }
          : undefined,
      )
      vi.stubGlobal('__comfyDesktop2Remote', remoteFlag)
      renderDialog()
      await clickTemplateCard()

      await waitFor(() => {
        expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
          fixtures.prepared,
          { downloadAssets: true },
        )
      })
      expect(screen.queryByRole('article')).not.toBeInTheDocument()
      expect(mocks.resolveAvailability).not.toHaveBeenCalled()
      expect(mocks.getTemplateInputAssets).not.toHaveBeenCalled()
    },
  )

  describe('in a browser on a self-hosted ComfyUI', () => {
    beforeEach(() => {
      vi.stubGlobal('__comfyDesktop2', undefined)
    })

    it('opens a template with nothing to prepare without downloading', async () => {
      mocks.resolveAvailability.mockResolvedValueOnce([
        { model: fixtures.activeModel, status: 'installed' },
      ])
      await clickTemplateCardAfterRender()

      await waitFor(() => {
        expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
          fixtures.prepared,
          { downloadAssets: false },
        )
      })
      expect(screen.queryByRole('article')).not.toBeInTheDocument()
    })

    it('opens without any download when Just open is chosen', async () => {
      const { user } = await clickTemplateCardAfterRender()
      await user.click(await screen.findByRole('button', { name: 'Just open' }))

      await waitFor(() => {
        expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
          fixtures.prepared,
          { downloadAssets: false },
        )
      })
      expect(mocks.downloadModel).not.toHaveBeenCalled()
      expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
    })

    it('offers the choice for catalog samples alone', async () => {
      mocks.prepareWorkflowTemplate.mockResolvedValueOnce(samplePrepared())
      mocks.resolveAvailability.mockResolvedValueOnce([])
      await clickTemplateCardAfterRender()

      expect(
        await screen.findByRole('button', { name: 'Just open' }),
      ).toBeVisible()
      expect(mocks.openPreparedWorkflowTemplate).not.toHaveBeenCalled()
    })

    it('requests browser downloads before Download assets & open opens the workflow', async () => {
      const { user } = await clickTemplateCardAfterRender()
      await user.click(
        await screen.findByRole('button', { name: /^Download assets & open/ }),
      )

      await waitFor(() => {
        expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
          fixtures.prepared,
          { downloadAssets: true, inputAssets: [] },
        )
      })
      expect(mocks.downloadModel.mock.calls).toEqual([
        [fixtures.activeModel, {}],
      ])
      expect(mocks.downloadModel.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.openPreparedWorkflowTemplate.mock.invocationCallOrder[0],
      )
      expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
    })

    it('requests a browser download from a model row without opening the workflow', async () => {
      const { user } = await clickTemplateCardAfterRender()
      await user.click(
        await screen.findByRole('button', {
          name: `Download ${fixtures.activeModel.name}`,
        }),
      )

      expect(mocks.downloadModel.mock.calls).toEqual([
        [fixtures.activeModel, {}],
      ])
      expect(mocks.rowDownloadRequest).not.toHaveBeenCalled()
      expect(mocks.openPreparedWorkflowTemplate).not.toHaveBeenCalled()
    })
  })

  it('opens an asset-ready Desktop template directly', async () => {
    mocks.getTemplateInputAssets.mockResolvedValue([])
    mocks.resolveAvailability.mockResolvedValueOnce([
      { model: fixtures.activeModel, status: 'installed' },
    ])
    renderDialog()
    await clickTemplateCard()

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        fixtures.prepared,
        { downloadAssets: false },
      )
    })
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('opens directly when inventory cannot confirm missing models or inputs', async () => {
    mocks.getTemplateInputAssets.mockResolvedValue([])
    mocks.resolveAvailability.mockResolvedValueOnce([
      { model: fixtures.activeModel, status: 'unknown' },
    ])
    renderDialog()
    await clickTemplateCard()

    await waitFor(() => {
      expect(mocks.resolveAvailability).toHaveBeenCalledOnce()
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledOnce()
    })
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('lets a later open proceed after one does not start', async () => {
    mocks.getTemplateInputAssets.mockResolvedValue([])
    mocks.resolveAvailability.mockResolvedValue([
      { model: fixtures.activeModel, status: 'installed' },
    ])
    mocks.openPreparedWorkflowTemplate.mockResolvedValueOnce('not-started')
    renderDialog()
    await clickTemplateCard()

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledOnce()
    })
    expect(mocks.onClose).not.toHaveBeenCalled()

    await clickTemplateCard()

    await waitFor(() => {
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledTimes(2)
    })
    expect(mocks.onClose).toHaveBeenCalledOnce()
  })

  it('discards the prepared workflow when navigation changes while inventory resolves', async () => {
    let resolveAvailability:
      | ((value: ResolvedTemplateModelAvailability[]) => void)
      | undefined
    mocks.resolveAvailability.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAvailability = resolve
        }),
    )
    const user = userEvent.setup()
    renderDialog()
    await clickTemplateCard()
    await waitFor(() => {
      expect(mocks.resolveAvailability).toHaveBeenCalledOnce()
    })

    await user.click(screen.getByRole('button', { name: 'Popular' }))
    resolveAvailability?.([{ model: fixtures.activeModel, status: 'missing' }])
    await waitFor(() => {
      expect(mocks.discardPreparedWorkflowTemplate).toHaveBeenCalledWith(
        fixtures.prepared,
      )
    })
    expect(mocks.openPreparedWorkflowTemplate).not.toHaveBeenCalled()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('keeps a newer selection usable when an older asset lookup rejects', async () => {
    let rejectAvailability: (error: Error) => void = () => {}
    const oldPrepared = {
      ...fixtures.prepared,
      controller: new AbortController(),
    }
    const newPrepared = {
      ...fixtures.prepared,
      controller: new AbortController(),
    }
    mocks.prepareWorkflowTemplate
      .mockResolvedValueOnce(oldPrepared)
      .mockResolvedValueOnce(newPrepared)
    mocks.resolveAvailability.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectAvailability = reject
        }),
    )
    const { user } = await clickTemplateCardAfterRender()
    await waitFor(() =>
      expect(mocks.resolveAvailability).toHaveBeenCalledOnce(),
    )
    await clickTemplateCard()
    const justOpen = await screen.findByRole('button', { name: 'Just open' })
    mocks.discardPreparedWorkflowTemplate.mockClear()

    rejectAvailability(new Error('Old lookup failed'))
    await waitFor(() =>
      expect(mocks.discardPreparedWorkflowTemplate).toHaveBeenCalledWith(
        oldPrepared,
      ),
    )

    expect(mocks.discardPreparedWorkflowTemplate).not.toHaveBeenCalledWith(
      newPrepared,
    )
    expect(mocks.reportError).not.toHaveBeenCalled()
    await user.click(justOpen)
    await waitFor(() =>
      expect(mocks.openPreparedWorkflowTemplate).toHaveBeenCalledWith(
        newPrepared,
        { downloadAssets: false },
      ),
    )
  })

  it('discards the prepared workflow when a filter change clears a visible Detail', async () => {
    mocks.resolveAvailability.mockResolvedValueOnce([
      { model: fixtures.activeModel, status: 'missing' },
    ])
    const user = userEvent.setup()
    renderDialog()
    await clickTemplateCard()
    await screen.findByRole('article', { name: fixtures.template.title })
    mocks.discardPreparedWorkflowTemplate.mockClear()

    await user.click(screen.getByRole('button', { name: 'Popular' }))

    await waitFor(() => {
      expect(mocks.discardPreparedWorkflowTemplate).toHaveBeenCalledWith(
        fixtures.prepared,
      )
    })
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('invalidates pending preparation when navigation changes', async () => {
    let resolvePreparation:
      | ((prepared: typeof fixtures.prepared) => void)
      | undefined
    mocks.prepareWorkflowTemplate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePreparation = resolve
        }),
    )
    const user = userEvent.setup()
    renderDialog()

    await user.click(
      await screen.findByTestId(`template-workflow-${fixtures.template.name}`),
    )
    await user.click(screen.getByRole('button', { name: 'Popular' }))
    resolvePreparation?.(fixtures.prepared)

    await waitFor(() => {
      expect(mocks.discardPreparedWorkflowTemplate).toHaveBeenCalledWith(
        fixtures.prepared,
      )
    })
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(mocks.openPreparedWorkflowTemplate).not.toHaveBeenCalled()
  })

  it('restores list scroll and card focus after Back', async () => {
    renderDialog()
    const scrollContainer = await screen.findByTestId('base-modal-content')
    scrollContainer.scrollTop = 180

    const { card, user } = await clickTemplateCard()
    await screen.findByRole('article', { name: fixtures.template.title })
    scrollContainer.scrollTop = 0
    await user.click(
      screen.getByRole('button', { name: 'Back to All Templates' }),
    )

    await waitFor(() => expect(card).toHaveFocus())
    expect(scrollContainer).toHaveProperty('scrollTop', 180)
    expect(mocks.rowDownloadDispose).toHaveBeenCalled()
  })

  it('hands the resolved folder paths to the row downloads it creates', async () => {
    renderDialog()
    await clickTemplateCard()
    await screen.findByRole('article', { name: fixtures.template.title })

    expect(useTemplateModelRowDownloads).toHaveBeenCalledWith({
      folderPaths: { checkpoints: ['/models/checkpoints'] },
    })
  })

  it('opens Detail with empty paths when the folder lookup fails', async () => {
    mocks.loadFolderPathsOnce.mockResolvedValueOnce(undefined)

    renderDialog()
    await clickTemplateCard()

    await screen.findByRole('article', { name: fixtures.template.title })
    expect(useTemplateModelRowDownloads).toHaveBeenCalledWith({
      folderPaths: {},
    })
  })
})
