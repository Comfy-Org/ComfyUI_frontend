import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { getAssetSubfolder } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  getAssetFileUrl,
  getAssetInlineMediaUrl,
  getAssetMediaType,
  getAssetUrl,
  getAssetViewUrl,
  getLocalJxlPreviewUrl,
  getLocalJxlImageCandidates,
} from '@/platform/assets/utils/assetUrlUtil'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

vi.mock(import('@/composables/useFeatureFlags'))

const mockIsCloud = vi.hoisted(() => ({ value: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
}))

beforeEach(() => {
  mockIsCloud.value = false
  vi.mocked(api.apiURL).mockImplementation(
    (path) => `http://localhost:8188/api${path}`,
  )
})
function createAsset(overrides: Partial<AssetItem> = {}): AssetItem {
  return {
    id: 'asset-1',
    name: 'clip.webm',
    tags: ['output'],
    ...overrides,
  } as AssetItem
}

describe('getAssetSubfolder', () => {
  it('reads the subfolder from preview_url', () => {
    const asset = createAsset({
      preview_url:
        '/api/view?filename=clip.webm&type=output&subfolder=vid/2026',
    })

    expect(getAssetSubfolder(asset)).toBe('vid/2026')
  })

  it('falls back to user_metadata when preview_url carries no subfolder', () => {
    const asset = createAsset({
      preview_url: '/api/view?filename=clip.webm&type=output',
      user_metadata: { subfolder: 'vid/2026' },
    })

    expect(getAssetSubfolder(asset)).toBe('vid/2026')
  })

  it('returns an empty string for an asset at the type root', () => {
    expect(getAssetSubfolder(createAsset())).toBe('')
    expect(
      getAssetSubfolder(
        createAsset({ user_metadata: { subfolder: undefined } }),
      ),
    ).toBe('')
  })
})

describe('getAssetUrl', () => {
  it('includes the subfolder carried by preview_url', () => {
    const asset = createAsset({
      preview_url:
        '/api/view?filename=clip.webm&type=output&subfolder=vid/2026',
    })

    expect(getAssetUrl(asset)).toContain('subfolder=vid%2F2026')
  })

  it('includes the subfolder taken from the user_metadata fallback', () => {
    const asset = createAsset({
      preview_url: '/api/view?filename=clip.webm&type=output',
      user_metadata: { subfolder: 'vid/2026' },
    })

    expect(getAssetUrl(asset)).toContain('subfolder=vid%2F2026')
  })

  it('omits the subfolder param for an asset at the type root', () => {
    expect(getAssetUrl(createAsset())).not.toContain('subfolder')
  })
})

function queryParams(url?: string) {
  return url === undefined
    ? undefined
    : Object.fromEntries(new URL(url).searchParams)
}

describe('local Media Assets routing model', () => {
  const fileKinds = [
    { suffix: 'jxl', local: 'image', cloud: 'other', localPreview: true },
    { suffix: 'JXL', local: 'image', cloud: 'other', localPreview: true },
    { suffix: 'webp', local: 'image', cloud: 'image', localPreview: false },
    { suffix: 'jxl.txt', local: 'text', cloud: 'text', localPreview: false },
  ]
  const cases = [false, true].flatMap((cloud) =>
    ['input', 'output'].flatMap((type) =>
      [false, true].flatMap((nested) =>
        fileKinds.map((kind) => {
          const name = `Indexed.${kind.suffix}`
          const filename = nested ? `original #1.${kind.suffix}` : name
          const subfolder = 'nested & folder'
          const file = nested
            ? { filename, type, subfolder }
            : { filename, type }
          return {
            cloud,
            type,
            nested,
            kind,
            asset: createAsset({
              name,
              loader_path: nested ? `${subfolder}/${filename}` : undefined,
              tags: [type],
            }),
            file,
            mediaType: cloud ? kind.cloud : kind.local,
            preview:
              !cloud && nested && kind.localPreview
                ? { ...file, preview: 'webp', prefer_original: 'jxl' }
                : undefined,
          }
        }),
      ),
    ),
  )

  it.for(cases)(
    'routes $kind.suffix (cloud=$cloud, type=$type, nested=$nested)',
    ({ cloud, asset, file, mediaType, preview }) => {
      mockIsCloud.value = cloud
      expect(getAssetMediaType(asset.name)).toBe(mediaType)
      expect(queryParams(getAssetViewUrl(asset))).toEqual(file)
      expect(queryParams(getLocalJxlPreviewUrl(asset))).toEqual(preview)
    },
  )
})

describe('verified local JXL file bindings', () => {
  const cases: {
    name: string
    asset: Partial<AssetItem>
    expected?: Record<string, string>
  }[] = [
    {
      name: 'the server path and temp root override a friendly name and output tag',
      asset: {
        preview_url:
          '/api/view?filename=real.JXL&type=temp&subfolder=nested%20folder&rand=42',
      },
      expected: {
        preview: 'webp',
        prefer_original: 'jxl',
        filename: 'real.JXL',
        type: 'temp',
        subfolder: 'nested folder',
        rand: '42',
      },
    },
    {
      name: 'the server root overrides an output tag even with a loader path',
      asset: {
        loader_path: 'nested folder/real.JXL',
        preview_url:
          '/view?type=temp&filename=real.JXL&subfolder=nested%20folder',
      },
      expected: {
        preview: 'webp',
        prefer_original: 'jxl',
        type: 'temp',
        filename: 'real.JXL',
        subfolder: 'nested folder',
      },
    },
    {
      name: 'does not use an explicitly nominated preview as the original',
      asset: {
        preview_id: 'thumbnail-id',
        preview_url: '/api/view?filename=other.jxl&type=output',
      },
    },
    {
      name: 'does not use a thumbnail URL as the original',
      asset: { thumbnail_url: '/api/view?filename=other.jxl&type=output' },
    },
    {
      name: 'does not use an off-origin view',
      asset: {
        preview_url:
          'https://cdn.example/api/view?filename=other.jxl&type=output',
      },
    },
    {
      name: 'does not use an unsupported root',
      asset: { preview_url: '/api/view?filename=other.jxl&type=models' },
    },
    {
      name: 'does not guess between two roots for a loader path',
      asset: { loader_path: 'real.JXL', tags: ['temp', 'output'] },
    },
    {
      name: 'does not guess a root for a loader path without a root tag',
      asset: { loader_path: 'real.JXL', tags: ['gallery'] },
    },
  ]

  it.for(cases)('$name', ({ asset, expected }) => {
    expect(
      queryParams(
        getLocalJxlPreviewUrl(createAsset({ name: 'Friendly.JXL', ...asset })),
      ),
    ).toEqual(expected)
  })
})

describe('JXL view binding across API mounts', () => {
  const query = 'filename=real.JXL&type=temp&subfolder=nested%20folder&rand=42'
  const cases = ['', '/comfy'].flatMap((prefix) =>
    [
      '/api/view',
      '/view',
      '/comfy/api/view',
      '/comfy/view',
      '/other/api/view',
    ].flatMap((route) =>
      [false, true].flatMap((external) =>
        [false, true].map((nominated) => {
          const accepted =
            !external &&
            !nominated &&
            [
              '/api/view',
              '/view',
              prefix + '/api/view',
              prefix + '/view',
            ].includes(route)
          return {
            prefix,
            route,
            external,
            nominated,
            asset: createAsset({
              name: 'Friendly.JXL',
              preview_url: `${external ? 'https://example.com' : ''}${route}?${query}`,
              preview_id: nominated ? 'other' : undefined,
            }),
            expected: accepted
              ? `http://localhost:8188${prefix}/api/view?filename=real.JXL&type=temp&subfolder=nested+folder&rand=42&preview=webp&prefer_original=jxl`
              : undefined,
          }
        }),
      ),
    ),
  )
  it.for(cases)(
    '$prefix $route external=$external nominated=$nominated',
    ({ prefix, asset, expected }) => {
      vi.mocked(api.apiURL).mockImplementation(
        (path) => `http://localhost:8188${prefix}/api${path}`,
      )
      expect(getLocalJxlPreviewUrl(asset)).toBe(expected)
    },
  )
})

describe('local JXL image roles', () => {
  const asset = createAsset({
    id: 'group',
    name: 'Friendly.JXL',
    loader_path: 'nested/real.JXL',
    thumbnail_url: '/thumb.png',
    preview_url: '/preview.png',
    preview_id: 'thumbnail',
    user_metadata: { jobId: 'group', subfolder: 'nested', assetId: 'original' },
  })
  it('uses only thumbnail sources on thumbnail surfaces and original ID in Inspect', () => {
    vi.mocked(useFeatureFlags().flags).assetsEnabled = true
    const negotiated =
      'http://localhost:8188/api/view?filename=real.JXL&type=output&subfolder=nested&preview=webp&prefer_original=jxl'
    expect(getLocalJxlImageCandidates(asset, 'thumbnail')).toEqual({
      identity: 'original',
      urls: [negotiated, '/thumb.png', '/preview.png'],
    })
    expect(getLocalJxlImageCandidates(asset, 'inspect')).toEqual({
      identity: 'original',
      urls: [
        negotiated,
        'http://localhost:8188/api/assets/original/content?disposition=inline',
      ],
    })
  })
  it('does not use a nominated preview as an original even without the asset API', () => {
    vi.mocked(useFeatureFlags().flags).assetsEnabled = false
    expect(
      getLocalJxlImageCandidates(asset, 'inspect')?.urls[1],
    ).toBeUndefined()
  })
  it('does not change Cloud or non-JXL candidate selection', () => {
    expect(
      getLocalJxlImageCandidates({ ...asset, name: 'photo.webp' }, 'thumbnail'),
    ).toBeUndefined()
    mockIsCloud.value = true
    expect(getLocalJxlImageCandidates(asset, 'thumbnail')).toBeUndefined()
    expect(getLocalJxlImageCandidates(asset, 'inspect')).toBeUndefined()
  })
})

describe('getAssetViewUrl', () => {
  it("builds the asset's own file URL from loader_path, not its preview URL", () => {
    const asset = createAsset({
      name: 'sky.exr',
      tags: ['hdr', 'output'],
      loader_path: 'renders/sky.exr',
      preview_url: '/api/assets/sky-preview/content',
    })

    expect(getAssetViewUrl(asset)).toBe(
      'http://localhost:8188/api/view?filename=sky.exr&type=output&subfolder=renders',
    )
  })

  it('omits the subfolder for a file at the root of its input folder', () => {
    const asset = createAsset({
      name: 'sky.hdr',
      tags: ['input'],
      loader_path: 'sky.hdr',
    })

    expect(getAssetViewUrl(asset)).toBe(
      'http://localhost:8188/api/view?filename=sky.hdr&type=input',
    )
  })

  it.for([
    { guard: 'a root tag', tags: [], loader_path: 'renders/sky.exr' },
    { guard: 'a loader_path', tags: ['output'], loader_path: undefined },
  ])('falls back to getAssetUrl without $guard', ({ tags, loader_path }) => {
    const asset = createAsset({
      name: 'sky.exr',
      tags,
      loader_path,
      preview_url: '/api/view?filename=sky.exr&type=output&subfolder=renders',
    })

    expect(getAssetViewUrl(asset)).toBe(
      'http://localhost:8188/api/view?filename=sky.exr&type=output&subfolder=renders',
    )
  })
})

describe('getAssetInlineMediaUrl', () => {
  beforeEach(() => {
    vi.mocked(useFeatureFlags().flags).assetsEnabled = true
  })

  it('loads a hashed asset through /view on cloud', () => {
    mockIsCloud.value = true
    const asset = createAsset({ hash: 'abc123.webm' })

    const url = new URL(getAssetInlineMediaUrl(asset))

    expect(url.pathname).toBe('/api/view')
    expect(url.searchParams.get('filename')).toBe('abc123.webm')
    expect(url.searchParams.get('type')).toBe('output')
  })

  it('takes the type from the asset like getAssetUrl does', () => {
    mockIsCloud.value = true
    const asset = createAsset({ hash: 'abc123.webm', tags: ['input'] })

    expect(
      new URL(getAssetInlineMediaUrl(asset)).searchParams.get('type'),
    ).toBe('input')
  })

  it('falls back to the inline content url without a hash', () => {
    mockIsCloud.value = true

    expect(getAssetInlineMediaUrl(createAsset())).toBe(
      'http://localhost:8188/api/assets/asset-1/content?disposition=inline',
    )
  })

  it('keeps the inline content url off cloud even with a hash', () => {
    const asset = createAsset({ hash: 'blake3:deadbeef' })

    expect(getAssetInlineMediaUrl(asset)).toBe(
      'http://localhost:8188/api/assets/asset-1/content?disposition=inline',
    )
  })
})

describe('getAssetFileUrl', () => {
  describe('with the assets API enabled', () => {
    beforeEach(() => {
      vi.mocked(useFeatureFlags().flags).assetsEnabled = true
    })

    it('addresses the file by asset id without any path inference', () => {
      const asset = createAsset({
        id: '9a7111df-ccba-4be6-8057-c673755d097c',
        name: 'ComfyUI_00110.glb',
        display_name: '3d/ComfyUI_00110.glb',
      })

      expect(getAssetFileUrl(asset)).toBe(
        'http://localhost:8188/api/assets/9a7111df-ccba-4be6-8057-c673755d097c/content',
      )
    })

    it('uses the own asset id kept by a card grouped per job', () => {
      const asset = createAsset({
        id: 'job-1',
        name: 'ComfyUI_00110.glb',
        user_metadata: {
          jobId: 'job-1',
          subfolder: '',
          assetId: 'asset-model-later',
          outputCount: 2,
          allOutputs: [
            { assetId: 'asset-model-earlier', filename: 'ComfyUI_00110.glb' },
            { assetId: 'asset-model-later', filename: 'ComfyUI_00110.glb' },
          ] as AugmentedResultItem[],
        },
      })

      expect(getAssetFileUrl(asset)).toBe(
        'http://localhost:8188/api/assets/asset-model-later/content',
      )
    })

    it('does not use a preview url that points at a thumbnail', () => {
      const asset = createAsset({
        id: 'asset-model',
        name: 'mesh.glb',
        preview_id: 'asset-thumb',
        preview_url: '/api/view?type=output&filename=thumb.png',
      })

      expect(getAssetFileUrl(asset)).toBe(
        'http://localhost:8188/api/assets/asset-model/content',
      )
    })

    it('requests an inline disposition when asked, for in-page playback', () => {
      const asset = createAsset({ id: 'asset-1' })

      expect(getAssetFileUrl(asset, { disposition: 'inline' })).toBe(
        'http://localhost:8188/api/assets/asset-1/content?disposition=inline',
      )
    })
  })

  describe('with history-backed assets', () => {
    it('uses preview_url, which already points at the file', () => {
      const asset = createAsset({
        preview_url: '/api/view?filename=clip.webm&type=output&subfolder=vid',
      })

      expect(getAssetFileUrl(asset)).toBe(
        '/api/view?filename=clip.webm&type=output&subfolder=vid',
      )
    })

    it('builds a /view url from the metadata subfolder when preview_url is absent', () => {
      const asset = createAsset({
        name: 'mesh.glb',
        user_metadata: { subfolder: '3d' },
      })

      const { searchParams } = new URL(getAssetFileUrl(asset))
      expect(searchParams.get('filename')).toBe('mesh.glb')
      expect(searchParams.get('type')).toBe('output')
      expect(searchParams.get('subfolder')).toBe('3d')
    })
  })
})
