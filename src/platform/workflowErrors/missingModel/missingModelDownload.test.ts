import { respondToFetch } from '@comfyorg/test-utils/fetch'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useElectronDownloadStore } from '@/stores/electronDownloadStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  clearMetadataCache,
  dispatchModelDownload,
  downloadModel,
  fetchModelMetadata,
  fetchModelMetadataWithStatus,
  isModelDownloadable,
  isTrustedHuggingFaceUrl,
  openGatedRepoPage,
  toBrowsableUrl,
} from './missingModelDownload'

const { mockIsDesktop, mockStartDownload } = vi.hoisted(() => ({
  mockIsDesktop: { value: false },
  mockStartDownload: vi.fn(),
}))

vi.mock(
  import('@/platform/distribution/types'),
  () =>
    ({
      DISTRIBUTION: 'localhost',
      isCloud: false,
      get isDesktop() {
        return mockIsDesktop.value
      },
      isNightly: false,
    }) as const,
)

function downloadableModel(): Parameters<typeof dispatchModelDownload>[0] {
  return {
    name: 'model.safetensors',
    url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
    directory: 'checkpoints',
  }
}
beforeEach(() => {
  mockIsDesktop.value = false
  clearMetadataCache()
  delete window.__comfyDesktop2Remote
  delete window.__comfyDesktop2
})

beforeEach(() => {
  vi.mocked(useElectronDownloadStore().start).mockImplementation(
    mockStartDownload,
  )
})

describe('fetchModelMetadata', () => {
  beforeEach(() => {
    mockIsDesktop.value = false
    useSidebarTabStore().activeSidebarTabId = null
  })

  it('fetches file size via HEAD for non-Civitai URLs', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { headers: { 'content-length': '1048576' } }),
    )

    const url = 'https://huggingface.co/org/model/resolve/main/head.safetensors'
    const metadata = await fetchModelMetadata(url)
    expect(metadata.fileSize).toBe(1048576)
    expect(metadata.gatedRepoUrl).toBeNull()
    expect(fetch).toHaveBeenCalledWith(url, { method: 'HEAD' })
  })

  it('uses Civitai API for Civitai model URLs', async () => {
    const url = 'https://civitai.com/api/download/models/123'
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ files: [{ sizeKB: 1024, downloadUrl: url }] }),
    )

    const metadata = await fetchModelMetadata(url)
    expect(metadata.fileSize).toBe(1024 * 1024)
    expect(metadata.gatedRepoUrl).toBeNull()
    expect(fetch).toHaveBeenCalledWith(
      'https://civitai.com/api/v1/model-versions/123',
    )
  })

  it('returns null fileSize when Civitai API fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 500 }))

    const metadata = await fetchModelMetadata(
      'https://civitai.com/api/download/models/123',
    )
    expect(metadata.fileSize).toBeNull()
    expect(metadata.gatedRepoUrl).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('caches successful Civitai responses without a matching file', async () => {
    const url = 'https://civitai.com/api/download/models/123'
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ files: [] }))

    const first = await fetchModelMetadata(url)
    const second = await fetchModelMetadata(url)

    expect(first.fileSize).toBeNull()
    expect(second.fileSize).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('retries failed Civitai metadata responses', async () => {
    const url = 'https://civitai.com/api/download/models/123'
    respondToFetch(
      'https://civitai.com/api/v1/model-versions/123',
      () => new Response(null, { status: 500 }),
    )

    expect((await fetchModelMetadata(url)).fileSize).toBeNull()
    expect((await fetchModelMetadata(url)).fileSize).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.for([401, 403, 451])(
    'returns gatedRepoUrl for gated HuggingFace HEAD requests (%s)',
    async (status) => {
      vi.mocked(fetch).mockResolvedValueOnce(
        new Response(null, {
          status,
          headers: { 'x-error-code': 'GatedRepo' },
        }),
      )

      const metadata = await fetchModelMetadata(
        `https://huggingface.co/bfl/FLUX.1/resolve/main/gated-${status}.safetensors`,
      )
      expect(metadata.gatedRepoUrl).toBe('https://huggingface.co/bfl/FLUX.1')
      expect(metadata.fileSize).toBeNull()
    },
  )

  it('caches gated HuggingFace metadata', async () => {
    const url =
      'https://huggingface.co/bfl/FLUX.1/resolve/main/gated-cache.safetensors'
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { 'x-error-code': 'GatedRepo' },
      }),
    )

    await fetchModelMetadata(url)
    await fetchModelMetadata(url)

    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.for([401, 403, 451])(
    'does not treat HuggingFace %s as gated without the GatedRepo error code',
    async (status) => {
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status }))

      const metadata = await fetchModelMetadata(
        `https://huggingface.co/org/model/resolve/main/not-gated-${status}.safetensors`,
      )
      expect(metadata.gatedRepoUrl).toBeNull()
      expect(metadata.fileSize).toBeNull()
    },
  )

  it('does not cache a non-gated HuggingFace failure', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/not-gated-404.safetensors'
    respondToFetch(
      url,
      () =>
        new Response(null, {
          status: 404,
          headers: { 'x-error-code': 'GatedRepo' },
        }),
    )

    expect((await fetchModelMetadata(url)).gatedRepoUrl).toBeNull()
    expect((await fetchModelMetadata(url)).gatedRepoUrl).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not treat non-HuggingFace hosts as gated', async () => {
    const metadata = await fetchModelMetadata(
      'https://huggingface.co.evil.com/org/model/resolve/main/gated.safetensors',
    )
    expect(metadata.gatedRepoUrl).toBeNull()
    expect(metadata.fileSize).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('returns null for unrecognized Civitai URL patterns', async () => {
    const url = 'https://civitai.com/api/v1/models/123'
    const metadata = await fetchModelMetadata(url)
    expect(metadata.fileSize).toBeNull()
    expect(metadata.gatedRepoUrl).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('returns cached metadata on second call', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/cached.safetensors'

    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { headers: { 'content-length': '500' } }),
    )

    const first = await fetchModelMetadata(url)
    const second = await fetchModelMetadata(url)

    expect(first.fileSize).toBe(500)
    expect(second.fileSize).toBe(500)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('caches successful responses without content-length', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/no-size.safetensors'
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null))

    const first = await fetchModelMetadata(url)
    const second = await fetchModelMetadata(url)

    expect(first.fileSize).toBeNull()
    expect(second.fileSize).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('returns null fileSize for an invalid content-length', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/invalid-size.safetensors'
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { headers: { 'content-length': 'abc' } }),
    )

    const metadata = await fetchModelMetadata(url)

    expect(metadata.fileSize).toBeNull()
    expect(fetch).toHaveBeenCalledWith(url, { method: 'HEAD' })
  })

  it('retries after a metadata request fails', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/network-retry.safetensors'
    respondToFetch(
      url,
      () => new Response(null, { headers: { 'content-length': '1024' } }),
    )
    respondToFetch(
      url,
      () => Promise.reject(new TypeError('Failed to fetch')),
      { times: 1 },
    )

    const first = await fetchModelMetadata(url)
    const second = await fetchModelMetadata(url)

    expect(first.fileSize).toBeNull()
    expect(second.fileSize).toBe(1024)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('retries after a non-ok HEAD response', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/retry.safetensors'
    respondToFetch(
      url,
      () => new Response(null, { headers: { 'content-length': '1024' } }),
    )
    respondToFetch(url, () => new Response(null, { status: 503 }), {
      times: 1,
    })

    expect((await fetchModelMetadata(url)).fileSize).toBeNull()
    expect((await fetchModelMetadata(url)).fileSize).toBe(1024)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('deduplicates concurrent requests for the same URL', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/dedup.safetensors'

    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { headers: { 'content-length': '2048' } }),
    )

    const [first, second] = await Promise.all([
      fetchModelMetadata(url),
      fetchModelMetadata(url),
    ])

    expect(first.fileSize).toBe(2048)
    expect(second.fileSize).toBe(2048)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('fetchModelMetadataWithStatus', () => {
  const emptyMetadata = { fileSize: null, gatedRepoUrl: null }

  it('forwards a caller cancellation signal to the active request', async () => {
    const controller = new AbortController()
    const url =
      'https://huggingface.co/org/model/resolve/main/cancelled.safetensors'
    vi.mocked(fetch).mockResolvedValueOnce(new Response())
    await fetchModelMetadataWithStatus(url, { signal: controller.signal })

    expect(fetch).toHaveBeenCalledWith(url, {
      method: 'HEAD',
      signal: controller.signal,
    })
  })

  it.for([
    {
      name: 'a non-OK response',
      slug: 'not-found',
      prepare: () =>
        vi
          .mocked(fetch)
          .mockResolvedValueOnce(new Response(null, { status: 404 })),
    },
    {
      name: 'a network error',
      slug: 'network',
      prepare: () =>
        vi
          .mocked(fetch)
          .mockRejectedValueOnce(new TypeError('Failed to fetch')),
    },
  ])('reports $name for an allowed URL as failed', async (testCase) => {
    testCase.prepare()

    await expect(
      fetchModelMetadataWithStatus(
        `https://huggingface.co/org/model/resolve/main/${testCase.slug}.safetensors`,
      ),
    ).resolves.toEqual({ metadata: emptyMetadata, resolution: 'failed' })
  })

  it.for([
    {
      name: 'gated proof',
      url: 'https://huggingface.co/bfl/FLUX.1/resolve/main/gated.safetensors',
      response: () =>
        new Response(null, {
          status: 403,
          headers: { 'x-error-code': 'GatedRepo' },
        }),
      metadata: {
        fileSize: null,
        gatedRepoUrl: 'https://huggingface.co/bfl/FLUX.1',
      },
    },
    {
      name: 'a successful response without size',
      url: 'https://huggingface.co/org/model/resolve/main/no-size.safetensors',
      response: () => new Response(),
      metadata: emptyMetadata,
    },
  ])('reports $name as resolved', async (testCase) => {
    vi.mocked(fetch).mockResolvedValueOnce(testCase.response())

    await expect(fetchModelMetadataWithStatus(testCase.url)).resolves.toEqual({
      metadata: testCase.metadata,
      resolution: 'resolved',
    })
  })

  it.for([
    {
      url: 'https://example.com/model.safetensors',
      resolution: 'resolved',
    },
    {
      url: 'https://civitai.com/api/v1/models/123',
      resolution: 'failed',
    },
  ] as const)(
    'reports $url as $resolution without a request',
    async ({ url, resolution }) => {
      await expect(fetchModelMetadataWithStatus(url)).resolves.toEqual({
        metadata: emptyMetadata,
        resolution,
      })
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('shares one inflight request and cache with the legacy metadata API', async () => {
    const url =
      'https://huggingface.co/org/model/resolve/main/shared-outcome.safetensors'
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { headers: { 'content-length': '2048' } }),
    )

    const [outcome, legacyMetadata] = await Promise.all([
      fetchModelMetadataWithStatus(url),
      fetchModelMetadata(url),
    ])

    expect(outcome).toEqual({
      metadata: { fileSize: 2048, gatedRepoUrl: null },
      resolution: 'resolved',
    })
    expect(legacyMetadata).toEqual({
      fileSize: 2048,
      gatedRepoUrl: null,
    })
    await expect(fetchModelMetadataWithStatus(url)).resolves.toEqual(outcome)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('isTrustedHuggingFaceUrl', () => {
  it.for([
    { url: 'https://huggingface.co/org/model', expected: true },
    { url: 'http://huggingface.co/org/model', expected: false },
    { url: 'https://huggingface.co:8443/org/model', expected: false },
    { url: 'https://huggingface.co.evil.com/org/model', expected: false },
    { url: 'https://huggingface.co@evil.example/org/model', expected: false },
    { url: 'https://user:pass@huggingface.co/org/model', expected: true },
    { url: 'javascript:alert(1)', expected: false },
  ] as const)('returns $expected for $url', ({ url, expected }) => {
    expect(isTrustedHuggingFaceUrl(url)).toBe(expected)
  })
})

describe('toBrowsableUrl', () => {
  it('replaces /resolve/ with /blob/ in HuggingFace URLs', () => {
    expect(
      toBrowsableUrl(
        'https://huggingface.co/org/model/resolve/main/file.safetensors',
      ),
    ).toBe('https://huggingface.co/org/model/blob/main/file.safetensors')
  })

  it('keeps trust validation separate from URL formatting', () => {
    expect(
      toBrowsableUrl(
        'http://huggingface.co/org/model/resolve/main/file.safetensors',
      ),
    ).toBe('http://huggingface.co/org/model/blob/main/file.safetensors')
  })

  it('returns non-HuggingFace URLs unchanged', () => {
    const url =
      'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth'
    expect(toBrowsableUrl(url)).toBe(url)
  })

  it('does not rewrite URLs just because the path contains huggingface.co', () => {
    const url = 'https://example.com/huggingface.co/org/model/resolve/main/file'
    expect(toBrowsableUrl(url)).toBe(url)
  })

  it('preserves query params in HuggingFace URLs', () => {
    expect(
      toBrowsableUrl(
        'https://huggingface.co/bfl/FLUX.1/resolve/main/model.safetensors?download=true',
      ),
    ).toBe(
      'https://huggingface.co/bfl/FLUX.1/blob/main/model.safetensors?download=true',
    )
  })

  it('converts Civitai api/download URL to model page', () => {
    expect(
      toBrowsableUrl('https://civitai.com/api/download/models/12345'),
    ).toBe('https://civitai.com/models/12345')
  })

  it('converts Civitai api/v1 URL to model page', () => {
    expect(toBrowsableUrl('https://civitai.com/api/v1/models/12345')).toBe(
      'https://civitai.com/models/12345',
    )
  })

  it('converts civitai.red URLs to model pages', () => {
    expect(
      toBrowsableUrl('https://civitai.red/api/download/models/12345'),
    ).toBe('https://civitai.red/models/12345')
    expect(toBrowsableUrl('https://civitai.red/api/v1/models/12345')).toBe(
      'https://civitai.red/models/12345',
    )
  })
})

describe('openGatedRepoPage', () => {
  it('opens gated repo pages without a download attribute', () => {
    const clickedAnchors: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedAnchors.push(this)
    })

    openGatedRepoPage('https://huggingface.co/bfl/FLUX.1')

    expect(clickedAnchors).toHaveLength(1)
    expect(clickedAnchors[0]?.href).toBe('https://huggingface.co/bfl/FLUX.1')
    expect(clickedAnchors[0]?.target).toBe('_blank')
    expect(clickedAnchors[0]?.rel).toBe('noopener noreferrer')
    expect(clickedAnchors[0]?.getAttribute('download')).toBeNull()
  })

  it('does not open untrusted URLs', () => {
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    openGatedRepoPage('javascript:alert(1)')
    openGatedRepoPage('https://example.com/org/model')

    expect(anchorClick).not.toHaveBeenCalled()
  })
})

describe('model URL allowlist', () => {
  it.for([
    {
      name: 'fake_model.safetensors',
      url: 'http://localhost:8188/api/devtools/fake_model.safetensors',
    },
    {
      name: 'RealESRGAN_x4plus.pth',
      url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth',
    },
  ])('allows exact URL $url', async ({ name, url }) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { headers: { 'content-length': '1' } }),
    )

    expect(
      isModelDownloadable({
        name,
        url,
        directory: 'checkpoints',
      }),
    ).toBe(true)

    const metadata = await fetchModelMetadata(url)

    expect(metadata.fileSize).toBe(1)
    expect(fetch).toHaveBeenCalledWith(url, { method: 'HEAD' })
  })

  it.for([
    'http://localhost:6379/api/devtools/fake_model.safetensors',
    'http://localhost:8188/api/devtools/other_model.safetensors',
    'http://localhost:8188/api/devtools/fake_model.safetensors?download=true',
    'http://localhost:8188/api/devtools/fake_model.safetensors#metadata',
    'http://LOCALHOST:8188/api/devtools/fake_model.safetensors',
    'http://127.0.0.1:8188/api/devtools/fake_model.safetensors',
    'http://[::1]:8188/api/devtools/fake_model.safetensors',
    'http://localhost.evil:8188/api/devtools/fake_model.safetensors',
    'https://example.com/model.safetensors',
  ])('blocks URL %s before metadata fetch', async (url) => {
    expect(
      isModelDownloadable({
        name: 'fake_model.safetensors',
        url,
        directory: 'checkpoints',
      }),
    ).toBe(false)

    const metadata = await fetchModelMetadata(url)

    expect(metadata).toEqual({ fileSize: null, gatedRepoUrl: null })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('isModelDownloadable', () => {
  it('allows civitai.red URLs', () => {
    expect(
      isModelDownloadable({
        name: 'model.safetensors',
        url: 'https://civitai.red/api/download/models/12345',
        directory: 'checkpoints',
      }),
    ).toBe(true)
  })
})

describe('dispatchModelDownload', () => {
  beforeEach(() => {
    mockIsDesktop.value = false
    useSidebarTabStore().activeSidebarTabId = null
  })

  it('classifies a missing legacy Electron directory path without dispatching', () => {
    mockIsDesktop.value = true

    const outcome = dispatchModelDownload(downloadableModel(), {})

    expect(outcome).toEqual({
      status: 'not-dispatched',
      reason: 'missing-directory-path',
    })
    expect(useSidebarTabStore().activeSidebarTabId).toBeNull()
    expect(mockStartDownload).not.toHaveBeenCalled()
  })

  it('keeps a legacy row download in the current modal when reveal is disabled', () => {
    mockIsDesktop.value = true

    const outcome = dispatchModelDownload(
      downloadableModel(),
      { checkpoints: ['/models/checkpoints'] },
      { revealLegacyDownload: false },
    )

    expect(outcome).toMatchObject({
      status: 'host-requested',
      host: 'electron',
    })
    expect(useSidebarTabStore().activeSidebarTabId).toBeNull()
    expect(mockStartDownload).toHaveBeenCalledOnce()
  })

  it('preserves a false Desktop2 host result without interpreting it', async () => {
    const desktopDownloadModel = vi.fn().mockResolvedValue(false)
    window.__comfyDesktop2 = {
      isRemote: () => false,
      downloadModel: desktopDownloadModel,
    }

    const outcome = dispatchModelDownload(downloadableModel(), {})

    expect(outcome).toMatchObject({
      status: 'host-requested',
      host: 'desktop2',
    })
    if (outcome.status !== 'host-requested') {
      throw new Error('Expected a Desktop2 host request')
    }
    await expect(outcome.hostResult).resolves.toBe(false)
    expect(mockStartDownload).not.toHaveBeenCalled()
  })

  it('exposes a Desktop2 rejection through the host result', async () => {
    const bridgeError = new Error('Desktop2 bridge rejected')
    window.__comfyDesktop2 = {
      isRemote: () => false,
      downloadModel: vi.fn().mockRejectedValue(bridgeError),
    }

    const outcome = dispatchModelDownload(downloadableModel(), {})

    expect(outcome).toMatchObject({
      status: 'host-requested',
      host: 'desktop2',
    })
    if (outcome.status !== 'host-requested') {
      throw new Error('Expected a Desktop2 host request')
    }
    await expect(outcome.hostResult).rejects.toBe(bridgeError)
  })

  it('exposes an Electron rejection through the host result', async () => {
    const electronError = new Error('Electron download rejected')
    mockIsDesktop.value = true
    mockStartDownload.mockRejectedValueOnce(electronError)

    const outcome = dispatchModelDownload(downloadableModel(), {
      checkpoints: ['/models/checkpoints'],
    })

    expect(outcome).toMatchObject({
      status: 'host-requested',
      host: 'electron',
    })
    if (outcome.status !== 'host-requested') {
      throw new Error('Expected an Electron host request')
    }
    await expect(outcome.hostResult).rejects.toBe(electronError)
  })
})

describe('downloadModel', () => {
  beforeEach(() => {
    mockIsDesktop.value = false
    useSidebarTabStore().activeSidebarTabId = null
  })

  it.for([
    {
      name: 'model.safetensors',
      url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
    },
    {
      name: 'fake_model.safetensors',
      url: 'http://localhost:8188/api/devtools/fake_model.safetensors',
    },
  ])('opens browser downloads for allowlisted URL $url', ({ name, url }) => {
    const clickedAnchors: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedAnchors.push(this)
    })

    downloadModel(
      {
        name,
        url,
        directory: 'checkpoints',
      },
      {},
    )

    expect(clickedAnchors).toHaveLength(1)
    expect(clickedAnchors[0]?.href).toBe(url)
    expect(clickedAnchors[0]?.download).toBe(name)
    expect(clickedAnchors[0]?.target).toBe('_blank')
    expect(clickedAnchors[0]?.rel).toBe('noopener noreferrer')
  })

  it.for([
    'javascript:alert(1)',
    'not a url',
    'http://localhost:6379/model.safetensors',
  ])('does not open browser downloads for blocked URLs (%s)', (url) => {
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    downloadModel(
      {
        name: 'model.safetensors',
        url,
        directory: 'checkpoints',
      },
      {},
    )

    expect(anchorClick).not.toHaveBeenCalled()
  })

  it('does not dispatch blocked localhost URLs through Desktop2', () => {
    const desktopDownloadModel =
      vi.fn<
        (url: string, filename: string, directory: string) => Promise<boolean>
      >()
    window.__comfyDesktop2 = {
      isRemote: () => false,
      downloadModel: desktopDownloadModel,
    }

    downloadModel(
      {
        name: 'model.safetensors',
        url: 'http://localhost:6379/model.safetensors',
        directory: 'checkpoints',
      },
      { checkpoints: ['/models/checkpoints'] },
    )

    expect(desktopDownloadModel).not.toHaveBeenCalled()
  })

  it('does not dispatch blocked localhost URLs through Electron', () => {
    mockIsDesktop.value = true
    useSidebarTabStore().activeSidebarTabId = 'node-library'

    downloadModel(
      {
        name: 'model.safetensors',
        url: 'http://localhost:6379/model.safetensors',
        directory: 'checkpoints',
      },
      { checkpoints: ['/models/checkpoints'] },
    )

    expect(mockStartDownload).not.toHaveBeenCalled()
    expect(useSidebarTabStore().activeSidebarTabId).toBe('node-library')
  })

  it('uses the Desktop2 bridge directly instead of the browser fallback', () => {
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    const desktopDownloadModel = vi
      .fn<
        (url: string, filename: string, directory: string) => Promise<boolean>
      >()
      .mockResolvedValue(true)
    window.__comfyDesktop2 = {
      isRemote: () => false,
      downloadModel: desktopDownloadModel,
    }

    downloadModel(
      {
        name: 'model.safetensors',
        url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
        directory: 'checkpoints',
      },
      { checkpoints: ['/models/checkpoints'] },
    )

    expect(desktopDownloadModel).toHaveBeenCalledWith(
      'https://huggingface.co/org/model/resolve/main/model.safetensors',
      'model.safetensors',
      'checkpoints',
    )
    expect(anchorClick).not.toHaveBeenCalled()
    expect(mockStartDownload).not.toHaveBeenCalled()
  })

  it.for([
    {
      install: 'local',
      remoteFlag: undefined,
      expectedDesktopCalls: 1,
      expectedBrowserCalls: 0,
    },
    {
      install: 'remote',
      remoteFlag: true,
      expectedDesktopCalls: 0,
      expectedBrowserCalls: 1,
    },
  ])(
    'routes a $install install on Desktop builds without isRemote',
    ({ remoteFlag, expectedDesktopCalls, expectedBrowserCalls }) => {
      const anchorClick = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {})
      const desktopDownloadModel = vi
        .fn<
          (url: string, filename: string, directory: string) => Promise<boolean>
        >()
        .mockResolvedValue(true)
      if (remoteFlag !== undefined) window.__comfyDesktop2Remote = remoteFlag
      window.__comfyDesktop2 = { downloadModel: desktopDownloadModel }

      downloadModel(
        {
          name: 'model.safetensors',
          url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
          directory: 'checkpoints',
        },
        { checkpoints: ['/models/checkpoints'] },
      )

      expect(desktopDownloadModel).toHaveBeenCalledTimes(expectedDesktopCalls)
      expect(anchorClick).toHaveBeenCalledTimes(expectedBrowserCalls)
      expect(mockStartDownload).not.toHaveBeenCalled()
    },
  )

  it('logs Desktop2 bridge failures without falling back to browser download', async () => {
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    const bridgeError = new Error('bridge failed')
    const desktopDownloadModel = vi
      .fn<
        (url: string, filename: string, directory: string) => Promise<boolean>
      >()
      .mockRejectedValue(bridgeError)
    window.__comfyDesktop2 = {
      isRemote: () => false,
      downloadModel: desktopDownloadModel,
    }

    downloadModel(
      {
        name: 'model.safetensors',
        url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
        directory: 'checkpoints',
      },
      { checkpoints: ['/models/checkpoints'] },
    )

    await vi.waitFor(() => {
      expect(reportError).toHaveBeenCalledWith(bridgeError, {
        surface: 'platform',
        errorType: 'error_starting_model_download',
        tags: { host: 'desktop2' },
      })
    })
    expect(anchorClick).not.toHaveBeenCalled()
    expect(mockStartDownload).not.toHaveBeenCalled()
  })

  it('logs synchronous Desktop2 bridge failures without crashing', async () => {
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    const bridgeError = new Error('bridge failed before returning a promise')
    const desktopDownloadModel = vi
      .fn<
        (url: string, filename: string, directory: string) => Promise<boolean>
      >()
      .mockImplementation(() => {
        throw bridgeError
      })
    window.__comfyDesktop2 = {
      isRemote: () => false,
      downloadModel: desktopDownloadModel,
    }

    downloadModel(
      {
        name: 'model.safetensors',
        url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
        directory: 'checkpoints',
      },
      { checkpoints: ['/models/checkpoints'] },
    )

    await vi.waitFor(() => {
      expect(reportError).toHaveBeenCalledWith(bridgeError, {
        surface: 'platform',
        errorType: 'error_starting_model_download',
        tags: { host: 'desktop2' },
      })
    })
    expect(anchorClick).not.toHaveBeenCalled()
    expect(mockStartDownload).not.toHaveBeenCalled()
  })

  it('keeps remote Desktop2 sessions on the browser fallback', () => {
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    const desktopDownloadModel = vi
      .fn<
        (url: string, filename: string, directory: string) => Promise<boolean>
      >()
      .mockResolvedValue(true)
    window.__comfyDesktop2 = {
      isRemote: () => true,
      downloadModel: desktopDownloadModel,
    }

    downloadModel(
      {
        name: 'model.safetensors',
        url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
        directory: 'checkpoints',
      },
      { checkpoints: ['/models/checkpoints'] },
    )

    expect(desktopDownloadModel).not.toHaveBeenCalled()
    expect(anchorClick).toHaveBeenCalledTimes(1)
  })

  it('opens the model library sidebar before starting a desktop download', () => {
    mockIsDesktop.value = true

    downloadModel(
      {
        name: 'model.safetensors',
        url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
        directory: 'checkpoints',
      },
      { checkpoints: ['/models/checkpoints'] },
    )

    expect(useSidebarTabStore().activeSidebarTabId).toBe('model-library')
    expect(mockStartDownload).toHaveBeenCalledWith({
      url: 'https://huggingface.co/org/model/resolve/main/model.safetensors',
      savePath: '/models/checkpoints',
      filename: 'model.safetensors',
    })
  })

  it('handles rejected legacy Electron downloads without surfacing the rejection', async () => {
    mockIsDesktop.value = true
    const rejection = new Error('Electron download rejected')
    mockStartDownload.mockRejectedValueOnce(rejection)

    const result = downloadModel(downloadableModel(), {
      checkpoints: ['/models/checkpoints'],
    })

    expect(result).toBeUndefined()
    await vi.waitFor(() => {
      expect(reportError).toHaveBeenCalledWith(rejection, {
        surface: 'platform',
        errorType: 'error_starting_model_download',
        tags: { host: 'electron' },
      })
    })
  })

  it('handles synchronous legacy Electron dispatch failures', () => {
    mockIsDesktop.value = true
    const failure = new Error('Electron dispatch failed')
    mockStartDownload.mockImplementationOnce(() => {
      throw failure
    })

    expect(() =>
      downloadModel(downloadableModel(), {
        checkpoints: ['/models/checkpoints'],
      }),
    ).not.toThrow()
    expect(reportError).toHaveBeenCalledWith(failure, {
      surface: 'platform',
      errorType: 'error_starting_model_download',
      tags: { host: 'electron' },
    })
  })
})
