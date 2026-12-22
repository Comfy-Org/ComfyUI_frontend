import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent } from 'vue'
import type { App } from 'vue'
import { createI18n } from 'vue-i18n'
import type { LocationQuery } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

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

const getAssetDetails = vi.hoisted(() =>
  vi.fn<(id: string) => Promise<AssetItem>>(),
)
vi.mock(import('@/platform/assets/services/assetService'), () => ({
  assetService: fromPartial({ getAssetDetails }),
}))

const openWorkflow = vi.hoisted(() => vi.fn(async () => true))
vi.mock(import('@/platform/assets/composables/useMediaAssetActions'), () => ({
  useMediaAssetActions: () => fromPartial({ openWorkflow }),
}))

const FILE = fromPartial<AssetItem>({ id: 'a-1', name: 'harbor.png' })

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
    mockRouteQuery.value = {}
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue(null)
    getAssetDetails.mockResolvedValue(FILE)
    useToast().toasts.splice(0)
  })

  it('opens the workflow of the linked file and removes the link', async () => {
    mockRouteQuery.value = { asset: 'a-1', workspace: 'w-1' }

    await loadFromUrl()

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workspace: 'w-1' },
    })
    expect(getAssetDetails).toHaveBeenCalledWith('a-1')
    expect(openWorkflow).toHaveBeenCalledWith(FILE)
    expect(warnings()).toEqual([])
  })

  it('opens a link that waited out the sign-in', async () => {
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue({
      asset: 'a-1',
    })

    await loadFromUrl()

    expect(openWorkflow).toHaveBeenCalledWith(FILE)
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'asset',
    )
  })

  it('leaves the link untouched while the lineage panel is off', async () => {
    Object.assign(flags, { lineagePanelEnabled: false })
    mockRouteQuery.value = { asset: 'a-1' }

    await loadFromUrl()

    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(getAssetDetails).not.toHaveBeenCalled()
    expect(openWorkflow).not.toHaveBeenCalled()
  })

  it('does nothing without a link', async () => {
    await loadFromUrl()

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

    expect(openWorkflow).not.toHaveBeenCalled()
    expect(warnings()).toEqual(['No workflow data found in this asset'])
    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
  })
})
