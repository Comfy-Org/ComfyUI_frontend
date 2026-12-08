import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import type { ModelFile } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useTemplateModelAvailability } from '@/platform/workflow/templates/composables/useTemplateModelAvailability'
import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'
import { resolveTemplateModelMetadata } from '@/platform/workflow/templates/utils/templateModelMetadata'
import { extractTemplateModelRequirementDetails } from '@/platform/workflow/templates/utils/templateModelRequirements'
import {
  deriveTemplateModelSetup,
  remainingModelDownloadTotal
} from '@/platform/workflow/templates/utils/templateModelSetup'
import { ComfyModelDef, useModelStore } from '@/stores/modelStore'
import { isLocalDesktopHost } from '@/utils/envUtil'

import { useRemainingDownload } from './useRemainingDownload'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(
  import('@/platform/workflow/templates/composables/useTemplateModelAvailability')
)
vi.mock(import('@/platform/workflow/templates/utils/templateModelMetadata'))
vi.mock(import('@/platform/workflow/templates/utils/templateModelRequirements'))
vi.mock(import('@/platform/workflow/templates/utils/templateModelSetup'))
vi.mock(import('@/utils/envUtil'))

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve))
}

const GIB = 1024 ** 3
type TestingModelStore = Omit<ReturnType<typeof useModelStore>, 'models'> & {
  models: ComfyModelDef[]
}

let modelStore: TestingModelStore
const fetchMock = vi.mocked(fetch)
let remaining = GIB
const MODEL: ModelFile = {
  name: 'model.safetensors',
  directory: 'checkpoints',
  url: 'https://example.com/model.safetensors'
}
let availability: ResolvedTemplateModelAvailability[] = []

function template(name: string): TemplateInfo {
  return { name, description: '', mediaType: 'image', mediaSubtype: 'webp' }
}

beforeEach(() => {
  fetchMock.mockResolvedValue(Response.json({ nodes: [] }))
  remaining = GIB
  availability = [{ model: MODEL, status: 'missing' }]
  modelStore = useModelStore()
  modelStore.models = []
  vi.mocked(isLocalDesktopHost).mockReturnValue(true)
  vi.mocked(extractTemplateModelRequirementDetails).mockReturnValue([
    { model: MODEL, usedBy: ['CheckpointLoaderSimple'] }
  ])
  vi.mocked(useTemplateModelAvailability).mockReturnValue({
    resolveAvailability: vi.fn(async () => availability)
  })
  vi.mocked(resolveTemplateModelMetadata).mockResolvedValue({
    status: 'completed',
    entries: []
  })
  vi.mocked(deriveTemplateModelSetup).mockReturnValue({
    rows: [],
    declarationTotal: { bytes: 0, isComplete: true }
  })
  vi.mocked(remainingModelDownloadTotal).mockImplementation(() => ({
    bytes: remaining,
    isComplete: true
  }))
})

describe('useRemainingDownload', () => {
  it('recomputes the total when the model inventory changes, without fetching the template again', async () => {
    const bytes = useRemainingDownload(() => template('inventory-change'))
    await flushPromises()
    expect(bytes.value).toBe(GIB)

    remaining = 0
    modelStore.models = [
      new ComfyModelDef('model.safetensors', 'checkpoints', 0)
    ]
    await flushPromises()

    expect(bytes.value).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('reports a failed template fetch and hides the detail', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }))

    const bytes = useRemainingDownload(() => template('missing-template'))
    await flushPromises()

    expect(bytes.value).toBeUndefined()
    expect(reportError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'error_loading_template_requirements',
        sentryMode: 'once_per_page'
      })
    )
  })

  it('reports a template that does not parse and hides the detail', async () => {
    fetchMock.mockResolvedValue(new Response('not json'))

    const bytes = useRemainingDownload(() => template('broken-template'))
    await flushPromises()

    expect(bytes.value).toBeUndefined()
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('reports a non-workflow template payload and retries on a later attempt', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json({ nodes: [] }))

    const first = useRemainingDownload(() => template('null-template'))
    await flushPromises()

    expect(first.value).toBeUndefined()
    expect(extractTemplateModelRequirementDetails).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'error_loading_template_requirements',
        tags: { reason: 'parse' }
      })
    )

    const second = useRemainingDownload(() => template('null-template'))
    await flushPromises()

    expect(second.value).toBe(GIB)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports a requirement extraction failure without caching the rejection', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ nodes: [] }))
      .mockResolvedValueOnce(Response.json({ nodes: [] }))
    vi.mocked(extractTemplateModelRequirementDetails).mockImplementationOnce(
      () => {
        throw new TypeError('bad workflow')
      }
    )

    const first = useRemainingDownload(() => template('extraction-failure'))
    await flushPromises()

    expect(first.value).toBeUndefined()
    expect(reportError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(
      expect.any(TypeError),
      expect.objectContaining({
        errorType: 'error_loading_template_requirements',
        tags: { reason: 'parse' }
      })
    )

    const second = useRemainingDownload(() => template('extraction-failure'))
    await flushPromises()

    expect(second.value).toBe(GIB)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('skips the model metadata lookup when every model is installed', async () => {
    availability = [{ model: MODEL, status: 'installed' }]

    const bytes = useRemainingDownload(() => template('all-installed'))
    await flushPromises()

    expect(bytes.value).toBeUndefined()
    expect(resolveTemplateModelMetadata).not.toHaveBeenCalled()
  })

  it('waits until the row is on screen before fetching anything', async () => {
    const onScreen = ref(false)

    useRemainingDownload(() => template('below-the-fold'), { onScreen })
    await flushPromises()
    expect(fetchMock).not.toHaveBeenCalled()

    onScreen.value = true
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('aborts the model metadata lookup when the row goes away', async () => {
    let signal: AbortSignal | undefined
    vi.mocked(resolveTemplateModelMetadata).mockImplementation(
      async (_models, options) => {
        signal = options?.signal
        return new Promise(() => {})
      }
    )
    const scope = effectScope()
    scope.run(() => useRemainingDownload(() => template('leaving-row')))
    await flushPromises()

    scope.stop()

    expect(signal?.aborted).toBe(true)
  })
})
