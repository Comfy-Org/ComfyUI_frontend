import type { AssetExportWsMessage } from '@comfyorg/api-client/executionTypes'
import type { TaskResponse } from '@comfyorg/api-client/taskSchema'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { assetService } from '@/platform/assets/services/assetService'
import { useAssetExportStore } from '@/platform/assets/stores/assetExportStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

beforeEach(() => {
  api.api_base = '/comfy'
  vi.mocked(api.apiURL).mockImplementation((route) => `/comfy${route}`)
})

vi.mock<unknown>(import('@/platform/assets/services/assetService'), () => ({
  assetService: {
    getExportDownloadUrl: vi.fn().mockResolvedValue({ url: '/export.zip' }),
  },
}))

vi.mock<unknown>(import('@/i18n'), () => ({
  t: (key: string) => key,
}))

/**
 * `taskService` is deliberately real here. Narrowing the shared `/tasks`
 * response's `result` to one task type's shape is exactly the defect these
 * tests pin, so the schema has to be in the path under test.
 */
function createExportTaskResponse(
  overrides: Partial<TaskResponse> = {},
): TaskResponse {
  return {
    id: '1396cc07-bab2-4f12-9b54-741f83f9224c',
    idempotency_key: 'key-export',
    task_name: 'task:export_assets',
    payload: {},
    status: 'completed',
    create_time: new Date().toISOString(),
    update_time: new Date().toISOString(),
    result: {
      export_name: 'bundle.zip',
      assets_total: 3,
      assets_attempted: 3,
      assets_failed: 0,
    },
    ...overrides,
  }
}

function createExportMessage(
  overrides: Partial<AssetExportWsMessage> = {},
): AssetExportWsMessage {
  return {
    task_id: '1396cc07-bab2-4f12-9b54-741f83f9224c',
    export_name: 'bundle.zip',
    assets_total: 3,
    assets_attempted: 1,
    assets_failed: 0,
    bytes_total: 1000,
    bytes_processed: 300,
    progress: 0.3,
    status: 'running',
    ...overrides,
  }
}

function dispatch(msg: AssetExportWsMessage) {
  api.dispatchCustomEvent('asset_export', msg)
}

function dispatchUnknown(msg: unknown) {
  const apiEvents: EventTarget = api
  apiEvents.dispatchEvent(new CustomEvent('asset_export', { detail: msg }))
}

describe('useAssetExportStore polling', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
  })

  it('reconciles an export from a task result of its own shape', async () => {
    const store = useAssetExportStore()
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(createExportTaskResponse()),
    )
    dispatch(createExportMessage())

    await vi.advanceTimersByTimeAsync(10_000)

    expect(store.finishedExports[0]).toMatchObject({
      status: 'completed',
      exportName: 'bundle.zip',
      assetsTotal: 3,
    })
  })

  it('finishes an export the backend reports as cancelled', async () => {
    const store = useAssetExportStore()
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(
        createExportTaskResponse({ status: 'cancelled', result: undefined }),
      ),
    )
    dispatch(createExportMessage())
    expect(store.activeExports).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(10_000)

    // A canceled export has to reach a finished status, or it is polled for
    // the life of the page and `clearFinishedExports` can never remove it.
    expect(store.activeExports).toHaveLength(0)
    expect(store.finishedExports[0].status).toBe('cancelled')

    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.fetchApi).toHaveBeenCalledTimes(1)

    store.clearFinishedExports()
    expect(store.hasExports).toBe(false)
  })

  it('does not revive a cancelled export from a stale progress message', async () => {
    const store = useAssetExportStore()
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(
        createExportTaskResponse({ status: 'cancelled', result: undefined }),
      ),
    )
    dispatch(createExportMessage())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(store.finishedExports[0].status).toBe('cancelled')

    dispatch(createExportMessage({ status: 'running', progress: 0.6 }))

    expect(store.finishedExports[0].status).toBe('cancelled')
    expect(store.activeExports).toHaveLength(0)
  })

  it('settles an existing export that receives an unknown wire status', () => {
    const store = useAssetExportStore()
    dispatch(createExportMessage())

    dispatchUnknown({ ...createExportMessage(), status: 'future-status' })

    expect(store.finishedExports[0]).toMatchObject({
      status: 'failed',
      error: 'Unknown task status: future-status',
    })
  })

  it.for(['completed', 'cancelled'] as const)(
    'preserves a terminal %s export after an unknown wire status',
    (status) => {
      const store = useAssetExportStore()
      store.trackExport('task-1')
      dispatch(
        createExportMessage({
          task_id: 'task-1',
          status,
          progress: status === 'completed' ? 1 : 0.3,
        }),
      )

      dispatchUnknown({
        ...createExportMessage({ task_id: 'task-1' }),
        status: 'future-status',
      })

      expect(store.exportList[0].status).toBe(status)
      expect(store.exportList[0].error).toBeUndefined()
    },
  )

  it('settles an export when its task row has been purged', async () => {
    const store = useAssetExportStore()
    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response(null, { status: 404 }),
    )
    dispatch(createExportMessage())

    await vi.advanceTimersByTimeAsync(10_000)

    expect(store.activeExports).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(store.finishedExports[0]).toMatchObject({
      status: 'failed',
      error: 'progressToast.taskUnavailable',
    })
  })

  it('requires consecutive task-not-found responses before settling', async () => {
    const store = useAssetExportStore()
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 404 }))
    dispatch(createExportMessage())

    await vi.advanceTimersByTimeAsync(30_000)

    expect(store.activeExports).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(store.finishedExports[0].status).toBe('failed')
    expect(api.fetchApi).toHaveBeenCalledTimes(4)
  })

  it('recovers a completed export after its task was unavailable', async () => {
    const store = useAssetExportStore()
    const taskId = 'task-123'

    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response(null, { status: 404 }),
    )
    store.trackExport(taskId)

    await vi.advanceTimersByTimeAsync(45_000)

    expect(store.activeExports).toHaveLength(0)
    expect(store.finishedExports[0].status).toBe('failed')
    expect(api.fetchApi).toHaveBeenCalledTimes(2)

    dispatch(
      createExportMessage({
        task_id: taskId,
        export_name: 'late.zip',
        assets_total: 1,
        assets_attempted: 1,
        bytes_total: 100,
        bytes_processed: 100,
        progress: 1,
        status: 'completed',
      }),
    )

    expect(store.finishedExports[0].status).toBe('completed')
  })

  it('accepts completion after a transient missing-task response', async () => {
    const store = useAssetExportStore()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.spyOn(assetService, 'getExportDownloadUrl').mockResolvedValue({
      url: 'https://example.com/export.zip',
    })
    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response(null, { status: 404 }),
    )
    dispatch(createExportMessage())

    await vi.advanceTimersByTimeAsync(10_000)
    dispatch(createExportMessage({ status: 'completed', progress: 1 }))

    expect(store.finishedExports[0].status).toBe('completed')
  })

  it('keeps completion terminal when fetching the download URL fails', async () => {
    const store = useAssetExportStore()
    vi.mocked(assetService.getExportDownloadUrl).mockRejectedValueOnce(
      new Error('signed URL failed'),
    )
    dispatch(createExportMessage({ status: 'completed', progress: 1 }))
    await vi.advanceTimersByTimeAsync(0)

    dispatch(createExportMessage({ status: 'running', progress: 0.5 }))

    expect(store.finishedExports[0]).toMatchObject({
      status: 'completed',
      downloadError: 'signed URL failed',
    })
    expect(store.activeExports).toHaveLength(0)
  })

  it('does not restore a dismissed export when an in-flight poll finishes', async () => {
    const store = useAssetExportStore()
    let releaseResponse!: () => void
    const responseReady = new Promise<void>((resolve) => {
      releaseResponse = resolve
    })
    vi.mocked(api.fetchApi).mockImplementation(async () => {
      await responseReady
      return Response.json(createExportTaskResponse())
    })

    dispatch(createExportMessage())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(api.fetchApi).toHaveBeenCalled()

    // The export completes and the user dismisses the toast while the poll
    // started above is still in flight.
    dispatch(createExportMessage({ status: 'completed', progress: 1 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(assetService.getExportDownloadUrl).toHaveBeenCalledTimes(1)
    store.clearFinishedExports()
    expect(store.hasExports).toBe(false)

    releaseResponse()
    await vi.advanceTimersByTimeAsync(0)

    // Without an identity guard the resolved poll re-inserts the export with
    // `downloadTriggered` false and downloads the archive a second time.
    expect(store.hasExports).toBe(false)
    expect(assetService.getExportDownloadUrl).toHaveBeenCalledTimes(1)
  })

  it('does not overlap slow polling requests for one export', async () => {
    useAssetExportStore()
    let releaseResponse!: () => void
    const responseReady = new Promise<void>((resolve) => {
      releaseResponse = resolve
    })
    vi.mocked(api.fetchApi).mockImplementation(async () => {
      await responseReady
      return Response.json(
        createExportTaskResponse({ status: 'running', result: undefined }),
      )
    })
    dispatch(createExportMessage())

    await vi.advanceTimersByTimeAsync(30_000)

    expect(api.fetchApi).toHaveBeenCalledTimes(1)

    releaseResponse()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(api.fetchApi).toHaveBeenCalledTimes(2)
  })
})

describe('assetExportStore triggerDownload', () => {
  function observeDownloads() {
    const attachedFrames: HTMLIFrameElement[] = []
    const append = document.body.appendChild.bind(document.body)
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      if (!(node instanceof HTMLIFrameElement)) return append(node)
      attachedFrames.push(node)
      return node
    })
    const linkClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    return {
      downloads: () => attachedFrames.map((frame) => frame.src),
      linkClick,
    }
  }

  it('downloads a finished export without opening a tab the browser can block', async () => {
    const url = 'https://storage.example.com/exports/e.zip?signature=abc'
    vi.mocked(assetService.getExportDownloadUrl).mockResolvedValue({ url })
    const { downloads, linkClick } = observeDownloads()
    useAssetExportStore().trackExport('task-1')

    dispatch(
      createExportMessage({
        task_id: 'task-1',
        status: 'completed',
        progress: 1,
      }),
    )

    await vi.waitFor(() => expect(downloads()).toEqual([url]))
    expect(linkClick).not.toHaveBeenCalled()
  })

  it.for([
    {
      name: 'a server-relative URL under the API base',
      url: '/api/view?filename=e.zip&type=temp&subfolder=exports',
      expected:
        'http://localhost:3000/comfy/api/view?filename=e.zip&type=temp&subfolder=exports',
    },
    {
      name: 'an absolute signed URL unchanged',
      url: 'https://storage.example.com/exports/e.zip?signature=abc',
      expected: 'https://storage.example.com/exports/e.zip?signature=abc',
    },
    {
      name: 'a document-relative URL under the document base',
      url: 'exports/e.zip',
      expected: new URL('exports/e.zip', document.baseURI).href,
    },
  ])('downloads $name', async ({ url, expected }) => {
    const originalBase = api.api_base
    api.api_base = '/comfy'
    onTestFinished(() => {
      api.api_base = originalBase
    })
    vi.mocked(assetService.getExportDownloadUrl).mockResolvedValue({ url })
    const { downloads } = observeDownloads()
    const store = useAssetExportStore()
    store.trackExport('task-1')
    const [exportJob] = store.exportList
    exportJob.exportName = 'e.zip'

    await store.triggerDownload(exportJob)

    expect(downloads()).toEqual([expected])
  })

  it.for([
    { name: 'a non-HTTP URL', url: 'javascript:alert(1)' },
    {
      name: 'a protocol-relative URL',
      url: '//storage.example.com/exports/e.zip?signature=abc',
    },
    {
      name: 'a backslash-prefixed authority URL',
      url: '\\\\storage.example.com/exports/e.zip?signature=abc',
    },
    {
      name: 'a mixed backslash authority URL',
      url: '\\/storage.example.com/exports/e.zip?signature=abc',
    },
    { name: 'a malformed HTTP URL', url: 'http://' },
    { name: 'a malformed IPv6 URL', url: 'https://[' },
    { name: 'a slash-backslash authority URL', url: '/\\evil.com/x' },
    { name: 'an empty URL', url: '' },
    { name: 'a whitespace-only URL', url: '   ' },
  ])('rejects $name', async ({ url }) => {
    vi.mocked(assetService.getExportDownloadUrl).mockResolvedValue({
      url,
    })
    const { downloads, linkClick } = observeDownloads()
    const store = useAssetExportStore()
    store.trackExport('task-1')
    store.exportList[0].exportName = 'e.zip'

    await store.triggerDownload(store.exportList[0])

    expect(downloads()).toEqual([])
    expect(linkClick).not.toHaveBeenCalled()
    expect(store.exportList[0].downloadError).toBe(
      'exportToast.unsupportedDownloadUrl',
    )
  })
})
