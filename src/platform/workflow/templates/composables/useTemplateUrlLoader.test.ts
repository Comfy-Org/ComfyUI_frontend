import { useCanvasStore } from '@/renderer/core/canvas/canvasStore' // oxlint-disable-line comfy/no-restricted-paths
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'vue'
import { createApp, defineComponent } from 'vue'

import { i18n } from '@/i18n'
import { useTemplateUrlLoader as createTemplateUrlLoader } from '@/platform/workflow/templates/composables/useTemplateUrlLoader'
import type { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

/**
 * Unit tests for useTemplateUrlLoader composable
 *
 * Tests the behavior of loading templates via URL query parameters:
 * - ?template=flux_simple loads the template
 * - ?template=flux_simple&source=custom loads from custom source
 * - ?template=flux_simple&mode=linear loads template in linear mode
 * - Invalid template shows error toast
 * - Input validation for template, source, and mode parameters
 */

const preservedQueryMocks = vi.hoisted(() => ({
  clearPreservedQuery: vi.fn()
}))

// Mock vue-router
let mockQueryParams: Record<string, string | string[] | undefined> = {}
let mockHash: string | undefined
const mockRouterReplace = vi.fn()

vi.mock<unknown>(import('vue-router'), () => ({
  useRoute: vi.fn(() => ({
    query: mockQueryParams,
    get hash() {
      return mockHash
    }
  })),
  useRouter: vi.fn(() => ({
    replace: mockRouterReplace
  }))
}))

vi.mock(
  import('@/platform/navigation/preservedQueryManager'),
  () => preservedQueryMocks
)

// Mock template workflows composable
const mockLoadTemplates = vi.fn(async () => true)
const mockLoadWorkflowTemplate = vi.fn<
  ReturnType<typeof useTemplateWorkflows>['loadWorkflowTemplate']
>(async (_template, _source, activation) => {
  activation?.onActivated?.(fromPartial({ instanceId: 'template' }))
  return 'loaded'
})

vi.mock<unknown>(
  import('@/platform/workflow/templates/composables/useTemplateWorkflows'),
  () => ({
    useTemplateWorkflows: () => ({
      loadTemplates: mockLoadTemplates,
      loadWorkflowTemplate: mockLoadWorkflowTemplate
    })
  })
)

import { useToast } from '@/components/ui/toast/toastStore'

const apps: App<Element>[] = []

function useTemplateUrlLoader() {
  let result: ReturnType<typeof createTemplateUrlLoader> | undefined
  const app = createApp(
    defineComponent({
      setup() {
        result = createTemplateUrlLoader()
        return () => null
      }
    })
  )
  app.use(i18n)
  app.mount(document.createElement('div'))
  apps.push(app)
  if (!result) throw new Error('Template URL loader was not initialized')
  return result
}

afterEach(() => apps.splice(0).forEach((app) => app.unmount()))

beforeEach(() => {
  Object.assign(useCanvasStore(), { linearMode: false })
})

describe('useTemplateUrlLoader', () => {
  beforeEach(() => {
    mockQueryParams = {}
    mockHash = undefined
    Object.assign(useCanvasStore(), { linearMode: false })
  })

  it('does not load template when no query param present', () => {
    mockQueryParams = {}

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    void loadTemplateFromUrl()

    expect(mockLoadTemplates).not.toHaveBeenCalled()
    expect(mockLoadWorkflowTemplate).not.toHaveBeenCalled()
  })

  it('loads template when query param is present', async () => {
    mockQueryParams = { template: 'flux_simple' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadTemplates).toHaveBeenCalledTimes(1)
    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      undefined
    )
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledTimes(1)
  })

  it('retains the template URL intent until startup navigation settles', async () => {
    mockQueryParams = {
      template: 'flux_simple',
      source: 'default',
      mode: 'linear',
      workspace: 'workspace-2'
    }
    const loader = useTemplateUrlLoader()

    const activation = { isReady: () => true, isCurrent: () => true }
    expect(await loader.loadTemplateFromUrl(true, activation)).toEqual({
      id: 'flux_simple',
      source: 'default'
    })
    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      expect.objectContaining(activation)
    )
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(preservedQueryMocks.clearPreservedQuery).not.toHaveBeenCalled()

    mockHash = '#current-subgraph'
    await loader.clearTemplateUrlIntent()
    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workspace: 'workspace-2' },
      hash: '#current-subgraph'
    })
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledTimes(1)
  })

  it.for([
    { name: 'default', source: undefined, asked: [[['flux_simple']]] },
    { name: 'custom', source: 'my-pack', asked: [] }
  ])(
    'asks the catalog by name before it opens a $name template link',
    async ({ source, asked }) => {
      mockQueryParams = { template: 'flux_simple', ...(source && { source }) }
      const resolve = vi
        .spyOn(useWorkflowTemplatesStore(), 'resolveTemplatesByName')
        .mockResolvedValue(undefined)

      const { loadTemplateFromUrl } = useTemplateUrlLoader()
      await loadTemplateFromUrl()

      expect(resolve.mock.calls).toEqual(asked)
      expect(mockLoadWorkflowTemplate).toHaveBeenCalled()
    }
  )

  it('uses default source when source param is not provided', async () => {
    mockQueryParams = { template: 'flux_simple' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      undefined
    )
  })

  it('uses custom source when source param is provided', async () => {
    mockQueryParams = { template: 'custom-template', source: 'custom-module' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await expect(loadTemplateFromUrl()).resolves.toEqual({
      id: 'custom-template',
      source: 'custom-module'
    })

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'custom-template',
      'custom-module',
      undefined
    )
  })

  it.for(['not-started', 'graph-failed'] as const)(
    'does not add a toast when the template loader returns %s',
    async (result) => {
      mockQueryParams = { template: 'invalid-template' }
      mockLoadWorkflowTemplate.mockResolvedValueOnce(result)

      const { loadTemplateFromUrl } = useTemplateUrlLoader()
      await loadTemplateFromUrl()

      expect(useToast().toasts).toEqual([])
    }
  )

  it('handles array query params correctly', () => {
    // Vue Router can return string[] for duplicate params
    mockQueryParams = { template: ['first', 'second'] }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    void loadTemplateFromUrl()

    // Should not load when param is an array
    expect(mockLoadTemplates).not.toHaveBeenCalled()
  })

  it('rejects invalid template parameter with special characters', () => {
    // Test path traversal attempt
    mockQueryParams = { template: '../../../etc/passwd' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    void loadTemplateFromUrl()

    // Should not load invalid template
    expect(mockLoadTemplates).not.toHaveBeenCalled()
  })

  it('rejects invalid template parameter with slash', () => {
    mockQueryParams = { template: 'path/to/template' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    void loadTemplateFromUrl()

    // Should not load invalid template
    expect(mockLoadTemplates).not.toHaveBeenCalled()
  })

  it('accepts valid template parameter formats', async () => {
    const validTemplates = [
      'flux_simple',
      'flux-kontext-dev',
      'template123',
      'My_Template-2',
      'templates-1_click_multiple_scene_angles-v1.0' // template with version number containing dot
    ]

    for (const template of validTemplates) {
      vi.clearAllMocks()
      mockQueryParams = { template }

      const { loadTemplateFromUrl } = useTemplateUrlLoader()
      await loadTemplateFromUrl()

      expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
        template,
        'default',
        undefined
      )
    }
  })

  it('rejects invalid source parameter with special characters', () => {
    mockQueryParams = { template: 'flux_simple', source: '../malicious' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    void loadTemplateFromUrl()

    // Should not load with invalid source
    expect(mockLoadTemplates).not.toHaveBeenCalled()
  })

  it('accepts valid source parameter formats', async () => {
    const validSources = ['default', 'custom-module', 'my_source', 'source123']

    for (const source of validSources) {
      vi.clearAllMocks()
      mockQueryParams = { template: 'flux_simple', source }

      const { loadTemplateFromUrl } = useTemplateUrlLoader()
      await loadTemplateFromUrl()

      expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
        'flux_simple',
        source,
        undefined
      )
    }
  })

  it('shows error toast when exception is thrown', async () => {
    mockQueryParams = { template: 'flux_simple' }
    mockLoadTemplates.mockRejectedValueOnce(new Error('Network error'))

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(useToast().error).toHaveBeenCalledWith('Error', {
      description: i18n.global.t('templateWorkflows.error.loading')
    })
  })

  it('removes template params from URL after successful load', async () => {
    mockQueryParams = {
      template: 'flux_simple',
      source: 'custom',
      mode: 'linear',
      other: 'param'
    }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { other: 'param' }
    })
  })

  it('removes template params from URL even on error', async () => {
    mockQueryParams = { template: 'invalid', source: 'custom', other: 'param' }
    mockLoadWorkflowTemplate.mockResolvedValueOnce('not-started')

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { other: 'param' }
    })
  })

  it('removes template params from URL even on exception', async () => {
    mockQueryParams = { template: 'flux_simple', other: 'param' }
    mockLoadTemplates.mockRejectedValueOnce(new Error('Network error'))

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { other: 'param' }
    })
  })

  it('sets linear mode when mode=linear and template loads successfully', async () => {
    mockQueryParams = { template: 'flux_simple', mode: 'linear' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      expect.objectContaining({ onActivated: expect.any(Function) })
    )
    expect(useCanvasStore().linearMode).toBe(true)
  })

  it('leaves the current workflow mode alone after template input sync', async () => {
    mockQueryParams = { template: 'flux_simple', mode: 'linear' }
    mockLoadWorkflowTemplate.mockImplementationOnce(
      async (_template, _source, activation) => {
        activation?.onActivated?.(fromPartial({ instanceId: 'template' }))
        await Promise.resolve()
        useCanvasStore().linearMode = false
        return 'loaded'
      }
    )

    await useTemplateUrlLoader().loadTemplateFromUrl(true)

    expect(useCanvasStore().linearMode).toBe(false)
  })

  it('does not set linear mode when template loading fails', async () => {
    mockQueryParams = { template: 'invalid-template', mode: 'linear' }
    mockLoadWorkflowTemplate.mockResolvedValueOnce('graph-failed')

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(useCanvasStore().linearMode).toBe(false)
  })

  it('does not set linear mode when mode parameter is not linear', async () => {
    mockQueryParams = { template: 'flux_simple', mode: 'graph' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      undefined
    )
    expect(useCanvasStore().linearMode).toBe(false)
  })

  it('rejects invalid mode parameter with special characters', () => {
    mockQueryParams = { template: 'flux_simple', mode: '../malicious' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    void loadTemplateFromUrl()

    expect(mockLoadTemplates).not.toHaveBeenCalled()
  })

  it('handles array mode params correctly', () => {
    // Vue Router can return string[] for duplicate params
    mockQueryParams = {
      template: 'flux_simple',
      mode: ['linear', 'graph']
    }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    void loadTemplateFromUrl()

    // Should not load when mode param is an array
    expect(mockLoadTemplates).not.toHaveBeenCalled()
  })

  it('warns about unsupported mode values but continues loading', async () => {
    mockQueryParams = { template: 'flux_simple', mode: 'unsupported' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(console.warn).toHaveBeenCalledWith(
      '[useTemplateUrlLoader] Unsupported mode parameter: unsupported. Supported modes: linear'
    )
    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      undefined
    )
    expect(useCanvasStore().linearMode).toBe(false)
  })

  it('accepts supported mode parameter: linear', async () => {
    mockQueryParams = { template: 'flux_simple', mode: 'linear' }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      expect.objectContaining({ onActivated: expect.any(Function) })
    )
    expect(useCanvasStore().linearMode).toBe(true)
  })

  it('accepts valid format but warns about unsupported modes', async () => {
    const unsupportedModes = ['graph', 'mode123', 'my_mode-2']

    for (const mode of unsupportedModes) {
      vi.clearAllMocks()
      vi.mocked(console.warn).mockClear()
      Object.assign(useCanvasStore(), { linearMode: false })
      mockQueryParams = { template: 'flux_simple', mode }

      const { loadTemplateFromUrl } = useTemplateUrlLoader()
      await loadTemplateFromUrl()

      expect(console.warn).toHaveBeenCalledWith(
        `[useTemplateUrlLoader] Unsupported mode parameter: ${mode}. Supported modes: linear`
      )
      expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
        'flux_simple',
        'default',
        undefined
      )
      expect(useCanvasStore().linearMode).toBe(false)
    }
  })

  it('propagates search_id, search_session_id, and open_source from URL and strips them on cleanup', async () => {
    mockQueryParams = {
      template: 'flux_simple',
      source: 'default',
      search_id: 'search-abc-123',
      search_session_id: 'session-xyz-789',
      open_source: 'launcher_search',
      workspace: 'personal'
    }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      expect.objectContaining({
        searchId: 'search-abc-123',
        searchSessionId: 'session-xyz-789',
        openSource: 'launcher_search'
      })
    )
    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workspace: 'personal' },
      hash: undefined
    })
  })

  it('defaults openSource to launcher_search when search_id is present and ignores unsafe search_id values', async () => {
    mockQueryParams = {
      template: 'flux_simple',
      search_id: 'search-only-1'
    }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenLastCalledWith(
      'flux_simple',
      'default',
      expect.objectContaining({
        searchId: 'search-only-1',
        openSource: 'launcher_search'
      })
    )

    mockLoadWorkflowTemplate.mockClear()
    mockQueryParams = {
      template: 'flux_simple',
      search_id: '../bad id with spaces'
    }
    await useTemplateUrlLoader().loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      undefined
    )
  })

  it('parses prompt_prefill from URL, forwards it to loadWorkflowTemplate, and strips it on cleanup', async () => {
    const promptPrefill = {
      text: 'cinematic dragon over mountains',
      target: {
        nodeId: 6,
        nodeType: 'CLIPTextEncode',
        widgetName: 'text',
        widgetIndex: 0
      }
    }
    mockQueryParams = {
      template: 'flux_simple',
      search_id: 'search-prefill-1',
      prompt_prefill: JSON.stringify(promptPrefill),
      workspace: 'personal'
    }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      expect.objectContaining({
        searchId: 'search-prefill-1',
        openSource: 'launcher_search',
        promptPrefill
      })
    )
    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { workspace: 'personal' },
      hash: undefined
    })
  })

  it('ignores malformed prompt_prefill URL params without blocking template load', async () => {
    mockQueryParams = {
      template: 'flux_simple',
      prompt_prefill: '{invalid-json'
    }

    const { loadTemplateFromUrl } = useTemplateUrlLoader()
    await loadTemplateFromUrl()

    expect(mockLoadWorkflowTemplate).toHaveBeenCalledWith(
      'flux_simple',
      'default',
      undefined
    )
  })
})
