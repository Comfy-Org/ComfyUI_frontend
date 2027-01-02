import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent } from 'vue'
import type { App } from 'vue'
import { createI18n } from 'vue-i18n'
import type { LocationQuery } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

import { useAssetWorkflowUrlLoader as createLoader } from './useAssetWorkflowUrlLoader'

const preservedQueryMocks = vi.hoisted(() => ({
  clearPreservedQuery: vi.fn(),
  hydratePreservedQuery: vi.fn(),
  mergePreservedQueryIntoQuery: vi.fn(),
}))
vi.mock(
  import('@/platform/navigation/preservedQueryManager'),
  () => preservedQueryMocks,
)

const mockRouteQuery = vi.hoisted<{ value: LocationQuery }>(() => ({
  value: {},
}))
const mockRouterReplace = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock<unknown>(import('vue-router'), () => ({
  useRoute: () => ({ query: mockRouteQuery.value }),
  useRouter: () => ({ replace: mockRouterReplace }),
}))

const flags = vi.hoisted(() => ({ lineagePanelEnabled: true }))
vi.mock(import('@/composables/useFeatureFlags'), () => ({
  useFeatureFlags: () => fromPartial({ flags }),
}))

function publishWorkspaceAnswer(lineagePanelEnabled: boolean) {
  Object.assign(flags, { lineagePanelEnabled })
  useRemoteConfigStore().acceptConfig(
    { lineage_panel_enabled: lineagePanelEnabled },
    true,
  )
}

const refreshRemoteConfig = vi.hoisted(() => vi.fn<() => Promise<void>>())
vi.mock(import('@/platform/remoteConfig/refreshRemoteConfig'), () => ({
  refreshRemoteConfig,
}))

const getAssetDetails = vi.hoisted(() =>
  vi.fn<(id: string) => Promise<AssetItem>>(),
)
vi.mock(import('@/platform/assets/services/assetService'), () => ({
  assetService: fromPartial({ getAssetDetails }),
}))

const JOB_WORKFLOW = fromPartial<ComfyWorkflowJSON>({ nodes: [], links: [] })
const getJobWorkflow = vi.hoisted(() =>
  vi.fn<(jobId: string) => Promise<ComfyWorkflowJSON | undefined>>(),
)
vi.mock(import('@/platform/queue/services/jobOutputCache'), () => ({
  getJobWorkflow,
  getJobApiPrompt: async () => undefined,
}))

const openWorkflowAction = vi.hoisted(() =>
  vi.fn(async () => ({ success: true })),
)
vi.mock(
  import('@/platform/workflow/management/services/workflowActionsService'),
  () => ({
    useWorkflowActionsService: () => fromPartial({ openWorkflowAction }),
  }),
)

const FILE = fromPartial<AssetItem>({
  id: 'a-1',
  name: 'harbor.mp4',
  tags: ['output'],
  job_id: 'job-1',
})
const UPLOAD = fromPartial<AssetItem>({
  id: 'u-1',
  name: 'with-workflow.png',
  tags: ['input'],
})
const fileRequests = vi.fn<typeof fetch>(
  async () => new Response(null, { status: 404 }),
)

const apps: App<Element>[] = []

function loadFromUrl() {
  let loader: ReturnType<typeof createLoader> | undefined
  const app = createApp(
    defineComponent({
      setup() {
        loader = createLoader()
        return () => null
      },
    }),
  )
  app.use(
    createI18n({ legacy: false, locale: 'en', messages: { en: enMessages } }),
  )
  app.mount(document.createElement('div'))
  apps.push(app)
  if (!loader) throw new Error('loader not initialized')
  return loader.loadAssetWorkflowFromUrl()
}

function warnings() {
  return useToast().toasts.map((toast) => toast.description)
}

afterEach(() => {
  for (const app of apps.splice(0)) app.unmount()
})

describe('useAssetWorkflowUrlLoader', () => {
  beforeEach(() => {
    Object.assign(flags, { lineagePanelEnabled: true })
    refreshRemoteConfig.mockImplementation(async () =>
      publishWorkspaceAnswer(flags.lineagePanelEnabled),
    )
    mockRouteQuery.value = {}
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue(null)
    getAssetDetails.mockResolvedValue(FILE)
    getJobWorkflow.mockResolvedValue(JOB_WORKFLOW)
    vi.mocked(fetch).mockImplementation(fileRequests)
    useToast().toasts.splice(0)
  })

  it('opens the workflow of the linked file and removes the link', async () => {
    mockRouteQuery.value = { asset: 'a-1', workspace: 'w-1' }

    await loadFromUrl()

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workspace: 'w-1' },
    })
    expect(getAssetDetails).toHaveBeenCalledWith('a-1')
    expect(getJobWorkflow).toHaveBeenCalledWith('job-1')
    expect(openWorkflowAction).toHaveBeenCalledWith(JOB_WORKFLOW, 'harbor.json')
    expect(warnings()).toEqual(['Workflow opened in new tab'])
  })

  it('reads the workflow embedded in an uploaded file', async () => {
    getAssetDetails.mockResolvedValue(UPLOAD)
    mockRouteQuery.value = { asset: 'u-1' }

    await loadFromUrl()

    expect(getJobWorkflow).not.toHaveBeenCalled()
    expect(fileRequests).toHaveBeenCalledWith(
      expect.stringContaining('with-workflow.png'),
    )
    expect(warnings()).toEqual(['No workflow data found in this asset'])
  })

  it('opens the workflow inside a published file whose job it cannot read', async () => {
    const fileWorkflow = { nodes: [], links: [], extra: { from: 'file' } }
    getAssetDetails.mockResolvedValue(
      fromPartial<AssetItem>({
        id: 'p-1',
        name: 'published.json',
        tags: ['output'],
        job_id: 'job-of-someone-else',
      }),
    )
    getJobWorkflow.mockResolvedValue(undefined)
    fileRequests.mockImplementation(async (url) =>
      String(url).includes('published.json')
        ? new Response(JSON.stringify(fileWorkflow))
        : new Response(null, { status: 404 }),
    )
    mockRouteQuery.value = { asset: 'p-1' }

    await loadFromUrl()

    expect(openWorkflowAction).toHaveBeenCalledWith(
      fileWorkflow,
      'published.json',
    )
    expect(warnings()).toEqual(['Workflow opened in new tab'])
  })

  it('opens a link that waited out the sign-in', async () => {
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue({
      asset: 'a-1',
    })

    await loadFromUrl()

    expect(openWorkflowAction).toHaveBeenCalledWith(JOB_WORKFLOW, 'harbor.json')
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'asset',
    )
  })

  it('leaves the link untouched while the lineage panel is off for the workspace', async () => {
    Object.assign(flags, { lineagePanelEnabled: false })
    mockRouteQuery.value = { asset: 'a-1' }

    await loadFromUrl()

    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(getAssetDetails).not.toHaveBeenCalled()
    expect(openWorkflowAction).not.toHaveBeenCalled()
    expect(preservedQueryMocks.clearPreservedQuery).not.toHaveBeenCalled()
    expect(warnings()).toEqual([])
  })

  it('opens the link once the selected workspace turns the lineage panel on', async () => {
    Object.assign(flags, { lineagePanelEnabled: false })
    refreshRemoteConfig.mockImplementation(async () =>
      publishWorkspaceAnswer(true),
    )
    mockRouteQuery.value = { asset: 'a-1' }

    await loadFromUrl()

    expect(openWorkflowAction).toHaveBeenCalledWith(JOB_WORKFLOW, 'harbor.json')
  })

  it('waits for the answer of a newer refresh that replaced its own', async () => {
    Object.assign(flags, { lineagePanelEnabled: false })
    refreshRemoteConfig.mockImplementation(async () => {
      setTimeout(() => publishWorkspaceAnswer(true), 300)
    })
    mockRouteQuery.value = { asset: 'a-1' }

    await loadFromUrl()

    expect(openWorkflowAction).toHaveBeenCalledWith(JOB_WORKFLOW, 'harbor.json')
  })

  it('gives up waiting and leaves the link untouched when no answer arrives', async () => {
    vi.useFakeTimers()
    Object.assign(flags, { lineagePanelEnabled: false })
    refreshRemoteConfig.mockImplementation(async () => {})
    mockRouteQuery.value = { asset: 'a-1' }

    const loading = loadFromUrl()
    await vi.advanceTimersByTimeAsync(10_000)
    await loading
    vi.useRealTimers()

    expect(openWorkflowAction).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('does nothing without a link', async () => {
    await loadFromUrl()

    expect(refreshRemoteConfig).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(getAssetDetails).not.toHaveBeenCalled()
  })

  it('reads an id with path characters as one asset id', async () => {
    mockRouteQuery.value = { asset: '../jobs?x=1' }

    await loadFromUrl()

    expect(getAssetDetails).toHaveBeenCalledWith('..%2Fjobs%3Fx%3D1')
  })

  it.for([
    { when: 'the file cannot be read', asset: 'gone' },
    { when: 'the link is empty', asset: '' },
    { when: 'the link names several files', asset: ['a-1', 'a-2'] },
  ])('says there is no workflow when $when', async ({ asset }) => {
    getAssetDetails.mockRejectedValue(new Error('404'))
    mockRouteQuery.value = { asset }

    await loadFromUrl()

    expect(openWorkflowAction).not.toHaveBeenCalled()
    expect(warnings()).toEqual(['No workflow data found in this asset'])
    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
  })
})
