import { MISSING_TAG } from '@comfyorg/assets-core/metadata'
import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import type { AssetUpdated } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { assetService } from '@/platform/assets/services/assetService'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { api } from '@/scripts/api'
import { useNodeDefStore } from '@/stores/nodeDefStore'

const mockDistributionState = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockDistributionState.isCloud
  },
}))

vi.mock(import('@/composables/useFeatureFlags'))

const mockGuest = vi.hoisted(() => ({ admitted: false }))

vi.mock(import('@/platform/cloud/signedOutPreview/signedOutPreview'), () => ({
  isSignedOutPreview: () => mockGuest.admitted,
}))

const mockInvalidateInputAssets = vi.hoisted(() => vi.fn())

vi.mock(import('@/scripts/api'))

vi.mock(import('@/i18n'))

type AssetListResponseOptions = {
  hasMore?: AssetResponse['has_more']
  total?: AssetResponse['total']
  nextCursor?: AssetResponse['next_cursor']
}

function buildResponse(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
): Response {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(JSON.stringify(body)),
  } as unknown as Response
}

function buildAssetListResponse(
  assets: AssetItem[],
  {
    hasMore = false,
    total = assets.length,
    nextCursor,
  }: AssetListResponseOptions = {},
): Response {
  return buildResponse({
    assets,
    total,
    has_more: hasMore,
    ...(nextCursor === undefined ? {} : { next_cursor: nextCursor }),
  })
}

function validAsset(overrides: Partial<AssetItem> = {}): AssetItem {
  return {
    id: 'asset-1',
    name: 'model.safetensors',
    loader_path: overrides.name ?? 'model.safetensors',
    tags: ['models'],
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  useNodeDefStore().nodeDefsByName = Object.fromEntries(
    [
      'CheckpointLoaderSimple',
      'LoraLoader',
      'LoadLoraModel',
      'LoadLoraTextEncoder',
      'VAELoader',
    ].map((name) => [name, fromPartial({ name })]),
  )
  vi.spyOn(useAssetsStore().inputAssets, 'invalidate').mockImplementation(
    mockInvalidateInputAssets,
  )
})

describe(assetService.shouldUseWidgetAssetPicker, () => {
  beforeEach(() => {
    mockDistributionState.isCloud = false
    mockGuest.admitted = false
    vi.mocked(useFeatureFlags().flags).assetsEnabled = true
  })

  it.for([
    { case: 'a signed-out preview guest', guest: true, want: false },
    { case: 'a signed-in visitor', guest: false, want: true },
  ])('is $want on cloud for $case', ({ guest, want }) => {
    mockDistributionState.isCloud = true
    mockGuest.admitted = guest
    useDeploymentPickStore().bootDeployment = null

    expect(assetService.isWidgetAssetPickerEnabled()).toBe(want)
    expect(
      assetService.shouldUseWidgetAssetPicker(
        'CheckpointLoaderSimple',
        'ckpt_name',
      ),
    ).toBe(want)
  })

  it.for([
    { node: 'CheckpointLoaderSimple', input: 'ckpt_name' },
    { node: 'LoraLoader', input: 'lora_name' },
    { node: 'LoadLoraModel', input: 'lora_name' },
    { node: 'LoadLoraTextEncoder', input: 'lora_name' },
  ])('uses catalog options for $node on a deployment', ({ node, input }) => {
    mockDistributionState.isCloud = true
    useDeploymentPickStore().bootDeployment = {
      deployment_id: 'dep-release',
      release_id: 'release-1',
      status: 'ready',
      can_start: false,
      created_at: '2026-10-01T00:00:00Z',
    }

    expect(assetService.shouldUseWidgetAssetPicker(node, input)).toBe(false)
    expect(assetService.isWidgetAssetPickerEnabled()).toBe(false)
  })

  it('returns false when not on cloud', () => {
    mockDistributionState.isCloud = false

    expect(
      assetService.shouldUseWidgetAssetPicker(
        'CheckpointLoaderSimple',
        'ckpt_name',
      ),
    ).toBe(false)
  })

  it('returns false when node type is not eligible', () => {
    mockDistributionState.isCloud = true

    expect(
      assetService.shouldUseWidgetAssetPicker('UnknownNode', 'some_input'),
    ).toBe(false)
  })

  it.for([true, false])(
    'uses the Cloud picker for eligible inputs when Assets is %s',
    (assetsEnabled) => {
      mockDistributionState.isCloud = true
      vi.mocked(useFeatureFlags().flags).assetsEnabled = assetsEnabled

      expect(
        assetService.shouldUseWidgetAssetPicker(
          'CheckpointLoaderSimple',
          'ckpt_name',
        ),
      ).toBe(assetsEnabled)
    },
  )

  it.for([
    ['LoadLoraModel', 'loras.0.lora_name'],
    ['LoadLoraModel', 'loras.1.lora_name'],
    ['LoadLoraModel', 'loras.19.lora_name'],
    ['LoadLoraTextEncoder', 'loras.0.lora_name'],
    ['LoadLoraTextEncoder', 'loras.1.lora_name'],
    ['LoadLoraTextEncoder', 'loras.19.lora_name'],
  ])('uses the asset picker for %s / %s on cloud', ([nodeType, name]) => {
    mockDistributionState.isCloud = true
    expect(assetService.shouldUseWidgetAssetPicker(nodeType, name)).toBe(true)
  })

  it.for(['LoadLoraModel', 'LoadLoraTextEncoder'])(
    'keeps the combo widget for %s outside cloud',
    (nodeType) => {
      mockDistributionState.isCloud = false
      expect(
        assetService.shouldUseWidgetAssetPicker(nodeType, 'loras.1.lora_name'),
      ).toBe(false)
    },
  )

  it.for([
    ['LoadLoraModel', 'loras.1.strength'],
    ['LoadLoraModel', 'loras.-1.lora_name'],
    ['LoadLoraModel', 'loras.01.lora_name'],
    ['LoadLoraModel', 'prefix.loras.1.lora_name'],
    ['LoadLoraModel', 'loras.1.lora_name.suffix'],
    ['LoraLoader', 'loras.1.lora_name'],
    ['UnknownNode', 'loras.1.lora_name'],
  ])('does not treat %s / %s as an asset input', ([nodeType, name]) => {
    mockDistributionState.isCloud = true
    expect(assetService.shouldUseWidgetAssetPicker(nodeType, name)).toBe(false)
  })

  it('returns false when nodeType is undefined', () => {
    mockDistributionState.isCloud = true

    expect(
      assetService.shouldUseWidgetAssetPicker(undefined, 'ckpt_name'),
    ).toBe(false)
  })

  it('returns false when widget name does not match registered input', () => {
    mockDistributionState.isCloud = true

    expect(
      assetService.shouldUseWidgetAssetPicker(
        'CheckpointLoaderSimple',
        'wrong_input',
      ),
    ).toBe(false)
  })
})

describe(assetService.getAssetMetadata, () => {
  it('throws a localized message when the response is not ok', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({ code: 'FILE_TOO_LARGE' }, { ok: false, status: 413 }),
    )

    await expect(
      assetService.getAssetMetadata('https://example.com/model.safetensors'),
    ).rejects.toThrow('File too large')
  })

  it('throws a localized message when validation reports is_valid=false', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({
        content_length: 100,
        final_url: 'https://example.com/model.safetensors',
        validation: {
          is_valid: false,
          errors: [
            { code: 'UNSAFE_VIRUS_SCAN', message: 'bad', field: 'file' },
          ],
        },
      }),
    )

    await expect(
      assetService.getAssetMetadata('https://example.com/model.safetensors'),
    ).rejects.toThrow('Unsafe virus scan')
  })

  it('encodes the URL in the query string', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({
        content_length: 1,
        final_url: 'https://example.com/x',
      }),
    )

    await assetService.getAssetMetadata('https://example.com/foo bar?x=1')

    expect(api.fetchApi).toHaveBeenCalledWith(
      expect.stringContaining(
        '/assets/remote-metadata?url=' +
          encodeURIComponent('https://example.com/foo bar?x=1'),
      ),
    )
  })
})

describe(assetService.uploadAssetFromUrl, () => {
  it('rejects when the upload response is invalid', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({ id: 'missing-name' }),
    )

    await expect(
      assetService.uploadAssetFromUrl({
        url: 'https://example.com/input.png',
        name: 'input.png',
        tags: ['input'],
      }),
    ).rejects.toThrow('Failed to upload asset')
  })

  it('rejects when upload response lacks created_new', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse(validAsset({ id: 'uploaded-input', tags: ['input'] })),
    )

    await expect(
      assetService.uploadAssetFromUrl({
        url: 'https://example.com/input.png',
        name: 'input.png',
        tags: ['input'],
      }),
    ).rejects.toThrow('Failed to upload asset')
  })

  it('returns validated upload responses with created_new', async () => {
    const uploadedAsset = {
      ...validAsset({ id: 'uploaded-input', tags: ['input'] }),
      created_new: true,
    }
    vi.mocked(api.fetchApi).mockResolvedValueOnce(buildResponse(uploadedAsset))

    await expect(
      assetService.uploadAssetFromUrl({
        url: 'https://example.com/input.png',
        name: 'input.png',
        tags: ['input'],
      }),
    ).resolves.toEqual(uploadedAsset)
  })
})

describe(assetService.uploadAssetFromBase64, () => {
  it.for([
    { inDefaultProject: true, omitProject: true },
    { inDefaultProject: undefined, omitProject: undefined },
  ])(
    'sets omitProject to $omitProject when inDefaultProject is $inDefaultProject',
    async ({ inDefaultProject, omitProject }) => {
      vi.mocked(fetch).mockResolvedValueOnce(new Response('hello'))
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        buildResponse({ ...validAsset(), created_new: true }),
      )

      await assetService.uploadAssetFromBase64({
        data: 'data:text/plain;base64,aGVsbG8=',
        name: 'input.txt',
        inDefaultProject,
      })

      expect(vi.mocked(api.fetchApi).mock.calls[0][1]?.omitProject).toBe(
        omitProject,
      )
    },
  )

  it('throws before calling the network when data is not a data URL', async () => {
    await expect(
      assetService.uploadAssetFromBase64({
        data: 'not-a-data-url',
        name: 'image.png',
      }),
    ).rejects.toThrow('Invalid data URL')

    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it('rejects when the upload response is invalid', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('hello'))
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({ id: 'missing-name' }),
    )

    await expect(
      assetService.uploadAssetFromBase64({
        data: 'data:text/plain;base64,aGVsbG8=',
        name: 'input.txt',
        tags: ['input'],
      }),
    ).rejects.toThrow('Failed to upload asset')
    vi.mocked(fetch).mockRestore()
  })

  it('rejects upload responses with a non-boolean created_new', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('hello'))
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({
        ...validAsset({ id: 'uploaded-input', tags: ['input'] }),
        created_new: 'true',
      }),
    )

    await expect(
      assetService.uploadAssetFromBase64({
        data: 'data:text/plain;base64,aGVsbG8=',
        name: 'input.txt',
        tags: ['input'],
      }),
    ).rejects.toThrow('Failed to upload asset')
    vi.mocked(fetch).mockRestore()
  })
})

describe(assetService.uploadAssetAsync, () => {
  it('returns an async result when the server responds 202', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse(
        { task_id: 'task-1', status: 'running' },
        { ok: true, status: 202 },
      ),
    )

    const result = await assetService.uploadAssetAsync({
      source_url: 'https://example.com/model.safetensors',
    })

    expect(result).toEqual({
      type: 'async',
      task: { task_id: 'task-1', status: 'running' },
    })
  })

  it('returns a sync result when the server responds 200', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse(validAsset({ id: 'asset-2', name: 'sync.safetensors' })),
    )

    const result = await assetService.uploadAssetAsync({
      source_url: 'https://example.com/model.safetensors',
    })

    expect(result).toEqual({
      type: 'sync',
      asset: expect.objectContaining({ id: 'asset-2' }),
    })
  })
})

describe(assetService.deleteAsset, () => {
  it('throws an error containing the status code when the response is not ok', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse(null, { ok: false, status: 503 }),
    )

    await expect(assetService.deleteAsset('asset-1')).rejects.toThrow(/503/)
  })

  it.for([204, 404])(
    'confirms the record is absent after DELETE returns %s',
    async (status) => {
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        new Response(null, { status }),
      )

      await expect(assetService.deleteAsset('asset-1')).resolves.toBeUndefined()

      expect(api.fetchApi).toHaveBeenCalledWith(
        '/assets/asset-1',
        expect.objectContaining({ method: 'DELETE' }),
      )
    },
  )
})

describe('asset tag changes', () => {
  const tagChanges = [
    {
      name: 'addAssetTags',
      change: assetService.addAssetTags,
      tags: ['checkpoints'],
      result: { total_tags: ['models', 'checkpoints'], added: ['checkpoints'] },
    },
    {
      name: 'removeAssetTags',
      change: assetService.removeAssetTags,
      tags: ['loras'],
      result: { total_tags: ['models'], removed: ['loras'] },
    },
  ]

  it.for(tagChanges)(
    '$name tells asset-change listeners once the server changed the tags',
    async ({ change, tags, result }) => {
      const listener = vi.fn()
      onTestFinished(assetService.onAssetsChanged(listener))
      vi.mocked(api.fetchApi).mockResolvedValueOnce(buildResponse(result))

      await change('asset-1', tags)

      expect(listener).toHaveBeenCalledOnce()
    },
  )

  it.for(tagChanges)(
    '$name leaves asset-change listeners alone when the server refuses',
    async ({ change, tags }) => {
      const listener = vi.fn()
      onTestFinished(assetService.onAssetsChanged(listener))
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        buildResponse(null, { ok: false, status: 500 }),
      )

      await expect(change('asset-1', tags)).rejects.toThrow(/500/)

      expect(listener).not.toHaveBeenCalled()
    },
  )
})

describe('assetResponseSchema accepts real API shapes', () => {
  it("parses an asset that doesn't satisfy cloud schema", async () => {
    const asset = {
      id: 'real-api-shape',
      created_at: '2025-06-15T09:30:00',
      updated_at: '2025-06-15T10:00:00',
      hash: 'badhash',
    }
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset(asset)]),
    )

    const assets = await assetService.getAssetsByTag('models')

    expect(assets).toHaveLength(1)
    expect(assets[0]).toMatchObject(asset)
  })
})

describe(assetService.getAssetModels, () => {
  beforeEach(() => {
    assetService.invalidateModelBuckets()
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = true
  })

  it('walks the models tag once, excluding missing assets', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({ id: 'a', tags: ['models', 'model_type:checkpoints'] }),
      ]),
    )

    await assetService.getAssetModels('checkpoints')

    expect(api.fetchApi).toHaveBeenCalledTimes(1)
    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('include_tags')).toBe('models')
    expect(params.get('exclude_tags')).toBe(MISSING_TAG)
    // Private-only, matching the legacy per-folder listing this walk replaces.
    expect(params.get('include_public')).toBe('false')
  })

  it('deduplicates concurrent reads into a single in-flight walk', async () => {
    let resolveWalk!: (response: Response) => void
    vi.mocked(api.fetchApi).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveWalk = resolve
      }),
    )

    const checkpointsRead = assetService.getAssetModels('checkpoints')
    const lorasRead = assetService.getAssetModels('loras')

    resolveWalk(
      buildAssetListResponse([
        validAsset({ id: 'a', tags: ['models', 'model_type:checkpoints'] }),
        validAsset({
          id: 'b',
          name: 'l.safetensors',
          tags: ['models', 'model_type:loras'],
        }),
      ]),
    )

    expect((await checkpointsRead).length).toBe(1)
    expect((await lorasRead).length).toBe(1)
    expect(api.fetchApi).toHaveBeenCalledTimes(1)
  })

  it('buckets by bare tags when model_type tags are unsupported', async () => {
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = false
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'a',
          name: 'a.safetensors',
          tags: ['models', 'checkpoints'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('checkpoints')

    expect(models).toEqual([{ name: 'a.safetensors', pathIndex: 0 }])
  })

  it('re-walks when supports_model_type_tags flips after the first walk', async () => {
    // The flag arrives asynchronously over the websocket handshake. A first
    // walk before it lands (flag still false) buckets a model_type: tag as a
    // literal folder, so 'checkpoints' comes back empty.
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = false
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'a',
          name: 'a.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
      ]),
    )
    expect(await assetService.getAssetModels('checkpoints')).toEqual([])

    // Once the flag lands, the stale cache must be discarded and re-walked so
    // the asset buckets under 'checkpoints' instead of staying invisible.
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = true
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'a',
          name: 'a.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
      ]),
    )
    expect(await assetService.getAssetModels('checkpoints')).toEqual([
      { name: 'a.safetensors', pathIndex: 0 },
    ])
    expect(api.fetchApi).toHaveBeenCalledTimes(2)
  })

  it('drops uncategorized model assets with a warning', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'ok',
          name: 'ok.safetensors',
          tags: ['models', 'model_type:loras'],
        }),
        validAsset({
          id: 'uncat',
          name: 'orphan.safetensors',
          tags: ['models'],
        }),
      ]),
    )

    const loras = await assetService.getAssetModels('loras')

    expect(loras).toEqual([{ name: 'ok.safetensors', pathIndex: 0 }])
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('orphan.safetensors'),
    )
  })

  it('maps loader_path and drops unloadable assets without one', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'nested',
          name: 'model.safetensors',
          loader_path: 'sdxl/model.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
        validAsset({
          id: 'orphan',
          name: 'orphan.safetensors',
          loader_path: null,
          tags: ['models', 'model_type:checkpoints'],
        }),
        validAsset({
          id: 'other-folder',
          name: 'lora.safetensors',
          tags: ['models', 'model_type:loras'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('checkpoints')

    expect(models).toEqual([{ name: 'sdxl/model.safetensors', pathIndex: 0 }])
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('orphan.safetensors'),
    )
  })

  it('drops assets whose loader path is traversal-shaped', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'evil',
          name: 'evil.safetensors',
          loader_path: '../../secrets/evil.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
        validAsset({
          id: 'evil-whitespace',
          name: 'evil2.safetensors',
          // Leading whitespace must not smuggle an absolute path past the
          // anchored validation.
          loader_path: ' /etc/passwd.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
        validAsset({
          id: 'ok',
          name: 'fine.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
        validAsset({
          id: 'benign-dots',
          name: 'flux..v2.safetensors',
          // Double dots inside a single segment are not traversal.
          loader_path: 'flux..v2.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('checkpoints')

    expect(models).toEqual([
      { name: 'fine.safetensors', pathIndex: 0 },
      { name: 'flux..v2.safetensors', pathIndex: 0 },
    ])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('unsafe'))
  })

  it('groups slashed bare tags by their top-level segment', async () => {
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = false
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'slashed',
          name: 'model1.safetensors',
          tags: ['models', 'Chatterbox/subfolder1/model1'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('Chatterbox')

    expect(models).toEqual([{ name: 'model1.safetensors', pathIndex: 0 }])
  })

  it('falls back to filename metadata then name on bare-tag backends', async () => {
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = false
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'cloud-hash',
          name: 'blake3-content-hash',
          loader_path: null,
          user_metadata: { filename: 'sdxl/cloud-model.safetensors' },
          tags: ['models', 'checkpoints'],
        }),
        validAsset({
          id: 'bare',
          name: 'plain.safetensors',
          loader_path: null,
          tags: ['models', 'checkpoints'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('checkpoints')

    expect(models).toEqual([
      { name: 'sdxl/cloud-model.safetensors', pathIndex: 0 },
      { name: 'plain.safetensors', pathIndex: 0 },
    ])
  })

  it('orders each folder subdirectories-first then files, alphabetically', async () => {
    const checkpointAsset = (id: string, loaderPath: string) =>
      validAsset({
        id,
        name: loaderPath.split('/').pop()!,
        loader_path: loaderPath,
        tags: ['models', 'model_type:checkpoints'],
      })
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        checkpointAsset('1', 'sdxl/base.safetensors'),
        checkpointAsset('2', 'v1-5.safetensors'),
        checkpointAsset('3', 'sdxl/refiner.safetensors'),
        checkpointAsset('4', 'anything.safetensors'),
        checkpointAsset('5', 'dynamicrafter/model.safetensors'),
      ]),
    )

    const models = await assetService.getAssetModels('checkpoints')

    expect(models.map((m) => m.name)).toEqual([
      'dynamicrafter/model.safetensors',
      'sdxl/base.safetensors',
      'sdxl/refiner.safetensors',
      'anything.safetensors',
      'v1-5.safetensors',
    ])
  })

  it('does not let a stale in-flight walk overwrite an invalidated cache', async () => {
    let resolveStaleWalk!: (response: Response) => void
    vi.mocked(api.fetchApi).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveStaleWalk = resolve
      }),
    )
    const staleRead = assetService.getAssetModels('checkpoints')

    assetService.invalidateModelBuckets()

    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'fresh',
          name: 'fresh.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
      ]),
    )
    const freshModels = await assetService.getAssetModels('checkpoints')
    expect(freshModels.map((m) => m.name)).toEqual(['fresh.safetensors'])

    resolveStaleWalk(
      buildAssetListResponse([
        validAsset({
          id: 'stale',
          name: 'stale.safetensors',
          tags: ['models', 'model_type:checkpoints'],
        }),
      ]),
    )
    await staleRead

    const cachedModels = await assetService.getAssetModels('checkpoints')
    expect(cachedModels.map((m) => m.name)).toEqual(['fresh.safetensors'])
    expect(api.fetchApi).toHaveBeenCalledTimes(2)
  })

  it('places multi-category assets in every folder from a single walk', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'shared',
          name: 'dual_use.safetensors',
          loader_path: 'dual_use.safetensors',
          tags: [
            'models',
            'model_type:checkpoints',
            'model_type:diffusion_models',
          ],
        }),
      ]),
    )

    const checkpoints = await assetService.getAssetModels('checkpoints')
    const diffusion = await assetService.getAssetModels('diffusion_models')

    expect(checkpoints).toEqual([
      { name: 'dual_use.safetensors', pathIndex: 0 },
    ])
    expect(diffusion).toEqual([{ name: 'dual_use.safetensors', pathIndex: 0 }])
    // Both folder reads resolve from a single memoized models walk.
    expect(api.fetchApi).toHaveBeenCalledTimes(1)
  })

  it('resolves a legacy hierarchical category from its top-level bucket', async () => {
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = false
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'chatglm3',
          name: 'chatglm3-checkpoint.safetensors',
          tags: ['models', 'LLM/checkpoints'],
        }),
        validAsset({
          id: 'llm-vae',
          name: 'llm-vae.safetensors',
          tags: ['models', 'LLM/vae'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('LLM/checkpoints')

    expect(models).toEqual([
      { name: 'chatglm3-checkpoint.safetensors', pathIndex: 0 },
    ])
  })

  it('excludes sibling categories from a hierarchical legacy lookup', async () => {
    vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = false
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'base',
          name: 'base.safetensors',
          tags: ['models', 'chatterbox/chatterbox'],
        }),
        validAsset({
          id: 'turbo',
          name: 'turbo.safetensors',
          tags: ['models', 'chatterbox/chatterbox_turbo'],
        }),
        validAsset({
          id: 'nested',
          name: 'nested.safetensors',
          tags: ['models', 'chatterbox/chatterbox/gguf'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('chatterbox/chatterbox')

    expect(models).toEqual([
      { name: 'base.safetensors', pathIndex: 0 },
      { name: 'nested.safetensors', pathIndex: 0 },
    ])
  })

  it.for([
    {
      name: 'resolves a covered asset by its bare tag on legacy backends',
      modelTypeMode: false,
      tags: ['models', 'model_type:LLM', 'LLM/checkpoints'],
      expected: [{ name: 'chatglm3.safetensors', pathIndex: 0 }],
    },
    {
      name: 'resolves an uncovered asset on model-type backends',
      modelTypeMode: true,
      tags: ['models', 'LLM/checkpoints'],
      expected: [{ name: 'chatglm3.safetensors', pathIndex: 0 }],
    },
    {
      name: 'keeps covered assets exact on model-type backends',
      modelTypeMode: true,
      tags: ['models', 'model_type:LLM', 'LLM/checkpoints'],
      expected: [],
    },
  ])(
    '$name for a hierarchical query',
    async ({ modelTypeMode, tags, expected }) => {
      vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = modelTypeMode
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        buildAssetListResponse([
          validAsset({ id: 'chatglm3', name: 'chatglm3.safetensors', tags }),
        ]),
      )

      const models = await assetService.getAssetModels('LLM/checkpoints')

      expect(models).toEqual(expected)
    },
  )

  it('does not use legacy parent folders for model-type categories', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        validAsset({
          id: 'checkpoint',
          name: 'checkpoint.safetensors',
          tags: ['models', 'model_type:LLM'],
        }),
      ]),
    )

    const models = await assetService.getAssetModels('LLM/checkpoints')

    expect(models).toEqual([])
  })
})

describe(assetService.getWorkspaceLibraryModels, () => {
  function libraryRow(id: string, filename: string): AssetItem {
    return {
      id,
      name: filename,
      tags: ['models', 'loras'],
      size: 152043520,
      mime_type: 'application/octet-stream',
      created_at: '2026-10-29T00:00:00Z',
      updated_at: '2026-10-29T00:00:00Z',
      user_metadata: { filename },
    }
  }

  it("lists every member's private models in the folder from the workspace library listing", async () => {
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(
        buildAssetListResponse(
          [
            libraryRow(
              '3f0b6c1e-0000-4000-8000-000000000001',
              'my_style_v2.safetensors',
            ),
          ],
          { hasMore: true, nextCursor: 'page-2', total: 2 },
        ),
      )
      .mockResolvedValueOnce(
        buildAssetListResponse(
          [
            libraryRow(
              '3f0b6c1e-0000-4000-8000-000000000002',
              'teammate_style.safetensors',
            ),
          ],
          { total: 2 },
        ),
      )

    const { names } = await assetService.getWorkspaceLibraryModels('loras')

    expect(names).toEqual([
      'my_style_v2.safetensors',
      'teammate_style.safetensors',
    ])
    const [first, second] = vi
      .mocked(api.fetchApi)
      .mock.calls.map(([url]) => new URL(url, 'http://localhost').searchParams)
    expect(first.get('include_tags')).toBe('models,loras')
    expect(first.get('include_public')).toBe('false')
    expect(first.get('workspace_library')).toBe('true')
    expect(second.get('after')).toBe('page-2')
    expect(second.get('workspace_library')).toBe('true')
  })

  it('leaves out a row whose loader name is not a safe file name', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        libraryRow(
          '3f0b6c1e-0000-4000-8000-000000000003',
          '../escape.safetensors',
        ),
        libraryRow('3f0b6c1e-0000-4000-8000-000000000004', 'kept.safetensors'),
      ]),
    )

    await expect(
      assetService.getWorkspaceLibraryModels('loras'),
    ).resolves.toEqual({ names: ['kept.safetensors'], blocked: [] })
  })

  it('names a model by its loader path when its file name differs', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        {
          ...libraryRow(
            '3f0b6c1e-0000-4000-8000-000000000005',
            'My Style (final).safetensors',
          ),
          loader_path: 'my_style_final.safetensors',
        },
      ]),
    )

    await expect(
      assetService.getWorkspaceLibraryModels('loras'),
    ).resolves.toEqual({ names: ['my_style_final.safetensors'], blocked: [] })
  })

  it('lists a loader name once when two members added a model under it', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        libraryRow(
          '3f0b6c1e-0000-4000-8000-00000000000c',
          'my_style_v2.safetensors',
        ),
        libraryRow(
          '3f0b6c1e-0000-4000-8000-00000000000d',
          'teammate_style.safetensors',
        ),
        libraryRow(
          '3f0b6c1e-0000-4000-8000-00000000000e',
          'my_style_v2.safetensors',
        ),
      ]),
    )

    await expect(
      assetService.getWorkspaceLibraryModels('loras'),
    ).resolves.toEqual({
      names: ['my_style_v2.safetensors', 'teammate_style.safetensors'],
      blocked: [],
    })
  })

  it("lists apart the models the Build's model rules block, each once, and treats a row without the mark as runnable", async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([
        {
          ...libraryRow(
            '3f0b6c1e-0000-4000-8000-000000000010',
            'banned_style.safetensors',
          ),
          blocked_by_model_policy: true,
        },
        {
          ...libraryRow(
            '3f0b6c1e-0000-4000-8000-000000000011',
            'banned_style.safetensors',
          ),
          blocked_by_model_policy: true,
        },
        {
          ...libraryRow(
            '3f0b6c1e-0000-4000-8000-000000000012',
            '../banned_escape.safetensors',
          ),
          blocked_by_model_policy: true,
        },
        {
          ...libraryRow(
            '3f0b6c1e-0000-4000-8000-000000000013',
            'allowed_style.safetensors',
          ),
          blocked_by_model_policy: false,
        },
        libraryRow(
          '3f0b6c1e-0000-4000-8000-000000000014',
          'unmarked_style.safetensors',
        ),
      ]),
    )

    await expect(
      assetService.getWorkspaceLibraryModels('loras'),
    ).resolves.toEqual({
      names: ['allowed_style.safetensors', 'unmarked_style.safetensors'],
      blocked: ['banned_style.safetensors'],
    })
  })

  it('fails when the listing fails, so the dropdown can report it', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse(
        { code: 'INVALID_TAG_FILTER', message: 'bad tags' },
        { ok: false, status: 400 },
      ),
    )

    await expect(
      assetService.getWorkspaceLibraryModels('loras'),
    ).rejects.toThrow('400')
  })
})

describe(assetService.onModelsScanned, () => {
  it('invokes the callback when the scan event fires and unsubscribes cleanly', () => {
    const callback = vi.fn()

    const unsubscribe = assetService.onModelsScanned(callback)

    const [eventType, handler] = vi.mocked(api.addCustomEventListener).mock
      .calls[0]
    expect(eventType).toBe('assets.seed.fast_complete')

    handler!(new CustomEvent(eventType))
    expect(callback).toHaveBeenCalledOnce()

    unsubscribe()
    expect(api.removeCustomEventListener).toHaveBeenCalledWith(
      eventType,
      handler,
    )
  })
})

describe(assetService.seedModelAssets, () => {
  it('POSTs the models root to the seed endpoint', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({ status: 'started' }, { status: 202 }),
    )

    await assetService.seedModelAssets()

    expect(api.fetchApi).toHaveBeenCalledWith('/assets/seed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roots: ['models'] }),
    })
  })

  it('treats an already-running scan (409) as success', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({ status: 'already_running' }, { ok: false, status: 409 }),
    )

    await expect(assetService.seedModelAssets()).resolves.toBeUndefined()
  })

  it('throws on other error statuses', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({}, { ok: false, status: 500 }),
    )

    await expect(assetService.seedModelAssets()).rejects.toThrow('500')
  })
})

describe(assetService.updateAsset, () => {
  it('throws when the response body fails schema validation', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse({ name: 'no-id-field.safetensors' }),
    )

    await expect(
      assetService.updateAsset('asset-1', { name: 'renamed.safetensors' }),
    ).rejects.toThrow(/Invalid response/)
  })

  it('accepts an AssetUpdated response that omits created_at', async () => {
    const response: AssetUpdated = {
      id: 'f2b7c1e0-0000-4000-8000-000000000001',
      updated_at: '2024-01-02T00:00:00Z',
    }
    vi.mocked(api.fetchApi).mockResolvedValueOnce(buildResponse(response))

    await expect(
      assetService.updateAsset(response.id, { user_metadata: {} }),
    ).resolves.toBeDefined()
  })

  it('PUTs the JSON payload and returns the parsed asset', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildResponse(validAsset({ id: 'asset-1', name: 'renamed.safetensors' })),
    )

    const result = await assetService.updateAsset('asset-1', {
      name: 'renamed.safetensors',
    })

    expect(result).toEqual(
      expect.objectContaining({ id: 'asset-1', name: 'renamed.safetensors' }),
    )
    expect(api.fetchApi).toHaveBeenCalledWith(
      '/assets/asset-1',
      expect.objectContaining({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'renamed.safetensors' }),
      }),
    )
  })
})

describe(assetService.getAssetsByTag, () => {
  it('forwards include_public=true by default and requests missing-tag exclusion', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'visible', tags: ['input'] })]),
    )

    const assets = await assetService.getAssetsByTag('input')

    expect(assets.map((a) => a.id)).toEqual(['visible'])

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('include_public')).toBe('true')
    expect(params.get('exclude_tags')).toBe(MISSING_TAG)
  })

  it('normalizes tag query parameters', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'visible', tags: ['input'] })]),
    )

    await assetService.getAssetsByTag(' input ')

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('include_tags')).toBe('input')
    expect(params.get('exclude_tags')).toBe(MISSING_TAG)
  })

  it.for([
    { runtime: 'cloud', isCloud: true, expected: 'true' },
    { runtime: 'local', isCloud: false, expected: null },
  ])(
    'sends capped_total=$expected on $runtime',
    async ({ isCloud, expected }) => {
      mockDistributionState.isCloud = isCloud
      onTestFinished(() => {
        mockDistributionState.isCloud = false
      })
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        buildAssetListResponse([
          validAsset({ id: 'visible', tags: ['input'] }),
        ]),
      )

      await assetService.getAssetsByTag('input')

      const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
      const params = new URL(requestedUrl, 'http://localhost').searchParams
      expect(params.get('capped_total')).toBe(expected)
    },
  )
})

describe(assetService.getAllAssetsByTag, () => {
  it('walks every page while has_more holds when the total is capped', async () => {
    mockDistributionState.isCloud = true
    onTestFinished(() => {
      mockDistributionState.isCloud = false
    })
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(
        buildAssetListResponse(
          [
            validAsset({ id: 'a', tags: ['input'] }),
            validAsset({ id: 'b', tags: ['input'] }),
          ],
          { hasMore: true, total: 2, nextCursor: 'cursor-page-2' },
        ),
      )
      .mockResolvedValueOnce(
        buildAssetListResponse(
          [
            validAsset({ id: 'c', tags: ['input'] }),
            validAsset({ id: 'd', tags: ['input'] }),
          ],
          { hasMore: true, total: 2, nextCursor: 'cursor-page-3' },
        ),
      )
      .mockResolvedValueOnce(
        buildAssetListResponse([validAsset({ id: 'e', tags: ['input'] })], {
          total: 2,
        }),
      )

    const assets = await assetService.getAllAssetsByTag('input', true, {
      limit: 2,
    })

    expect(assets.map((a) => a.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    const cappedTotals = vi
      .mocked(api.fetchApi)
      .mock.calls.map(([url]) =>
        new URL(url, 'http://localhost').searchParams.get('capped_total'),
      )
    expect(cappedTotals).toEqual(['true', 'true', 'true'])
  })

  it('walks pages by keyset cursor with include_public=true', async () => {
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(
        buildAssetListResponse(
          [
            validAsset({ id: 'a', tags: ['input'] }),
            validAsset({ id: 'b', tags: ['input'] }),
          ],
          { hasMore: true, nextCursor: 'cursor-page-2' },
        ),
      )
      .mockResolvedValueOnce(
        buildAssetListResponse([validAsset({ id: 'c', tags: ['input'] })]),
      )

    const assets = await assetService.getAllAssetsByTag('input', true, {
      limit: 2,
    })

    expect(assets.map((a) => a.id)).toEqual(['a', 'b', 'c'])

    const firstUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const firstParams = new URL(firstUrl, 'http://localhost').searchParams
    expect(firstParams.get('include_public')).toBe('true')
    expect(firstParams.get('exclude_tags')).toBe(MISSING_TAG)
    expect(firstParams.get('limit')).toBe('2')
    // First page carries neither a cursor nor an offset.
    expect(firstParams.has('after')).toBe(false)
    expect(firstParams.has('offset')).toBe(false)

    const secondUrl = vi.mocked(api.fetchApi).mock.calls[1]?.[0]
    const secondParams = new URL(secondUrl, 'http://localhost').searchParams
    expect(secondParams.get('include_public')).toBe('true')
    expect(secondParams.get('exclude_tags')).toBe(MISSING_TAG)
    expect(secondParams.get('limit')).toBe('2')
    // Subsequent pages resume from the prior response's next_cursor, never offset.
    expect(secondParams.get('after')).toBe('cursor-page-2')
    expect(secondParams.has('offset')).toBe(false)
  })

  it('honors has_more when walking tagged asset pages', async () => {
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(
        buildAssetListResponse(
          [
            validAsset({ id: 'first', tags: ['input'] }),
            validAsset({ id: 'second', tags: ['input'] }),
          ],
          { hasMore: true, nextCursor: 'cursor-next' },
        ),
      )
      .mockResolvedValueOnce(
        buildAssetListResponse([
          validAsset({ id: 'later-public', tags: ['input'] }),
        ]),
      )

    const assets = await assetService.getAllAssetsByTag('input', true, {
      limit: 3,
    })

    expect(assets.map((a) => a.id)).toEqual(['first', 'second', 'later-public'])
    expect(api.fetchApi).toHaveBeenCalledTimes(2)

    const secondUrl = vi.mocked(api.fetchApi).mock.calls[1]?.[0]
    assert(typeof secondUrl === 'string', 'Expected a second asset request URL')
    const secondParams = new URL(secondUrl, 'http://localhost').searchParams
    expect(secondParams.get('after')).toBe('cursor-next')
  })

  it('caps a runaway cursor walk at the batch backstop', async () => {
    let page = 0
    vi.mocked(api.fetchApi).mockImplementation(() =>
      Promise.resolve(
        buildAssetListResponse(
          [validAsset({ id: `asset-${page}`, tags: ['input'] })],
          { hasMore: true, nextCursor: `cursor-${page++}` },
        ),
      ),
    )

    const assets = await assetService.getAllAssetsByTag('input', true, {
      limit: 1,
    })

    expect(api.fetchApi).toHaveBeenCalledTimes(1000)
    expect(assets).toHaveLength(1000)
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('backstop'),
    )
  })

  it('stops walking when next_cursor is absent even if has_more is true', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'only', tags: ['input'] })], {
        hasMore: true,
      }),
    )

    const assets = await assetService.getAllAssetsByTag('input', true, {
      limit: 2,
    })

    expect(assets.map((a) => a.id)).toEqual(['only'])
    expect(api.fetchApi).toHaveBeenCalledOnce()
  })

  it('stops walking when the server returns a non-advancing cursor', async () => {
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(
        buildAssetListResponse([validAsset({ id: 'a', tags: ['input'] })], {
          hasMore: true,
          nextCursor: 'stuck',
        }),
      )
      .mockResolvedValueOnce(
        buildAssetListResponse([validAsset({ id: 'b', tags: ['input'] })], {
          hasMore: true,
          nextCursor: 'stuck',
        }),
      )

    const assets = await assetService.getAllAssetsByTag('input', true, {
      limit: 1,
    })

    expect(assets.map((a) => a.id)).toEqual(['a', 'b'])
    expect(api.fetchApi).toHaveBeenCalledTimes(2)
  })

  it.for([
    {
      name: 'missing has_more',
      body: {
        assets: [validAsset({ id: 'a', tags: ['input'] })],
        total: 1,
      },
    },
    {
      name: 'missing total',
      body: {
        assets: [validAsset({ id: 'a', tags: ['input'] })],
        has_more: false,
      },
    },
    {
      name: 'non-boolean has_more',
      body: {
        assets: [validAsset({ id: 'a', tags: ['input'] })],
        total: 1,
        has_more: 'false',
      },
    },
  ])('rejects asset responses with $name', async ({ body }) => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(buildResponse(body))

    await expect(
      assetService.getAllAssetsByTag('input', true, { limit: 2 }),
    ).rejects.toThrow(/Invalid asset response/)
  })

  it('passes abort signals through paginated requests', async () => {
    const controller = new AbortController()
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'a', tags: ['input'] })]),
    )

    await assetService.getAllAssetsByTag('input', true, {
      limit: 2,
      signal: controller.signal,
    })

    expect(api.fetchApi).toHaveBeenCalledWith(expect.any(String), {
      signal: controller.signal,
    })
  })

  it('stops pagination when aborted between pages', async () => {
    const controller = new AbortController()
    vi.mocked(api.fetchApi).mockImplementationOnce(async () => {
      controller.abort()
      return buildAssetListResponse(
        [
          validAsset({ id: 'a', tags: ['input'] }),
          validAsset({ id: 'b', tags: ['input'] }),
        ],
        { hasMore: true, nextCursor: 'cursor-page-2' },
      )
    })

    await expect(
      assetService.getAllAssetsByTag('input', true, {
        limit: 2,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(api.fetchApi).toHaveBeenCalledOnce()
  })
})

describe(assetService.getAssetsPageForNodeType, () => {
  it('returns an empty page without fetching when no category is registered', async () => {
    const page = await assetService.getAssetsPageForNodeType('UnknownLoader')

    expect(page).toEqual({ assets: [], total: 0, has_more: false })
    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it('requests the models and category tags and returns the page envelope', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'ckpt-1' })], {
        hasMore: true,
        total: 3,
        nextCursor: 'cursor-1',
      }),
    )

    const page = await assetService.getAssetsPageForNodeType(
      'CheckpointLoaderSimple',
    )

    expect(page.assets.map((a) => a.id)).toEqual(['ckpt-1'])
    expect(page.total).toBe(3)
    expect(page.has_more).toBe(true)
    expect(page.next_cursor).toBe('cursor-1')

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('include_tags')).toBe('models,checkpoints')
    expect(params.get('exclude_tags')).toBe(MISSING_TAG)
    // First page carries neither a cursor nor an offset.
    expect(params.has('after')).toBe(false)
    expect(params.has('offset')).toBe(false)
  })

  it('asks for the vae and vae_approx folders for Load VAE', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(buildAssetListResponse([]))

    await assetService.getAssetsPageForNodeType('VAELoader')

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('include_tags')).toBe('models')
    expect(params.get('tags_any')).toBe('vae,vae_approx')
  })

  it('sends after instead of offset when a cursor is provided', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'ckpt-2' })]),
    )

    await assetService.getAssetsPageForNodeType('CheckpointLoaderSimple', {
      offset: 500,
      after: 'cursor-2',
    })

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('after')).toBe('cursor-2')
    expect(params.has('offset')).toBe(false)
  })

  it('sends an empty-string cursor as the after param rather than falling back to offset', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'ckpt-4' })]),
    )

    await assetService.getAssetsPageForNodeType('CheckpointLoaderSimple', {
      offset: 500,
      after: '',
    })

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('after')).toBe('')
    expect(params.has('offset')).toBe(false)
  })

  it('sends the offset when paging without a cursor', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'ckpt-3' })]),
    )

    await assetService.getAssetsPageForNodeType('CheckpointLoaderSimple', {
      offset: 500,
    })

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('offset')).toBe('500')
    expect(params.has('after')).toBe(false)
  })

  describe('total count', () => {
    function requestedParams(): URLSearchParams[] {
      return vi
        .mocked(api.fetchApi)
        .mock.calls.map(
          ([url]) => new URL(url, 'http://localhost').searchParams,
        )
    }

    beforeEach(() => {
      mockDistributionState.isCloud = true
      return () => {
        mockDistributionState.isCloud = false
      }
    })

    it.for([
      { page: 'first', options: {} },
      { page: 'cursor', options: { after: 'cursor-2' } },
      { page: 'offset', options: { offset: 500 } },
    ])('skips the count on the $page page on cloud', async ({ options }) => {
      vi.mocked(api.fetchApi).mockResolvedValueOnce(buildAssetListResponse([]))

      await assetService.getAssetsPageForNodeType(
        'CheckpointLoaderSimple',
        options,
      )

      const [params] = requestedParams()
      expect(params.get('include_total')).toBe('false')
      expect(params.get('include_tags')).toBe('models,checkpoints')
      expect(params.get('exclude_tags')).toBe(MISSING_TAG)
      expect(params.get('include_public')).toBe('true')
    })

    it('sends include_total=false without capped_total on local', async () => {
      mockDistributionState.isCloud = false
      vi.mocked(api.fetchApi).mockResolvedValueOnce(buildAssetListResponse([]))

      await assetService.getAssetsPageForNodeType('CheckpointLoaderSimple')

      expect(Object.fromEntries(requestedParams()[0])).toEqual({
        include_tags: 'models,checkpoints',
        limit: '500',
        exclude_tags: MISSING_TAG,
        include_public: 'true',
        include_total: 'false',
      })
    })

    it('keeps the count on other cloud listings', async () => {
      vi.mocked(api.fetchApi).mockImplementation(async () =>
        buildAssetListResponse([]),
      )

      await assetService.getAssetsPageByTag('models')
      await assetService.getWorkspaceLibraryAssetsPage()
      await assetService.getWorkspaceLibraryModels('checkpoints')

      const requests = requestedParams()
      expect(requests.map((p) => p.get('include_total'))).toEqual([
        null,
        null,
        null,
      ])
      expect(requests.map((p) => p.get('capped_total'))).toEqual([
        'true',
        'true',
        'true',
      ])
    })

    it.for([
      {
        paging: 'cursor',
        nextCursor: 'cursor-2',
        lastTotal: 1,
        after: 'cursor-2',
        offset: null,
      },
      {
        paging: 'offset',
        nextCursor: undefined,
        lastTotal: 501,
        after: null,
        offset: '500',
      },
    ])(
      'loads every model by $paging when totals are lower bounds',
      async ({ nextCursor, lastTotal, after, offset }) => {
        const firstPage = Array.from({ length: 500 }, (_, i) =>
          validAsset({ id: `ckpt-${i}` }),
        )
        vi.mocked(api.fetchApi)
          .mockResolvedValueOnce(
            buildAssetListResponse(firstPage, {
              hasMore: true,
              total: 501,
              nextCursor,
            }),
          )
          .mockResolvedValueOnce(
            buildAssetListResponse([validAsset({ id: 'ckpt-500' })], {
              total: lastTotal,
            }),
          )

        const store = useAssetsStore()
        await store.updateModelsForNodeType('CheckpointLoaderSimple')

        expect(
          store.getAssets('CheckpointLoaderSimple').map(({ id }) => id),
        ).toEqual([...firstPage.map(({ id }) => id), 'ckpt-500'])
        expect(store.hasMore('CheckpointLoaderSimple')).toBe(false)
        const requests = requestedParams()
        expect(requests.map((p) => p.get('include_total'))).toEqual([
          'false',
          'false',
        ])
        expect(requests[1].get('after')).toBe(after)
        expect(requests[1].get('offset')).toBe(offset)
      },
    )
  })
})

describe(assetService.getAssetsForNodeType, () => {
  it('asks for public models explicitly instead of relying on the server default', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'ckpt-1' })]),
    )

    await assetService.getAssetsForNodeType('CheckpointLoaderSimple')

    const requestedUrl = vi.mocked(api.fetchApi).mock.calls[0]?.[0]
    const params = new URL(requestedUrl, 'http://localhost').searchParams
    expect(params.get('include_public')).toBe('true')
  })

  it('returns just the assets array from the page response', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      buildAssetListResponse([validAsset({ id: 'ckpt-1' })], { hasMore: true }),
    )

    const assets = await assetService.getAssetsForNodeType(
      'CheckpointLoaderSimple',
    )

    expect(assets.map((a) => a.id)).toEqual(['ckpt-1'])
  })

  it('returns an empty array when no category is registered', async () => {
    const assets = await assetService.getAssetsForNodeType('UnknownLoader')

    expect(assets).toEqual([])
    expect(api.fetchApi).not.toHaveBeenCalled()
  })
})

vi.mock(import('@/scripts/app'))

describe(assetService.importPublishedAssets, () => {
  it('returns a failure and reports a rejected transport request once', async () => {
    const error = new TypeError('Failed to fetch')
    vi.mocked(api.fetchApi).mockRejectedValueOnce(error)

    await expect(
      assetService.importPublishedAssets({
        published_asset_ids: ['published-1'],
      }),
    ).resolves.toEqual({ ok: false, status: null })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
      errorType: 'failure_importing_published_assets',
      surface: 'assets',
    })
  })
})

describe(assetService.getWorkspaceLibraryAssetsPage, () => {
  it('requests workspace models with its own cursor and preserves loader paths and permissions', async () => {
    const row = validAsset({
      loader_path: 'artist/style.safetensors',
      is_immutable: true,
    })
    const controller = new AbortController()
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      Response.json({
        assets: [row],
        total: 2,
        has_more: true,
        next_cursor: 'library-next',
      }),
    )
    const response = await assetService.getWorkspaceLibraryAssetsPage({
      after: 'library-first',
      signal: controller.signal,
    })
    expect(response.assets).toEqual([row])
    expect(response.next_cursor).toBe('library-next')
    const [url, options] = vi.mocked(api.fetchApi).mock.calls[0]
    const params = new URL(url, 'http://localhost').searchParams
    expect(params.get('include_tags')).toBe('models')
    expect(params.get('workspace_library')).toBe('true')
    expect(params.get('include_public')).toBe('false')
    expect(params.get('after')).toBe('library-first')
    expect(options?.signal).toBe(controller.signal)
  })
})
