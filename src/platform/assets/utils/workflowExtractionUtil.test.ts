import { assetItemSchema } from '@comfyorg/assets-core/schema'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { IncompleteMetadataScan } from '@/scripts/metadata/exif'
import { JxlReadError } from '@/scripts/metadata/jxl'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))
vi.mock(import('@/platform/queue/services/jobOutputCache'), () => ({
  getJobWorkflow: vi.fn(),
  getJobApiPrompt: vi.fn(),
}))
vi.mock(import('@/scripts/metadata/parser'), { spy: true })

const flags = vi.hoisted(() => ({ lineagePanelEnabled: false }))
vi.mock(import('@/composables/useFeatureFlags'), () => ({
  useFeatureFlags: () => fromPartial({ flags }),
}))

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))

import {
  getJobApiPrompt,
  getJobWorkflow,
} from '@/platform/queue/services/jobOutputCache'
import { blankGraph } from '@/scripts/defaultGraph'
import { getWorkflowDataFromFile } from '@/scripts/metadata/parser'

import {
  extractApiPromptFromAsset,
  extractWorkflowFromAsset,
  supportsWorkflowMetadata,
} from './workflowExtractionUtil'

function makeAsset(overrides: Partial<AssetItem> = {}): AssetItem {
  return fromPartial({
    id: 'asset-1',
    name: 'image.png',
    tags: [],
    ...overrides,
  })
}

const jobMetadata = { jobId: 'job-42', nodeId: 0, subfolder: '' }

function mockFetchOk(blob: Blob): void {
  vi.mocked(fetch).mockImplementation(async () => new Response(blob))
}

describe('extractWorkflowFromAsset', () => {
  beforeEach(() => {
    Object.assign(flags, { lineagePanelEnabled: false })
  })

  it.for(['limit', 'compressedExif'] as const)(
    'does not report %s as a read failure',
    async (reason) => {
      mockFetchOk(new Blob([], { type: 'image/jxl' }))
      vi.mocked(getWorkflowDataFromFile).mockResolvedValueOnce(
        new IncompleteMetadataScan(reason),
      )
      expect(
        await extractWorkflowFromAsset(makeAsset({ name: 'image.jxl' })),
      ).toEqual({ workflow: null, filename: 'image.json' })
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it('reports an unreadable JPEG XL once and returns no workflow', async () => {
    mockFetchOk(new Blob([], { type: 'image/jxl' }))
    const error = new JxlReadError(new DOMException('read failed'))
    vi.mocked(getWorkflowDataFromFile).mockResolvedValue(error)

    const result = await extractWorkflowFromAsset(
      makeAsset({ name: 'image.jxl' }),
    )

    expect(result).toEqual({ workflow: null, filename: 'image.json' })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
      errorType: 'error_reading_jxl_metadata',
      surface: 'assets',
    })
  })

  it('routes output assets through the jobs API', async () => {
    vi.mocked(getJobWorkflow).mockResolvedValue(blankGraph)

    const result = await extractWorkflowFromAsset(
      makeAsset({ user_metadata: jobMetadata }),
    )

    expect(getJobWorkflow).toHaveBeenCalledWith('job-42')
    expect(result).toEqual({ workflow: blankGraph, filename: 'image.json' })
  })

  it('returns null workflow when the jobs API resolves nothing', async () => {
    vi.mocked(getJobWorkflow).mockResolvedValue(undefined)

    const result = await extractWorkflowFromAsset(
      makeAsset({ user_metadata: jobMetadata }),
    )

    expect(result).toEqual({ workflow: null, filename: 'image.json' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reads the workflow inside the file when the job has none and the lineage panel is on', async () => {
    Object.assign(flags, { lineagePanelEnabled: true })
    vi.mocked(getJobWorkflow).mockResolvedValue(undefined)
    mockFetchOk(new Blob(['ignored'], { type: 'image/png' }))
    vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
      workflow: JSON.stringify(blankGraph),
    })

    const result = await extractWorkflowFromAsset(
      makeAsset({ user_metadata: jobMetadata }),
    )

    expect(result).toEqual({ workflow: blankGraph, filename: 'image.json' })
  })

  it('parses a string workflow from embedded file metadata', async () => {
    mockFetchOk(new Blob(['ignored'], { type: 'image/png' }))
    vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
      workflow: JSON.stringify(blankGraph),
    })

    const result = await extractWorkflowFromAsset(makeAsset())

    expect(result.workflow).toEqual(blankGraph)
    expect(result.filename).toBe('image.json')
  })

  it('coerces bare NaN/Infinity in a string workflow to null', async () => {
    mockFetchOk(new Blob(['ignored'], { type: 'image/png' }))
    vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
      workflow:
        '{"last_node_id":1,"last_link_id":0,"version":1,"links":[],"nodes":[{"id":1,"type":"KSampler","widgets_values":[NaN,Infinity]}]}',
    })

    const result = await extractWorkflowFromAsset(makeAsset())

    expect(result.workflow).toMatchObject({
      nodes: [{ id: 1, type: 'KSampler', widgets_values: [null, null] }],
    })
  })

  it('passes through an object workflow without re-parsing', async () => {
    mockFetchOk(new Blob(['ignored'], { type: 'image/png' }))
    vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
      workflow: blankGraph,
    })

    const result = await extractWorkflowFromAsset(makeAsset())

    expect(result.workflow).toBe(blankGraph)
  })

  it('returns null workflow when fetch fails', async () => {
    vi.mocked(fetch).mockImplementation(
      async () => new Response(null, { status: 500 }),
    )

    const result = await extractWorkflowFromAsset(makeAsset())

    expect(result).toEqual({ workflow: null, filename: 'image.json' })
    expect(getWorkflowDataFromFile).not.toHaveBeenCalled()
  })

  it('returns null workflow when the file has no embedded workflow', async () => {
    mockFetchOk(new Blob(['ignored'], { type: 'image/png' }))
    vi.mocked(getWorkflowDataFromFile).mockResolvedValue({})

    const result = await extractWorkflowFromAsset(makeAsset())

    expect(result).toEqual({ workflow: null, filename: 'image.json' })
  })

  it('swallows errors during extraction and logs them', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('network down'))

    const result = await extractWorkflowFromAsset(makeAsset())

    expect(result).toEqual({ workflow: null, filename: 'image.json' })
    expect(console.error).toHaveBeenCalledWith(
      'Failed to extract workflow from asset:',
      expect.any(Error),
    )
  })

  it('strips the original extension when computing the .json filename', async () => {
    mockFetchOk(new Blob(['ignored'], { type: 'image/webp' }))
    vi.mocked(getWorkflowDataFromFile).mockResolvedValue({})

    const result = await extractWorkflowFromAsset(
      makeAsset({ name: 'foo.webp' }),
    )

    expect(result.filename).toBe('foo.json')
  })
})

const storedHash = `${'ab'.repeat(32)}.png`

function pngWithWorkflow(): Blob {
  const chunk = (type: string, data: Uint8Array) => {
    const bytes = new Uint8Array(12 + data.length)
    new DataView(bytes.buffer).setUint32(0, data.length)
    bytes.set(new TextEncoder().encode(type), 4)
    bytes.set(data, 8)
    return bytes
  }
  const workflowText = new TextEncoder().encode(
    `workflow\0${JSON.stringify(blankGraph)}`,
  )
  return new Blob(
    [
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', new Uint8Array(13)),
      chunk('tEXt', workflowText),
      chunk('IEND', new Uint8Array(0)),
    ],
    { type: 'image/png' },
  )
}

function serveFileOnlyAt(servedPath: string): void {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const requested = input instanceof Request ? input.url : String(input)
    const { pathname, search } = new URL(requested, 'http://localhost')
    return pathname + search === servedPath
      ? new Response(pngWithWorkflow())
      : new Response(null, { status: 404 })
  })
}

describe('extractWorkflowFromAsset file location', () => {
  beforeEach(() => {
    distribution.isCloud = false
  })

  it.for([
    {
      source: 'a Cloud upload by its asset id',
      isCloud: true,
      asset: { name: 'upload.png', hash: storedHash, tags: ['input'] },
      servedPath: '/api/assets/asset-1/content',
    },
    {
      source: 'a Cloud output without a job by its asset id',
      isCloud: true,
      asset: { name: 'render.png', hash: storedHash, tags: ['output'] },
      servedPath: '/api/assets/asset-1/content',
    },
    {
      source: 'a Cloud upload listed without a hash by its name',
      isCloud: true,
      asset: { name: storedHash, tags: ['input'] },
      servedPath: `/api/view?filename=${storedHash}&type=input`,
    },
    {
      source: 'a local upload by its name',
      isCloud: false,
      asset: { name: 'upload.png', hash: 'blake3:abab', tags: ['input'] },
      servedPath: '/api/view?filename=upload.png&type=input',
    },
  ])(
    'opens the embedded workflow of $source',
    async ({ isCloud, asset, servedPath }) => {
      distribution.isCloud = isCloud
      serveFileOnlyAt(servedPath)

      const { workflow } = await extractWorkflowFromAsset(makeAsset(asset))

      expect(workflow).toEqual(blankGraph)
    },
  )

  it('opens a Cloud output from its job without loading the file', async () => {
    distribution.isCloud = true
    vi.mocked(getJobWorkflow).mockResolvedValue(blankGraph)

    const { workflow } = await extractWorkflowFromAsset(
      makeAsset({ hash: storedHash, user_metadata: jobMetadata }),
    )

    expect(workflow).toEqual(blankGraph)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('extractApiPromptFromAsset', () => {
  const apiPrompt = { '1': { class_type: 'KSampler', inputs: {} } }

  it('returns the stored API graph for an output asset', async () => {
    vi.mocked(getJobApiPrompt).mockResolvedValue(apiPrompt)

    await expect(
      extractApiPromptFromAsset(makeAsset({ user_metadata: jobMetadata })),
    ).resolves.toEqual(apiPrompt)
    expect(getJobApiPrompt).toHaveBeenCalledWith('job-42')
  })

  const nonJobMetadata: [string, AssetItem['user_metadata']][] = [
    ['absent', undefined],
    ['missing jobId', { nodeId: 0, subfolder: '' }],
    ['non-string jobId', { jobId: 42, nodeId: 0, subfolder: '' }],
    ['missing subfolder', { jobId: 'job-42', nodeId: 0 }],
  ]

  it.for(nonJobMetadata)(
    'returns undefined without calling the jobs API for %s metadata',
    async ([, userMetadata]) => {
      await expect(
        extractApiPromptFromAsset(makeAsset({ user_metadata: userMetadata })),
      ).resolves.toBeUndefined()
      expect(getJobApiPrompt).not.toHaveBeenCalled()
    },
  )

  it('returns undefined for an asset whose payload carried a null user_metadata', async () => {
    const asset = assetItemSchema.parse({
      id: 'asset-1',
      name: 'image.png',
      created_at: '2026-01-01T00:00:00',
      updated_at: '2026-01-01T00:00:00',
      user_metadata: null,
    })

    expect(asset.user_metadata).toBeUndefined()
    await expect(extractApiPromptFromAsset(asset)).resolves.toBeUndefined()
    expect(getJobApiPrompt).not.toHaveBeenCalled()
  })
})

describe('supportsWorkflowMetadata', () => {
  it.for([
    ['image.png', true],
    ['image.PNG', true],
    ['image.webp', true],
    ['image.JXL', true],
    ['audio.flac', true],
    ['workflow.json', true],
    ['image.jpg', false],
    ['image.gif', false],
    ['no-extension', false],
  ] as const)('returns %s for %s', ([filename, expected]) => {
    expect(supportsWorkflowMetadata(filename)).toBe(expected)
  })
})
