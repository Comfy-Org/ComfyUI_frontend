import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { getAssetSubfolder } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  getApiMediaRoute,
  getAssetFileUrl,
  getAssetInlineMediaUrl,
  getAssetUrl,
  getAssetViewUrl,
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

describe('getApiMediaRoute', () => {
  const origin = window.location.origin

  beforeEach(() => {
    vi.mocked(api.apiURL).mockImplementation((route) => `${origin}/api${route}`)
  })

  it.for([
    {
      name: 'a view route',
      href: `${origin}/api/view?filename=a.png&type=output`,
      route: '/view?filename=a.png&type=output',
    },
    {
      name: 'a root-relative view route',
      href: '/api/view?filename=a.png',
      route: '/view?filename=a.png',
    },
    {
      name: 'a view route with a percent-encoded query',
      href: `${origin}/api/view?filename=Beach+photo.png&subfolder=vid%2F2026`,
      route: '/view?filename=Beach+photo.png&subfolder=vid%2F2026',
    },
    {
      name: 'an assets content route',
      href: `${origin}/api/assets/asset-1/content?disposition=inline`,
      route: '/assets/asset-1/content?disposition=inline',
    },
    {
      name: 'a video route',
      href: `${origin}/api/viewvideo?filename=a.mp4`,
      route: '/viewvideo?filename=a.mp4',
    },
  ])('returns the route of $name on this API', ({ href, route }) => {
    expect(getApiMediaRoute(href)).toBe(route)
  })

  it.for([
    {
      name: 'an off-origin URL embedding the API base',
      href: `https://evil.example/x/${origin}/api/view?filename=a.png`,
    },
    {
      name: 'a non-media API route',
      href: `${origin}/api/system_stats?filename=a.png`,
    },
    {
      name: 'an asset route that is not its content',
      href: `${origin}/api/assets/asset-1`,
    },
    {
      name: 'a dot-segment escape from a media route',
      href: `${origin}/api/view/../userdata?filename=a.png`,
    },
    {
      name: 'a view-route descendant',
      href: `${origin}/api/view/extra?filename=a.png`,
    },
    {
      name: 'a view-route prefix',
      href: `${origin}/api/viewevil?filename=a.png`,
    },
    {
      name: 'a view route outside the API base',
      href: `${origin}/evil/api/view?filename=a.png`,
    },
    {
      name: 'an encoded slash in an asset id',
      href: `${origin}/api/assets/..%2F..%2Fuserdata%2Fx/content`,
    },
    {
      name: 'a doubled API prefix',
      href: `${origin}/api/api/view?filename=a.png`,
    },
    { name: 'a malformed URL', href: 'http://[' },
  ])('returns undefined for $name', ({ href }) => {
    expect(getApiMediaRoute(href)).toBeUndefined()
  })

  it.for(['/ComfyBackendDirect/api', '/Comfy%20UI/api'])(
    'strips the subpath install API base %s',
    (base) => {
      vi.mocked(api.apiURL).mockImplementation((route) => `${base}${route}`)

      expect(
        getApiMediaRoute(`${origin}${base}/view?filename=a.png&type=output`),
      ).toBe('/view?filename=a.png&type=output')
    },
  )
})
