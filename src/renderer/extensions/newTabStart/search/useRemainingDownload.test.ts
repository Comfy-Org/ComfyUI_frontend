import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useTemplateModelAvailability } from '@/platform/workflow/templates/composables/useTemplateModelAvailability'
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

function template(name: string): TemplateInfo {
  return { name, mediaType: 'image', mediaSubtype: 'webp' } as TemplateInfo
}

beforeEach(() => {
  fetchMock.mockResolvedValue(Response.json({ nodes: [] }))
  remaining = GIB
  modelStore = useModelStore()
  modelStore.models = []
  vi.mocked(isLocalDesktopHost).mockReturnValue(true)
  vi.mocked(extractTemplateModelRequirementDetails).mockReturnValue([
    { model: { name: 'model.safetensors', directory: 'checkpoints' } }
  ] as never)
  vi.mocked(useTemplateModelAvailability).mockReturnValue({
    resolveAvailability: vi.fn().mockResolvedValue([])
  })
  vi.mocked(resolveTemplateModelMetadata).mockResolvedValue({
    status: 'completed',
    entries: []
  })
  vi.mocked(deriveTemplateModelSetup).mockReturnValue({ rows: [] } as never)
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
        errorType: 'new_tab_template_requirements_failed',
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
})
