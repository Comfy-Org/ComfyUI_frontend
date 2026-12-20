import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

import type { AskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'

import { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import { i18n } from '@/i18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { app } from '@/scripts/app'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/scripts/app'))

const sourceMocks = vi.hoisted(() => ({
  source: 'static' as 'catalog' | 'static',
}))

vi.mock(
  import('@/platform/workflow/templates/composables/useCatalogTemplateSource'),
  () => ({
    useCatalogTemplateSource: () => ({
      source: () => sourceMocks.source,
      fallBackToStatic: () => {
        sourceMocks.source = 'static'
      },
      resumeCatalog: () => sourceMocks.source === 'catalog',
      retryCatalog: () => {},
      attempt: () => 0,
      endpointUrl: '/api/v1/catalog/templates',
      usageSource: 'comfy-cloud',
    }),
  }),
)

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function renderPicker(
  askAgentPort?: AskAgentPort,
  initialCategory?: string,
  { initialTemplate }: { initialTemplate?: string } = {},
) {
  const pinia = getActivePinia()
  assert.exists(pinia)
  const dialogStore = useDialogStore()
  const afterClose = vi.fn()
  useWorkflowTemplateSelectorDialog().show('appbuilder', {
    afterClose,
    initialCategory,
    initialTemplate,
  })
  render(
    defineComponent({
      setup() {
        return () =>
          dialogStore.dialogStack.map((dialog) =>
            h(dialog.component, dialog.contentProps),
          )
      },
    }),
    {
      global: {
        plugins: [pinia, i18n],
        stubs: { ProgressSpinner: true },
        provide: askAgentPort ? { [AskAgentPortKey]: askAgentPort } : {},
      },
    },
  )
  return { afterClose }
}

beforeEach(() => {
  sourceMocks.source = 'static'
  useSettingStore().settingValues = {
    'Comfy.Templates.SelectedModels': [],
    'Comfy.Templates.SelectedUseCases': [],
    'Comfy.Templates.SelectedRunsOn': [],
    'Comfy.Templates.SortBy': 'newest',
    'Comfy.Templates.HasOpenedLibrary': true,
  }
  vi.mocked(fetch).mockImplementation(async () =>
    Response.json({ version: 0.4, nodes: [], links: [] }),
  )
  const store = useWorkflowTemplatesStore()
  store.isLoaded = true
  const templates: typeof store.enhancedTemplates = [
    {
      name: 'example',
      sourceModule: 'default',
      title: 'Example',
      description: 'Example workflow',
      mediaType: 'image',
      mediaSubtype: 'png',
    },
  ]
  Object.assign(store, { enhancedTemplates: templates })
  vi.mocked(store.loadWorkflowTemplates).mockResolvedValue(undefined)
})

describe('template picker close lifecycle', () => {
  it.for([
    { state: 'cold', isLoaded: false },
    { state: 'warm', isLoaded: true },
  ])(
    'falls back when the requested category was removed ($state store)',
    async ({ isLoaded }) => {
      const store = useWorkflowTemplatesStore()
      store.isLoaded = isLoaded
      vi.mocked(store.loadWorkflowTemplates).mockImplementation(async () => {
        store.isLoaded = true
      })

      renderPicker(undefined, 'removed-category')

      expect(
        await screen.findByRole('heading', { name: 'Popular' }),
      ).toBeVisible()
    },
  )

  it.for([{ requested: 'popular' }, { requested: 'removed-category' }])(
    'resolves $requested when the catalog loads after the dialog gave up',
    async ({ requested }) => {
      const store = useWorkflowTemplatesStore()
      store.isLoaded = false

      renderPicker(undefined, requested)
      await screen.findByRole('button', { name: 'Basics' })
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Basics' })).toBeNull(),
      )
      store.isLoaded = true

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Popular' })).toHaveAttribute(
          'aria-current',
          'true',
        ),
      )
    },
  )

  it.for(['All Templates', 'Basics'])(
    'keeps %s when picked while the catalog is loading',
    async (category) => {
      const store = useWorkflowTemplatesStore()
      store.isLoaded = false
      Object.assign(store, {
        navGroupedTemplates: [
          { id: 'all', label: 'All Templates', icon: '' },
          { id: 'popular', label: 'Popular', icon: '' },
          { id: 'basics-basics', label: 'Basics', icon: '' },
        ],
      })
      const catalogLoad = deferred<void>()
      vi.mocked(store.loadWorkflowTemplates).mockReturnValue(
        catalogLoad.promise,
      )
      renderPicker(undefined, 'removed-category')

      await userEvent.click(
        await screen.findByRole('button', { name: category }),
      )
      store.isLoaded = true
      catalogLoad.resolve()

      expect(
        await screen.findByRole('heading', { name: category }),
      ).toBeVisible()
      await waitFor(() =>
        expect(screen.getByRole('button', { name: category })).toHaveAttribute(
          'aria-current',
          'true',
        ),
      )
    },
  )

  it.for([
    {
      outcome: 'success',
      loaded: true,
      settle: (load: ReturnType<typeof deferred<boolean>>) =>
        load.resolve(true),
    },
    {
      outcome: 'rejection',
      loaded: false,
      settle: (load: ReturnType<typeof deferred<boolean>>) => {
        load.reject(new Error('Graph load failed'))
      },
    },
    {
      outcome: 'false result',
      loaded: false,
      settle: (load: ReturnType<typeof deferred<boolean>>) =>
        load.resolve(false),
    },
  ])('finishes the closed session after graph load $outcome', async (row) => {
    const graphLoad = deferred<boolean>()
    vi.mocked(app.loadGraphData).mockReturnValueOnce(graphLoad.promise)
    const { afterClose } = renderPicker()

    await userEvent.click(
      await screen.findByTestId('template-workflow-example'),
    )
    await waitFor(() =>
      expect(screen.queryByTestId('template-workflow-example')).toBeNull(),
    )
    expect(afterClose).not.toHaveBeenCalled()

    row.settle(graphLoad)

    await waitFor(() => expect(afterClose).toHaveBeenCalledOnce())
    expect(
      useTelemetry()?.trackTemplateLibraryClosed,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ template_selected: row.loaded }),
    )
  })

  it('opens the initial template as if it had been picked', async () => {
    vi.mocked(app.loadGraphData).mockResolvedValue(true)
    const { afterClose } = renderPicker(undefined, undefined, {
      initialTemplate: 'example',
    })

    await waitFor(() => expect(afterClose).toHaveBeenCalledOnce())
    expect(app.loadGraphData).toHaveBeenCalledOnce()
  })

  it('does not open the initial template once the dialog was closed while the catalog loaded', async () => {
    const store = useWorkflowTemplatesStore()
    store.isLoaded = false
    renderPicker(undefined, undefined, { initialTemplate: 'example' })
    await screen.findByRole('button', { name: 'Basics' })

    useWorkflowTemplateSelectorDialog().hide()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Basics' })).toBeNull(),
    )
    store.isLoaded = true
    await new Promise((resolve) => setTimeout(resolve))

    expect(app.loadGraphData).not.toHaveBeenCalled()
  })

  it('keeps the picker open after a fetch failure', async () => {
    const { afterClose } = renderPicker()
    const template = await screen.findByTestId('template-workflow-example')
    vi.mocked(fetch).mockRejectedValueOnce(new Error('Fetch failed'))

    await userEvent.click(template)
    await waitFor(() =>
      expect(useWorkflowTemplatesStore().loadingTemplateId).toBeNull(),
    )

    expect(screen.getByTestId('template-workflow-example')).toBeInTheDocument()
    expect(afterClose).not.toHaveBeenCalled()
    expect(useTelemetry()?.trackTemplateLibraryClosed).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'malformed', isRemote: false },
    {
      name: 'throwing',
      isRemote: () => {
        throw new Error('Host detection failed')
      },
    },
  ])(
    'cancels a selection after $name host detection and allows retry',
    async ({ isRemote }) => {
      const getTemplateInputAssets = vi.fn(async () => [])
      const downloadTemplateInputAsset = vi.fn()
      vi.stubGlobal('__comfyDesktop2', {
        isRemote,
        getTemplateInputAssets,
        downloadTemplateInputAsset,
      })
      vi.mocked(app.loadGraphData).mockResolvedValue(true)
      const { afterClose } = renderPicker()
      const card = await screen.findByTestId('template-workflow-example')

      await userEvent.click(card)
      await waitFor(() =>
        expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
          surface: 'graph',
          errorType: 'error_loading_template',
        }),
      )

      expect(useWorkflowTemplatesStore().loadingTemplateId).toBeNull()
      expect(card).toBeInTheDocument()
      expect(afterClose).not.toHaveBeenCalled()
      expect(app.loadGraphData).not.toHaveBeenCalled()
      expect(getTemplateInputAssets).not.toHaveBeenCalled()
      expect(downloadTemplateInputAsset).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ method: 'POST' }),
      )

      vi.stubGlobal('__comfyDesktop2', {
        isRemote: () => false,
        getTemplateInputAssets,
      })
      await userEvent.click(card)
      await waitFor(() => expect(afterClose).toHaveBeenCalledOnce())

      expect(useWorkflowTemplatesStore().loadingTemplateId).toBeNull()
      expect(app.loadGraphData).toHaveBeenCalledOnce()
      expect(downloadTemplateInputAsset).not.toHaveBeenCalled()
    },
  )

  it('keeps a reopened picker open when another graph load is busy', async () => {
    const store = useWorkflowTemplatesStore()
    const controller = store.startTemplateLoad('previous')
    assert.exists(controller)
    store.startTemplateGraphLoad(controller)
    const { afterClose } = renderPicker()

    await userEvent.click(
      await screen.findByTestId('template-workflow-example'),
    )

    expect(screen.getByTestId('template-workflow-example')).toBeInTheDocument()
    expect(afterClose).not.toHaveBeenCalled()
    expect(useTelemetry()?.trackTemplateLibraryClosed).not.toHaveBeenCalled()
    expect(store.loadingTemplateId).toBe('previous')
  })
})

describe('template tags', () => {
  it('discloses the hidden tags on tap without opening the template', async () => {
    const store = useWorkflowTemplatesStore()
    Object.assign(store, {
      enhancedTemplates: store.enhancedTemplates.map((template) => ({
        ...template,
        tags: ['Image', 'Upscale', 'Video', 'R&D'],
      })),
    })
    renderPicker()

    await userEvent.pointer({
      keys: '[TouchA]',
      target: await screen.findByRole('button', {
        name: '+2 more: Video, R&D',
      }),
    })

    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'Video, R&D',
    )
    expect(useWorkflowTemplatesStore().loadingTemplateId).toBeNull()
  })
})

describe('template search with no results', () => {
  function askAgentPort(canAskAgent = true) {
    return {
      canAskAgent: ref(canAskAgent),
      askAgentAboutIssues: vi.fn(async () => {}),
    }
  }

  async function searchFor(query: string) {
    await userEvent.type(await screen.findByRole('textbox'), query)
    await screen.findByText('No templates found', {}, { timeout: 3000 })
  }

  it('offers the agent and asks about the search, closing the picker', async () => {
    const port = askAgentPort()
    const { afterClose } = renderPicker(port)
    await searchFor('gguf')

    expect(screen.getByText(/Try other words, or/)).toBeVisible()
    await userEvent.click(
      screen.getByRole('button', { name: 'ask agent for help' }),
    )

    expect(port.askAgentAboutIssues).toHaveBeenCalledWith(
      expect.objectContaining({
        entryPoint: 'template_search',
        label: 'gguf',
        problems: [
          expect.objectContaining({
            category: 'search_no_results',
            message: expect.stringContaining('gguf'),
          }),
        ],
      }),
    )
    await waitFor(() => expect(afterClose).toHaveBeenCalled())
  })

  it('tells the agent which filters were on', async () => {
    useSettingStore().settingValues['Comfy.Templates.SelectedRunsOn'] = [
      'ComfyUI',
    ]
    const port = askAgentPort()
    renderPicker(port)
    await searchFor('gguf')

    await userEvent.click(
      screen.getByRole('button', { name: 'ask agent for help' }),
    )

    expect(port.askAgentAboutIssues).toHaveBeenCalledWith(
      expect.objectContaining({
        problems: [expect.objectContaining({ details: 'Runs on: ComfyUI' })],
      }),
    )
  })

  it('keeps the plain hint when the agent is not available', async () => {
    renderPicker(askAgentPort(false))
    await searchFor('gguf')

    expect(
      screen.getByText('Try adjusting your search or filters'),
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'ask agent for help' }),
    ).toBeNull()
  })
})

const catalogItem = {
  name: 'from-catalog',
  title: 'From catalog',
  description: 'From the catalog',
  mediaType: 'image',
  mediaSubtype: 'webp',
  workflowUrl: '/api/v1/catalog/media/uid/1',
  workflowSha256: 'sha',
  thumbnailUrls: [],
  inputUrls: {},
  inputSha256: {},
  category: { key: 'foundation-image', title: 'Image' },
}

async function settleMicrotasks() {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
  await nextTick()
}

function catalogCalls(): string[] {
  return vi
    .mocked(fetch)
    .mock.calls.map(([input]) => String(input))
    .filter((url) => url.includes('/api/v1/catalog/templates'))
}

describe('template source', () => {
  it('makes no catalog call when the flag is off', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderPicker()
    await screen.findByTestId('template-workflow-example')

    await user.type(
      await screen.findByRole('textbox', { name: /search/i }),
      'example',
    )
    await vi.advanceTimersByTimeAsync(1000)

    expect(catalogCalls()).toEqual([])
  })

  it('opens on the requested catalog category once the catalog sidebar loads', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('/api/v1/catalog/templates')
        ? Response.json({
            snapshot_id: 's',
            total: 1,
            items: [catalogItem],
            facets: {
              categories: [
                { key: 'all', count: 1 },
                { key: 'popular', count: 1 },
                { key: 'foundation-image', title: 'Image', count: 1 },
              ],
              models: [],
              tags: [],
              runs_on: [],
            },
          })
        : Response.json({}),
    )
    renderPicker(undefined, 'foundation-image')
    await screen.findByTestId('template-workflow-from-catalog')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Image' })).toHaveAttribute(
        'aria-current',
        'true',
      ),
    )
    await nextTick()

    expect(
      catalogCalls().map((url) =>
        new URL(url, 'https://x').searchParams.get('category'),
      ),
    ).toEqual(['foundation-image'])
  })

  it('moves a Basics click made while loading to the catalog Basics category', async () => {
    sourceMocks.source = 'catalog'
    const firstAnswer = deferred<Response>()
    const pageWithBasics = () =>
      Response.json({
        snapshot_id: 's',
        total: 1,
        items: [catalogItem],
        facets: {
          categories: [
            { key: 'all', count: 1 },
            { key: 'basics-product-&-ads', title: 'Product & Ads', count: 1 },
          ],
          models: [],
          tags: [],
          runs_on: [],
        },
      })
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (!String(input).includes('/api/v1/catalog/templates'))
        return Response.json({})
      return catalogCalls().length === 1
        ? firstAnswer.promise
        : pageWithBasics()
    })
    const user = userEvent.setup()
    renderPicker()
    await user.click(await screen.findByText('Basics'))
    firstAnswer.resolve(pageWithBasics())

    await waitFor(() =>
      expect(
        catalogCalls().map((url) =>
          new URL(url, 'https://x').searchParams.get('category'),
        ),
      ).toContain('basics-product-&-ads'),
    )
  })

  it('keeps the Extensions group in catalog mode and shows its local templates', async () => {
    sourceMocks.source = 'catalog'
    const store = useWorkflowTemplatesStore()
    const custom: typeof store.enhancedTemplates = [
      {
        name: 'custom-example',
        sourceModule: 'my-pack',
        title: 'Custom example',
        description: 'From a custom node pack',
        mediaType: 'image',
        mediaSubtype: 'png',
      },
    ]
    Object.assign(store, {
      enhancedTemplates: [...store.enhancedTemplates, ...custom],
    })
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('/api/v1/catalog/templates')
        ? Response.json({ snapshot_id: 's', total: 1, items: [catalogItem] })
        : Response.json({}),
    )
    const user = userEvent.setup()
    renderPicker()

    await screen.findByTestId('template-workflow-from-catalog')
    await user.click(await screen.findByText('my-pack'))

    expect(screen.getByText('Extensions')).toBeTruthy()
    expect(
      await screen.findByTestId('template-workflow-custom-example'),
    ).toBeTruthy()
    expect(catalogCalls()).toHaveLength(1)
  })

  it('shows skeletons, not the empty state, until the first catalog answer, then its cards', async () => {
    sourceMocks.source = 'catalog'
    const answer = deferred<Response>()
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('/api/v1/catalog/templates')
        ? answer.promise
        : Response.json({}),
    )
    const templatesLoad = deferred<void>()
    vi.mocked(
      useWorkflowTemplatesStore().loadWorkflowTemplates,
    ).mockReturnValue(templatesLoad.promise)
    renderPicker()
    await waitFor(() => expect(catalogCalls()).toHaveLength(1))
    templatesLoad.resolve()
    await templatesLoad.promise
    await settleMicrotasks()

    expect(screen.queryByText('No templates found')).toBeNull()

    answer.resolve(
      Response.json({
        snapshot_id: 's',
        total: 1,
        items: [catalogItem],
      }),
    )

    expect(
      await screen.findByTestId('template-workflow-from-catalog'),
    ).toBeTruthy()
    expect(screen.queryByTestId('template-workflow-example')).toBeNull()
  })
})
