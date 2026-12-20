import { beforeEach, describe, expect, it, vi } from 'vitest'

import { refreshRemoteConfig } from '@/platform/remoteConfig/refreshRemoteConfig'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

import {
  getComfyApiBaseUrl,
  getComfyCloudBaseUrl,
  getComfyPlatformBaseUrl,
  getComfyWorkspaceOrigin,
} from './comfyApi'

vi.mock(import('@/scripts/api'))

interface BaseUrlCase {
  label: string
  getBaseUrl: () => string
  setOverride: (value: string) => void
  defaultUrl: string
}

const baseUrlCases: BaseUrlCase[] = [
  {
    label: 'API',
    getBaseUrl: getComfyApiBaseUrl,
    setOverride: (value) => {
      useRemoteConfigStore().acceptConfig({ comfy_api_base_url: value }, false)
    },
    defaultUrl: 'https://stagingapi.comfy.org',
  },
  {
    label: 'Cloud',
    getBaseUrl: getComfyCloudBaseUrl,
    setOverride: (value) => {
      useRemoteConfigStore().acceptConfig(
        { comfy_cloud_base_url: value },
        false,
      )
    },
    defaultUrl: 'https://testcloud.comfy.org',
  },
  {
    label: 'Platform',
    getBaseUrl: getComfyPlatformBaseUrl,
    setOverride: (value) => {
      useRemoteConfigStore().acceptConfig(
        { comfy_platform_base_url: value },
        false,
      )
    },
    defaultUrl: 'https://stagingplatform.comfy.org',
  },
]

describe.for(baseUrlCases)(
  '$label base URL',
  ({ getBaseUrl, setOverride, defaultUrl }) => {
    beforeEach(() => {
      useRemoteConfigStore().acceptConfig({}, false)
    })

    it('honors a server-provided HTTPS override', () => {
      setOverride('https://custom.example.com')
      expect(getBaseUrl()).toBe('https://custom.example.com')
    })

    it('removes a trailing slash from the override', () => {
      setOverride('https://custom.example.com/')
      expect(getBaseUrl()).toBe('https://custom.example.com')
    })

    it.for([undefined, '', 'not-a-url', 'http://custom.example.com'])(
      'falls back to the build-time default for %s',
      (override) => {
        if (override !== undefined) setOverride(override)
        expect(getBaseUrl()).toBe(defaultUrl)
      },
    )
  },
)

describe('Comfy Workspace origin', () => {
  it('ignores an origin supplied by the features response', async () => {
    vi.stubEnv('VITE_STAGING_WORKSPACE_ORIGIN', undefined)
    vi.mocked(global.fetch).mockResolvedValue(
      Response.json({ comfy_workspace_origin: 'https://app.example.com' }),
    )
    await refreshRemoteConfig({ useAuth: false })
    expect(getComfyWorkspaceOrigin()).toBeNull()
  })

  it.for([
    [undefined, null],
    ['', null],
    ['not-a-url', null],
    ['http://app.example.com', null],
    ['https://app.example.com/path/', 'https://app.example.com'],
  ] as const)(
    'validates the build-time Workspace origin %s',
    ([value, origin]) => {
      vi.stubEnv('VITE_STAGING_WORKSPACE_ORIGIN', value)
      expect(getComfyWorkspaceOrigin()).toBe(origin)
    },
  )
})

describe('compatibility with comfyui servers that predate the override keys', () => {
  beforeEach(() => {
    useRemoteConfigStore().acceptConfig({}, false)
  })

  it('falls back to build-time defaults when /features omits the URL keys', async () => {
    // An older comfyui server has /features but doesn't know about
    // comfy_api_base_url / comfy_cloud_base_url / comfy_platform_base_url yet.
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        supports_preview_metadata: true,
        max_upload_size: 104857600,
      }),
    } as Response)

    await refreshRemoteConfig({ useAuth: false })

    expect(getComfyApiBaseUrl()).toBe('https://stagingapi.comfy.org')
    expect(getComfyCloudBaseUrl()).toBe('https://testcloud.comfy.org')
    expect(getComfyPlatformBaseUrl()).toBe('https://stagingplatform.comfy.org')
  })
})
