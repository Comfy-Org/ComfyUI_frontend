import type { AssetInfo, HubWorkflowDetail } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useWorkflowShareService } from '@/platform/workflow/sharing/services/workflowShareService'
import { api } from '@/scripts/api'

const mockApp = vi.hoisted(() => ({
  rootGraph: {} as object | null,
  get isGraphReady() {
    return this.rootGraph !== null
  },
  graphToPrompt: vi.fn(),
}))

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: mockApp,
}))

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'))

beforeEach(() => {
  vi.spyOn(useAssetsStore().inputAssets, 'invalidate').mockResolvedValue(
    undefined,
  )
})

describe(useWorkflowShareService, () => {
  const mockShareableAssets: AssetInfo[] = [
    {
      id: 'asset-1',
      name: 'asset.png',
      storage_url: '',
      preview_url: '',
      model: false,
      public: false,
      in_library: false,
    },
    {
      id: 'model-1',
      name: 'model.safetensors',
      storage_url: '',
      preview_url: '',
      model: true,
      public: false,
      in_library: false,
    },
  ]

  function mockJsonResponse(payload: unknown, ok = true, status = 200) {
    return {
      ok,
      status,
      json: async () => payload,
    } as Response
  }

  beforeEach(() => {
    mockApp.rootGraph = {}
  })

  it('returns unpublished status for unknown workflow', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        workflow_id: 'wf-0',
        publish_time: null,
        share_id: null,
        listed: false,
      }),
    )

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('unknown-id')

    expect(status.isPublished).toBe(false)
    expect(status.shareId).toBeNull()
    expect(status.shareUrl).toBeNull()
    expect(status.publishedAt).toBeNull()
  })

  it('publishes a workflow and returns a share URL', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        workflow_id: 'test-workflow',
        share_id: 'abc123',
        publish_time: '2026-02-23T00:00:00Z',
        listed: false,
        assets: [],
      }),
    )

    const service = useWorkflowShareService()

    const result = await service.publishWorkflow(
      'test-workflow',
      mockShareableAssets,
    )

    expect(result).toEqual({
      ok: true,
      shareId: 'abc123',
      shareUrl: `${window.location.origin}/?share=abc123`,
      publishedAt: expect.any(Date),
    })
    expect(api.fetchApi).toHaveBeenCalledWith(
      '/userdata/test-workflow/publish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_ids: ['asset-1', 'model-1'],
        }),
      },
    )
  })

  it('preserves app subpath when normalizing published share URLs', async () => {
    window.history.replaceState({}, '', '/comfy/subpath/?foo=bar#section')
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        workflow_id: 'test-workflow',
        share_id: 'subpath-id',
        publish_time: '2026-02-23T00:00:00Z',
        listed: false,
        assets: [],
      }),
    )

    const service = useWorkflowShareService()
    const result = await service.publishWorkflow(
      'test-workflow',
      mockShareableAssets,
    )

    expect(result).toEqual({
      ok: true,
      shareId: 'subpath-id',
      shareUrl: `${window.location.origin}/comfy/subpath/?share=subpath-id`,
      publishedAt: new Date('2026-02-23T00:00:00Z'),
    })
  })

  it('returns project_content_not_publishable refusal as data when publishing from a project', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse(
        {
          code: 'project_content_not_publishable',
          message: 'Project content cannot be published',
        },
        false,
        403,
      ),
    )

    const service = useWorkflowShareService()

    await expect(
      service.publishWorkflow('test-workflow', mockShareableAssets),
    ).resolves.toEqual({
      ok: false,
      reason: 'project_content_not_publishable',
      message:
        'Content in a project cannot be published. Switch to the default project to publish.',
    })
  })

  it.for(['NO_VERSION', 'NOT_FOUND'])(
    'reports and explains how to recover when publishing fails with %s',
    async (code) => {
      vi.mocked(api.fetchApi).mockResolvedValue(
        mockJsonResponse({ code, message: 'Backend wording' }, false, 400),
      )

      await expect(
        useWorkflowShareService().publishWorkflow(
          'test-workflow',
          mockShareableAssets,
        ),
      ).resolves.toEqual({
        ok: false,
        reason: 'no_saved_version',
        message:
          'This workflow has no saved version. Use Save As to save it under a new name, then try again.',
      })
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        new Error('Backend wording'),
        expect.objectContaining({
          errorType: 'error_publishing_workflow_no_saved_version',
          tags: { code },
        }),
      )
    },
  )

  it('rejects with the server message when the publish error has no mapping', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse(
        { code: 'INVALID_ASSETS', message: 'Asset asset-1 was not found' },
        false,
        400,
      ),
    )

    await expect(
      useWorkflowShareService().publishWorkflow(
        'test-workflow',
        mockShareableAssets,
      ),
    ).rejects.toThrow('Asset asset-1 was not found')
  })

  it('reports published status after publishing', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        workflow_id: 'wf-1',
        share_id: 'wf-1',
        publish_time: '2026-02-23T00:00:00Z',
        listed: false,
        assets: [],
      }),
    )

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-1')

    expect(status.isPublished).toBe(true)
    expect(status.shareId).toBe('wf-1')
    expect(status.shareUrl).toBe(`${window.location.origin}/?share=wf-1`)
    expect(status.publishedAt).toBeInstanceOf(Date)
  })

  it('includes prefill data from hub workflow details', async () => {
    vi.mocked(api.fetchApi).mockImplementation(async (path: string) => {
      if (path === '/userdata/wf-prefill/publish') {
        return mockJsonResponse({
          workflow_id: 'wf-prefill',
          share_id: 'wf-prefill',
          publish_time: '2026-02-23T00:00:00Z',
          listed: true,
        })
      }

      if (path === '/hub/workflows/wf-prefill') {
        const detail = {
          share_id: 'wf-prefill',
          workflow_id: 'wf-prefill',
          name: 'Published title',
          status: 'approved',
          description: 'A cool workflow',
          is_app: false,
          tags: [
            { name: 'art', display_name: 'Art' },
            { name: 'upscale', display_name: 'Upscale' },
          ],
          models: [{ name: 'sdxl', display_name: 'SDXL' }],
          custom_nodes: [{ name: 'impact-pack', display_name: 'Impact Pack' }],
          thumbnail_type: 'image_comparison',
          sample_image_urls: ['https://example.com/img1.png'],
          tutorial_url: 'https://youtube.com/abc',
          metadata: { extra: 'value' },
          workflow_json: {},
          assets: [],
          profile: { username: 'builder' },
        } satisfies HubWorkflowDetail

        return mockJsonResponse(detail)
      }

      return mockJsonResponse({}, false, 404)
    })

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-prefill')

    expect(status.isPublished).toBe(true)
    expect(status.prefill).toEqual({
      name: 'Published title',
      description: 'A cool workflow',
      tags: ['Art', 'Upscale'],
      models: ['sdxl'],
      customNodes: ['impact-pack'],
      thumbnailType: 'imageComparison',
      sampleImageUrls: ['https://example.com/img1.png'],
      tutorialUrl: 'https://youtube.com/abc',
      metadata: { extra: 'value' },
    })
    expect(api.fetchApi).toHaveBeenNthCalledWith(2, '/hub/workflows/wf-prefill')
  })

  it('omits empty metadata from prefill', async () => {
    vi.mocked(api.fetchApi).mockImplementation(async (path: string) => {
      if (path === '/userdata/wf-empty-meta/publish') {
        return mockJsonResponse({
          workflow_id: 'wf-empty-meta',
          share_id: 'wf-empty-meta',
          publish_time: '2026-02-23T00:00:00Z',
          listed: true,
        })
      }

      if (path === '/hub/workflows/wf-empty-meta') {
        const detail = {
          share_id: 'wf-empty-meta',
          workflow_id: 'wf-empty-meta',
          name: 'Title only',
          status: 'approved',
          is_app: false,
          metadata: {},
          workflow_json: {},
          assets: [],
          profile: { username: 'builder' },
        } satisfies HubWorkflowDetail

        return mockJsonResponse(detail)
      }

      return mockJsonResponse({}, false, 404)
    })

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-empty-meta')

    expect(status.prefill?.name).toBe('Title only')
    expect(status.prefill?.metadata).toBeUndefined()
  })

  it('rejects hub workflow details that violate the generated contract', async () => {
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(
        mockJsonResponse({
          workflow_id: 'wf-invalid',
          share_id: 'wf-invalid',
          publish_time: '2026-02-23T00:00:00Z',
          listed: true,
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          name: 'Incomplete response',
        }),
      )

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-invalid')

    expect(status.isPublished).toBe(true)
    expect(status.prefill).toBeNull()
  })

  it('returns null prefill when hub workflow details are unavailable', async () => {
    vi.mocked(api.fetchApi).mockImplementation(async (path: string) => {
      if (path === '/userdata/wf-no-meta/publish') {
        return mockJsonResponse({
          workflow_id: 'wf-no-meta',
          share_id: 'wf-no-meta',
          publish_time: '2026-02-23T00:00:00Z',
          listed: true,
        })
      }

      return mockJsonResponse({}, false, 500)
    })

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-no-meta')

    expect(status.isPublished).toBe(true)
    expect(status.prefill).toBeNull()
  })

  it('does not fetch hub workflow details when publish record is unlisted', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        workflow_id: 'wf-unlisted',
        share_id: 'wf-unlisted',
        publish_time: '2026-02-23T00:00:00Z',
        listed: false,
      }),
    )

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-unlisted')

    expect(status.isPublished).toBe(true)
    expect(status.prefill).toBeNull()
    expect(api.fetchApi).toHaveBeenCalledTimes(1)
    expect(api.fetchApi).toHaveBeenCalledWith('/userdata/wf-unlisted/publish')
  })

  it('preserves app subpath when normalizing publish status share URLs', async () => {
    window.history.replaceState({}, '', '/comfy/subpath/')
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        workflow_id: 'wf-subpath',
        share_id: 'wf-subpath',
        publish_time: '2026-02-23T00:00:00Z',
        listed: false,
        assets: [],
      }),
    )

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-subpath')

    expect(status.shareUrl).toBe(
      `${window.location.origin}/comfy/subpath/?share=wf-subpath`,
    )
  })

  it('returns unpublished when publish record has no share id', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        workflow_id: 'wf-2',
        share_id: null,
        publish_time: '2026-02-23T00:00:00Z',
        listed: false,
      }),
    )

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-2')

    expect(status.isPublished).toBe(false)
    expect(status.shareId).toBeNull()
  })

  it('fetches and maps shared workflow payload', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        share_id: 'share-123',
        workflow_id: 'wf-123',
        name: 'Test Workflow',
        listed: true,
        publish_time: '2026-02-23T00:00:00Z',
        workflow_json: { nodes: [] },
        assets: [
          {
            id: 'asset-1',
            name: 'asset.png',
            preview_url: 'https://example.com/a.jpg',
            storage_url: 'storage/a',
            model: false,
            public: false,
            in_library: false,
          },
        ],
      }),
    )

    const service = useWorkflowShareService()
    const shared = await service.getSharedWorkflow('share-123')

    expect(api.fetchApi).toHaveBeenCalledWith('/workflows/published/share-123')
    expect(shared).toEqual({
      shareId: 'share-123',
      workflowId: 'wf-123',
      name: 'Test Workflow',
      listed: true,
      publishedAt: new Date('2026-02-23T00:00:00Z'),
      workflowJson: { nodes: [] },
      assets: [
        {
          id: 'asset-1',
          name: 'asset.png',
          preview_url: 'https://example.com/a.jpg',
          storage_url: 'storage/a',
          model: false,
          public: false,
          in_library: false,
        },
      ],
    })
  })

  it('throws when shared workflow request fails', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(mockJsonResponse({}, false, 404))

    const service = useWorkflowShareService()

    await expect(service.getSharedWorkflow('missing')).rejects.toThrow(
      'Failed to load shared workflow: 404',
    )
  })

  it.for([
    {
      case: 'an interrupted body read as a network error',
      failure: new TypeError('network error'),
      expected: { name: 'SharedWorkflowLoadError', status: null },
    },
    {
      case: 'an aborted body read as a network error',
      failure: new DOMException('aborted', 'AbortError'),
      expected: { name: 'SharedWorkflowLoadError', status: null },
    },
    {
      case: 'a non-JSON body as an invalid response',
      failure: new SyntaxError('Unexpected token <'),
      expected: {
        name: 'Error',
        message: 'Failed to load shared workflow: invalid response',
      },
    },
  ])('classifies $case', async ({ failure, expected }) => {
    const response = new Response(null, { status: 200 })
    vi.spyOn(response, 'json').mockRejectedValue(failure)
    vi.mocked(api.fetchApi).mockResolvedValue(response)

    const service = useWorkflowShareService()

    await expect(service.getSharedWorkflow('share-123')).rejects.toMatchObject(
      expected,
    )
  })

  it('imports published assets via POST /assets/import with share_id', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(mockJsonResponse({}, true, 200))

    const service = useWorkflowShareService()
    await service.importPublishedAssets(['pa-1', 'pa-2'], 'share-id-1')

    expect(api.fetchApi).toHaveBeenCalledWith('/assets/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        published_asset_ids: ['pa-1', 'pa-2'],
        share_id: 'share-id-1',
      }),
    })
    expect(useAssetsStore().inputAssets.invalidate).toHaveBeenCalledOnce()
  })

  it('omits share_id from the payload when not provided', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(mockJsonResponse({}, true, 200))

    const service = useWorkflowShareService()
    await service.importPublishedAssets(['pa-1'])

    expect(api.fetchApi).toHaveBeenCalledWith('/assets/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ published_asset_ids: ['pa-1'] }),
    })
  })

  it('omits share_id from the payload when shareId is an empty string', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(mockJsonResponse({}, true, 200))

    const service = useWorkflowShareService()
    await service.importPublishedAssets(['pa-1'], '')

    expect(api.fetchApi).toHaveBeenCalledWith('/assets/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ published_asset_ids: ['pa-1'] }),
    })
  })

  it('throws when import request fails', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(mockJsonResponse({}, false, 400))

    const service = useWorkflowShareService()

    await expect(
      service.importPublishedAssets(['bad-id'], 'share-id-1'),
    ).rejects.toThrow('Failed to import assets: 400')
    expect(useAssetsStore().inputAssets.invalidate).not.toHaveBeenCalled()
  })

  it('throws when shared workflow payload is invalid', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({ name: 'Invalid', version: 1 }),
    )

    const service = useWorkflowShareService()

    await expect(service.getSharedWorkflow('invalid')).rejects.toThrow(
      'Failed to load shared workflow: invalid response',
    )
  })

  it('returns raw workflow_json when it does not match ComfyWorkflowJSON schema', async () => {
    const rawWorkflowJson = {
      extra: {
        linearData: {
          inputs: [
            [1, 'prompt'],
            [2, 'seed', 'invalid-third-element'],
          ],
          outputs: [],
        },
      },
    }
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({
        share_id: 'share-raw',
        workflow_id: 'wf-raw',
        name: 'Raw',
        listed: false,
        publish_time: null,
        workflow_json: rawWorkflowJson,
        assets: [],
      }),
    )

    const service = useWorkflowShareService()
    const shared = await service.getSharedWorkflow('share-raw')

    expect(shared.workflowJson).toEqual(rawWorkflowJson)
  })

  it('treats malformed publish-status payload as unpublished', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      mockJsonResponse({ is_published: true }),
    )

    const service = useWorkflowShareService()
    const status = await service.getPublishStatus('wf-4')

    expect(status).toEqual({
      isPublished: false,
      shareId: null,
      shareUrl: null,
      publishedAt: null,
      prefill: null,
    })
  })

  it('returns empty results when no graph exists', async () => {
    mockApp.rootGraph = null

    const service = useWorkflowShareService()
    const result = await service.getShareableAssets()

    expect(result).toEqual([])
    expect(mockApp.graphToPrompt).not.toHaveBeenCalled()
  })

  it('calls backend API with graph prompt output', async () => {
    mockApp.graphToPrompt.mockResolvedValue({ output: { '1': {} } })
    vi.mocked(api.getShareableAssets).mockResolvedValue({ assets: [] })

    const service = useWorkflowShareService()
    await service.getShareableAssets()

    expect(api.getShareableAssets).toHaveBeenCalledWith({ '1': {} })
  })

  it('propagates error when graphToPrompt fails', async () => {
    mockApp.graphToPrompt.mockRejectedValue(new Error('prompt failed'))

    const service = useWorkflowShareService()

    await expect(service.getShareableAssets()).rejects.toThrow('prompt failed')
  })

  it('normalizes backend thumbnail field names', async () => {
    mockApp.graphToPrompt.mockResolvedValue({ output: {} })
    vi.mocked(api.getShareableAssets).mockResolvedValue({
      assets: [
        {
          id: 'asset-server-1',
          name: 'server-asset.png',
          preview_url: 'https://example.com/a.jpg',
          storage_url: 'storage/a',
          model: false,
          public: false,
          in_library: false,
        },
        {
          id: 'model-server-1',
          name: 'server-model.safetensors',
          preview_url: 'https://example.com/m.jpg',
          storage_url: 'storage/m',
          model: true,
          public: false,
          in_library: true,
        },
      ],
    })

    const service = useWorkflowShareService()
    const result = await service.getShareableAssets()

    expect(result).toEqual([
      {
        id: 'asset-server-1',
        name: 'server-asset.png',
        preview_url: 'https://example.com/a.jpg',
        storage_url: 'storage/a',
        model: false,
        public: false,
        in_library: false,
      },
      {
        id: 'model-server-1',
        name: 'server-model.safetensors',
        preview_url: 'https://example.com/m.jpg',
        storage_url: 'storage/m',
        model: true,
        public: false,
        in_library: true,
      },
    ])
  })

  it('returns assets with preview_url intact', async () => {
    mockApp.graphToPrompt.mockResolvedValue({ output: {} })
    vi.mocked(api.getShareableAssets).mockResolvedValue({
      assets: [
        {
          id: 'asset-1',
          name: 'asset.png',
          preview_url: '/view?filename=asset.png',
          storage_url: 'storage/asset',
          model: false,
          public: false,
          in_library: false,
        },
        {
          id: 'model-1',
          name: 'model.safetensors',
          preview_url: '/api/assets/model-thumb',
          storage_url: 'storage/model',
          model: true,
          public: false,
          in_library: false,
        },
      ],
    })

    const service = useWorkflowShareService()
    const result = await service.getShareableAssets()

    expect(result).toEqual([
      {
        id: 'asset-1',
        name: 'asset.png',
        preview_url: '/view?filename=asset.png',
        storage_url: 'storage/asset',
        model: false,
        public: false,
        in_library: false,
      },
      {
        id: 'model-1',
        name: 'model.safetensors',
        preview_url: '/api/assets/model-thumb',
        storage_url: 'storage/model',
        model: true,
        public: false,
        in_library: false,
      },
    ])
  })
})
