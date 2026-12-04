import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import type { App } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { modelFileUploadApi } from '@/platform/assets/services/modelFileUploadApi'
import type { ModelFileUploadResult } from '@/platform/assets/services/modelFileUploadApi'
import type { AssetDownloadWsMessage } from '@comfyorg/api-client/executionTypes'
import {
  TaskNotFoundError,
  taskService
} from '@/platform/tasks/services/taskService'
import { reportError } from '@comfyorg/telemetry/reportError'
import { api } from '@/scripts/api'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { deploymentModelUploadApi } from '@/platform/workspace/api/deploymentModelUploadApi'
import type {
  DeploymentModelOutcome,
  DeploymentModelUploadResult
} from '@/platform/workspace/api/deploymentModelUploadApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { app as comfyApp } from '@/scripts/app'

import { useUploadModelFile } from '@/platform/assets/composables/useUploadModelFile'
import type { UploadDestination } from '@/platform/assets/composables/useUploadModelFile'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

const TASK_ID = '8c2d4e6f-1a3b-4c5d-9e7f-0a1b2c3d4e5f'
const lora = new File(['0123456789'], 'my_style_v2.safetensors')

type UploadOptions = Parameters<typeof modelFileUploadApi.uploadModelFile>[1]

const mountedApps: App<Element>[] = []

function setup(initialDestination?: UploadDestination) {
  let upload: ReturnType<typeof useUploadModelFile> | undefined
  const app = createApp({
    setup() {
      upload = useUploadModelFile(initialDestination)
      return () => null
    }
  })
  app.use(
    createI18n({ legacy: false, locale: 'en', messages: { en: enMessages } })
  )
  app.mount(document.createElement('div'))
  mountedApps.push(app)
  if (!upload) throw new Error('composable did not run')
  return { upload, app }
}

function pendingUpload() {
  let options: UploadOptions | undefined
  let finish!: (result: ModelFileUploadResult) => void
  vi.spyOn(modelFileUploadApi, 'uploadModelFile').mockImplementation(
    (_file, opts) => {
      options = opts
      return new Promise((resolve) => {
        finish = resolve
      })
    }
  )
  return {
    options: () => {
      if (!options) throw new Error('upload not started')
      return options
    },
    finish: (result: ModelFileUploadResult) => finish(result)
  }
}

function taskUpdate(
  status: AssetDownloadWsMessage['status'],
  error?: string,
  taskId = TASK_ID
) {
  const listener = vi
    .mocked(api.addEventListener)
    .mock.calls.findLast(([type]) => type === 'asset_download')?.[1]
  if (typeof listener !== 'function') throw new Error('no download listener')
  listener(
    new CustomEvent('asset_download', {
      detail: {
        task_id: taskId,
        asset_id: 'asset-1',
        asset_name: lora.name,
        bytes_total: lora.size,
        bytes_downloaded: lora.size,
        progress: 1,
        status,
        error
      }
    })
  )
}

describe('useUploadModelFile', () => {
  beforeEach(() => {
    vi.mocked(reportError).mockImplementation(() => undefined)
    const flags = vi.mocked(useFeatureFlags().flags)
    flags.modelUploadFolders = ['checkpoints', 'loras']
  })

  afterEach(() => {
    for (const app of mountedApps.splice(0)) app.unmount()
  })

  it('refuses a file that is not .safetensors before any upload', () => {
    const { upload } = setup()
    const spy = vi.spyOn(modelFileUploadApi, 'uploadModelFile')

    upload.choose(new File(['x'], 'notes.txt'))

    expect(upload.state.value).toEqual({
      status: 'idle',
      error: 'Only .safetensors files can be uploaded.'
    })
    upload.choose(new File(['x'], 'STYLE.SAFETENSORS'))
    expect(upload.state.value.status).toBe('chosen')
    expect(spy).not.toHaveBeenCalled()
  })

  it('shows bytes sent, then saving, then done once the library task finishes', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    expect(server.options().tags).toEqual(['models', 'loras'])
    server.options().onProgress(4)
    expect(upload.state.value).toMatchObject({
      status: 'uploading',
      file: lora,
      sent: 4
    })

    server.finish({ ok: true, taskId: TASK_ID })
    await expect(result).resolves.toEqual({
      filename: lora.name,
      modelType: 'loras',
      taskId: TASK_ID,
      status: 'processing'
    })
    expect(upload.state.value.status).toBe('saving')

    taskUpdate('completed')
    await nextTick()
    expect(upload.state.value).toEqual({
      status: 'done',
      file: lora,
      modelType: 'loras'
    })
    expect(useAssetDownloadStore().downloadList[0]?.source).toBe('upload')
    expect(useAssetDownloadStore().lastCompletedDownload).toMatchObject({
      taskId: TASK_ID,
      modelType: 'loras'
    })
  })

  it('clears its rate while reconnecting and measures resumed bytes after the wait', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const result = upload.upload()

    clock.mockReturnValue(1000)
    server.options().onProgress(6)
    expect(upload.state.value).toMatchObject({
      status: 'uploading',
      sent: 6,
      bytesPerSecond: 6
    })
    server.options().onReconnecting?.(true)
    expect(upload.state.value).toEqual({
      status: 'reconnecting',
      file: lora,
      sent: 6
    })
    server.options().onProgress(3)
    clock.mockReturnValue(61_000)
    server.options().onReconnecting?.(false)
    clock.mockReturnValue(62_000)
    server.options().onProgress(7)
    expect(upload.state.value).toMatchObject({
      status: 'uploading',
      sent: 7,
      bytesPerSecond: 4
    })
    server.finish({ ok: true, taskId: TASK_ID })
    await result
    expect(upload.state.value.status).toBe('saving')
  })

  it('ignores reconnection updates from an upload canceled by choosing another file', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const result = upload.upload()
    const other = new File(['x'], 'other.safetensors')
    upload.choose(other)
    server.options().onReconnecting?.(true)
    server.finish({ ok: false, reason: 'cancelled' })
    await result
    expect(upload.state.value).toEqual({ status: 'chosen', file: other })
  })

  it('uploads into the folder the person picked', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    upload.modelType.value = 'checkpoints'

    const result = upload.upload()

    expect(server.options().tags).toEqual(['models', 'checkpoints'])
    server.finish({ ok: true, taskId: TASK_ID })
    await expect(result).resolves.toMatchObject({ modelType: 'checkpoints' })
  })

  it('stops the transfer on cancel and says so, without reporting an error', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    upload.cancel()
    expect(server.options().signal.aborted).toBe(true)
    server.finish({ ok: false, reason: 'cancelled' })

    await expect(result).resolves.toBeNull()
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      error: 'Upload canceled.'
    })
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports a failed upload and offers to try again', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({ ok: false, reason: 'failed', cause: 'storage 403' })

    await expect(result).resolves.toBeNull()
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      error: 'Upload failed. Try again.'
    })
    expect(reportError).toHaveBeenCalledWith(
      'storage 403',
      expect.objectContaining({ errorType: 'error_uploading_model_file' })
    )

    const retry = pendingUpload()
    const retried = upload.upload()
    expect(retry.options().tags).toEqual(['models', 'loras'])
    retry.finish({ ok: true, taskId: TASK_ID })
    await expect(retried).resolves.toMatchObject({ taskId: TASK_ID })
  })

  it("shows the server's size limit when the file is too large", async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({
      ok: false,
      reason: 'tooLarge',
      message: 'Files can be up to 2 GB.'
    })

    await result
    expect(upload.state.value).toMatchObject({
      status: 'failed',
      error: 'Files can be up to 2 GB.'
    })
  })

  it('asks for another type when the server cannot store the chosen one', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({ ok: false, reason: 'unsupportedType' })

    await result
    expect(upload.state.value).toMatchObject({
      status: 'failed',
      error: "Cloud can't store this model type yet. Choose another type."
    })
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    ['privateModelsDisabled', "Your plan doesn't include private models."],
    ['planUnavailable', "Couldn't check your plan. Try again."],
    ['unsupportedFile', 'Only .safetensors files can be uploaded.'],
    ['sessionExpired', 'This upload expired. Try again to start a new upload.']
  ] as const)(
    'says what the server refused when it answers %s',
    async ([reason, copy]) => {
      const { upload } = setup()
      const server = pendingUpload()
      upload.choose(lora)

      const result = upload.upload()
      server.finish({ ok: false, reason })

      await result
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: copy
      })
      expect(reportError).not.toHaveBeenCalled()
    }
  )

  it('offers only the folders the server accepts, LoRA first when listed', () => {
    const { upload } = setup()

    upload.choose(lora)

    expect(upload.typeFolders.value).toEqual(['checkpoints', 'loras'])
    expect(upload.modelType.value).toBe('loras')
  })

  it('starts on the first accepted folder when LoRA is not one of them', () => {
    vi.mocked(useFeatureFlags().flags).modelUploadFolders = [
      'checkpoints',
      'vae'
    ]
    const { upload } = setup()

    upload.choose(lora)

    expect(upload.modelType.value).toBe('checkpoints')
  })

  it('starts each newly chosen file on the default type again', () => {
    const { upload } = setup()
    upload.choose(lora)
    upload.modelType.value = 'checkpoints'

    upload.choose(new File(['x'], 'portrait.safetensors'))

    expect(upload.modelType.value).toBe('loras')
  })

  it('is offered exactly while the server lists upload folders', () => {
    const flags = vi.mocked(useFeatureFlags().flags)
    flags.runtimeLibraryModelsEnabled = false
    const { upload } = setup()
    expect(upload.isAvailable.value).toBe(true)

    flags.modelUploadFolders = []
    expect(upload.isAvailable.value).toBe(false)
  })

  it('shows why the library task failed after the bytes arrived', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await result

    taskUpdate('failed', 'This file is not a valid .safetensors file.')
    await nextTick()
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: 'This file is not a valid .safetensors file.'
    })
  })

  it('refreshes the model lists when the library task finishes before the upload call answers', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    taskUpdate('completed')
    server.finish({ ok: true, taskId: TASK_ID })
    await result
    await nextTick()

    expect(upload.state.value).toEqual({
      status: 'done',
      file: lora,
      modelType: 'loras'
    })
    expect(useAssetDownloadStore().lastCompletedDownload).toMatchObject({
      taskId: TASK_ID,
      modelType: 'loras'
    })
  })

  it('stops saving when the server no longer has the library task', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    vi.spyOn(taskService, 'getTask').mockResolvedValue({
      ok: false,
      error: new TaskNotFoundError(TASK_ID)
    })
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await result
    await vi.advanceTimersByTimeAsync(30_000)

    expect(useAssetDownloadStore().downloadList[0]?.status).toBe('failed')
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: enMessages.progressToast.taskUnavailable
    })
  })

  it('says the upload was canceled when the library task is canceled', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await result

    taskUpdate('cancelled')
    await nextTick()
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: 'Upload canceled.'
    })
  })

  it('says the upload was canceled when the cancel is never confirmed, and finishes if the task completes after its row is dismissed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    vi.spyOn(taskService, 'cancelTask').mockResolvedValue({
      ok: true,
      value: 'cancelling'
    })
    vi.spyOn(taskService, 'getTask').mockResolvedValue({
      ok: true,
      value: {
        id: TASK_ID,
        idempotency_key: 'upload-1',
        task_name: 'task:download_file',
        payload: {},
        status: 'running',
        create_time: new Date().toISOString(),
        update_time: new Date().toISOString()
      }
    })
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await result
    taskUpdate('running')

    const downloads = useAssetDownloadStore()
    await downloads.cancelDownload(TASK_ID)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(downloads.downloadList[0]?.status).toBe('cancellation_unconfirmed')
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: 'Upload canceled.'
    })

    downloads.clearDismissibleDownloads()
    expect(downloads.downloadList).toEqual([])
    taskUpdate('completed')
    await nextTick()
    expect(upload.state.value).toEqual({
      status: 'done',
      file: lora,
      modelType: 'loras'
    })
  })

  it('keeps saving when a different import finishes', async () => {
    const otherImport = '0f9e8d7c-6b5a-4c3d-8e2f-1a0b9c8d7e6f'
    const { upload } = setup()
    taskUpdate('running', undefined, otherImport)
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await result

    taskUpdate('completed', undefined, otherImport)
    await nextTick()
    expect(upload.state.value).toEqual({ status: 'saving', file: lora })
  })

  it('says the earlier upload could not be confirmed stopped, and sends nothing, when its cancel request fails', async () => {
    const refused = new Error('Server returned 500')
    vi.spyOn(taskService, 'cancelTask').mockResolvedValue({
      ok: false,
      error: refused
    })
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const first = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await first
    taskUpdate('failed', 'Storage was busy.')
    await nextTick()

    await expect(upload.upload()).resolves.toBeNull()

    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: enMessages.assetBrowser.fileUpload.notStopped
    })
    expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(
      refused,
      expect.objectContaining({
        errorType: 'asset_download_cancellation_failure'
      })
    )
  })

  it('sends nothing while the failed task is still running after its cancel is refused, and finishes when it completes', async () => {
    vi.spyOn(taskService, 'cancelTask').mockResolvedValue({
      ok: true,
      value: 'not-cancellable'
    })
    vi.spyOn(taskService, 'getTask').mockResolvedValue({
      ok: true,
      value: {
        id: TASK_ID,
        idempotency_key: 'upload-1',
        task_name: 'task:upload_model',
        payload: {},
        status: 'running',
        create_time: new Date().toISOString(),
        update_time: new Date().toISOString()
      }
    })
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const first = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await first
    taskUpdate('failed', 'Storage was busy.')
    await nextTick()

    await expect(upload.upload()).resolves.toBeNull()

    expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledOnce()
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: enMessages.assetBrowser.fileUpload.notStopped
    })
    taskUpdate('completed')
    await nextTick()
    expect(upload.state.value).toEqual({
      status: 'done',
      file: lora,
      modelType: 'loras'
    })
  })

  it('sends the file again when the canceled task was dismissed from the progress list', async () => {
    const cancelTask = vi.spyOn(taskService, 'cancelTask')
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const first = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await first
    taskUpdate('cancelled')
    await nextTick()

    useAssetDownloadStore().clearDismissibleDownloads()
    const retried = upload.upload()

    await vi.waitFor(() =>
      expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledTimes(2)
    )
    expect(cancelTask).not.toHaveBeenCalled()
    expect(upload.state.value).toEqual({
      status: 'uploading',
      file: lora,
      sent: 0
    })
    server.finish({ ok: false, reason: 'cancelled' })
    await expect(retried).resolves.toBeNull()
  })

  it('cancels a failed task that was dismissed from the progress list, and sends again once the cancel is confirmed', async () => {
    const cancelTask = vi
      .spyOn(taskService, 'cancelTask')
      .mockResolvedValue({ ok: true, value: 'cancelling' })
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const first = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await first
    taskUpdate('failed', 'Storage was busy.')
    await nextTick()
    const downloads = useAssetDownloadStore()

    downloads.clearDismissibleDownloads()
    const retried = upload.upload()

    await vi.waitFor(() => expect(cancelTask).toHaveBeenCalledWith(TASK_ID))
    await vi.waitFor(() =>
      expect(downloads.downloadList[0]?.status).toBe('cancellation_pending')
    )
    expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledOnce()
    expect(upload.state.value).toEqual({ status: 'stopping', file: lora })

    taskUpdate('cancelled')
    await vi.waitFor(() =>
      expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledTimes(2)
    )
    expect(upload.state.value).toEqual({
      status: 'uploading',
      file: lora,
      sent: 0
    })
    server.finish({ ok: false, reason: 'cancelled' })
    await expect(retried).resolves.toBeNull()
  })

  it('stops Try again when Cancel is pressed while the earlier task is being canceled, and still finishes if that task completes', async () => {
    let answerCancel!: (answer: 'cancelling') => void
    vi.spyOn(taskService, 'cancelTask').mockImplementation(
      () =>
        new Promise((resolve) => {
          answerCancel = (value) => resolve({ ok: true, value })
        })
    )
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const first = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await first
    taskUpdate('failed', 'Storage was busy.')
    await nextTick()

    const retry = upload.upload()
    await vi.waitFor(() => expect(answerCancel).toBeTypeOf('function'))
    upload.cancel()
    answerCancel('cancelling')

    await expect(retry).resolves.toBeNull()
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: 'Upload canceled.'
    })
    expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledOnce()

    taskUpdate('completed')
    await nextTick()
    expect(upload.state.value).toEqual({
      status: 'done',
      file: lora,
      modelType: 'loras'
    })
  })

  it('stops Try again when Cancel is pressed while waiting for the earlier task to confirm its cancel', async () => {
    vi.spyOn(taskService, 'cancelTask').mockResolvedValue({
      ok: true,
      value: 'cancelling'
    })
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const first = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await first
    taskUpdate('failed', 'Storage was busy.')
    await nextTick()

    const retry = upload.upload()
    await vi.waitFor(() =>
      expect(useAssetDownloadStore().downloadList[0]?.status).toBe(
        'cancellation_pending'
      )
    )
    upload.cancel()

    await expect(retry).resolves.toBeNull()
    expect(upload.state.value).toEqual({
      status: 'failed',
      file: lora,
      taskId: TASK_ID,
      error: 'Upload canceled.'
    })
    expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledOnce()
  })

  it('stops the earlier transfer when another file is chosen', async () => {
    const otherFile = new File(['01234'], 'teammate_style.safetensors')
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    upload.choose(otherFile)
    server.options().onProgress(4)
    server.finish({ ok: true, taskId: TASK_ID })

    await expect(result).resolves.toBeNull()
    expect(server.options().signal.aborted).toBe(true)
    expect(upload.state.value).toEqual({ status: 'chosen', file: otherFile })
  })

  it('stops following the earlier library task when another file is chosen', async () => {
    const otherFile = new File(['01234'], 'teammate_style.safetensors')
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)
    const result = upload.upload()
    server.finish({ ok: true, taskId: TASK_ID })
    await result

    upload.choose(otherFile)
    taskUpdate('completed')
    await nextTick()

    expect(upload.state.value).toEqual({ status: 'chosen', file: otherFile })
  })

  it('ignores an upload that answers after the person went back', async () => {
    const { upload } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    const signal = server.options().signal
    upload.reset()
    server.finish({ ok: true, taskId: TASK_ID })

    await expect(result).resolves.toBeNull()
    expect(signal.aborted).toBe(true)
    expect(upload.state.value).toEqual({ status: 'idle' })
  })

  it('stops the transfer when the dialog closes', async () => {
    const { upload, app } = setup()
    const server = pendingUpload()
    upload.choose(lora)

    const result = upload.upload()
    app.unmount()
    mountedApps.splice(0)

    expect(server.options().signal.aborted).toBe(true)
    server.finish({ ok: false, reason: 'cancelled' })
    await expect(result).resolves.toBeNull()
  })

  describe('with a deployment picked', () => {
    type DeploymentUploadOptions = Parameters<
      typeof deploymentModelUploadApi.uploadModelToDeployment
    >[2]

    beforeEach(() => {
      Object.assign(useDeploymentPickStore(), {
        bootDeployment: {
          deployment_id: 'dep-1',
          release_id: 'release-1',
          status: 'ready',
          can_start: false,
          created_at: '2026-10-01T00:00:00Z'
        }
      })
      Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
      vi.mocked(comfyApp.refreshComboInNodes).mockResolvedValue(true)
      vi.mocked(api.getModelFolders).mockResolvedValue([
        { name: 'loras', folders: [] },
        { name: 'checkpoints', folders: [] }
      ])
    })

    async function setupOnDeployment() {
      const mounted = setup('deployment')
      await vi.waitFor(() =>
        expect(mounted.upload.typeFolders.value).toContain('loras')
      )
      return mounted
    }

    function pendingDeploymentUpload() {
      let options: DeploymentUploadOptions | undefined
      let finish!: (result: DeploymentModelUploadResult) => void
      const spy = vi
        .spyOn(deploymentModelUploadApi, 'uploadModelToDeployment')
        .mockImplementation((_file, _target, opts) => {
          options = opts
          return new Promise((resolve) => {
            finish = resolve
          })
        })
      let settle!: (outcome: DeploymentModelOutcome | undefined) => void
      const wait = vi
        .spyOn(deploymentModelUploadApi, 'waitForDeploymentModel')
        .mockImplementation(
          () =>
            new Promise((resolve) => {
              settle = resolve
            })
        )
      return {
        spy,
        wait,
        options: () => {
          if (!options) throw new Error('upload not started')
          return options
        },
        finish: (result: DeploymentModelUploadResult) => finish(result),
        settle: (outcome: DeploymentModelOutcome | undefined) => settle(outcome)
      }
    }

    it('keeps the workspace library as where the file goes, and uploads there as today', async () => {
      const { upload } = setup()
      const library = pendingUpload()
      const deployment = pendingDeploymentUpload()
      upload.choose(lora)

      expect(upload.canChooseDestination.value).toBe(true)
      expect(upload.destination.value).toBe('library')
      const result = upload.upload()
      library.finish({ ok: true, taskId: TASK_ID })

      await expect(result).resolves.toMatchObject({ taskId: TASK_ID })
      expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledOnce()
      expect(deployment.spy).not.toHaveBeenCalled()
    })

    it('sends nothing to the deployment while the failed library task cannot be confirmed stopped', async () => {
      vi.spyOn(taskService, 'cancelTask').mockResolvedValue({
        ok: false,
        error: new Error('Server returned 500')
      })
      const { upload } = setup()
      const library = pendingUpload()
      const deployment = pendingDeploymentUpload()
      upload.choose(lora)
      const first = upload.upload()
      library.finish({ ok: true, taskId: TASK_ID })
      await first
      taskUpdate('failed', 'Storage was busy.')
      await nextTick()

      upload.destination.value = 'deployment'
      await expect(upload.upload()).resolves.toBeNull()

      expect(deployment.spy).not.toHaveBeenCalled()
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        taskId: TASK_ID,
        error: enMessages.assetBrowser.fileUpload.notStopped
      })
      taskUpdate('completed')
      await nextTick()
      expect(upload.state.value).toEqual({
        status: 'done',
        file: lora,
        modelType: 'loras'
      })
    })

    it('checks the file, shows bytes sent, then adding, then ready on the deployment', async () => {
      const { upload } = await setupOnDeployment()
      const library = vi.spyOn(modelFileUploadApi, 'uploadModelFile')
      const server = pendingDeploymentUpload()
      upload.choose(lora)

      const result = upload.upload()
      expect(upload.state.value).toEqual({ status: 'checking', file: lora })
      expect(server.spy).toHaveBeenCalledWith(
        lora,
        { workspaceId: 'ws-1', deploymentId: 'dep-1' },
        expect.objectContaining({ type: 'loras' })
      )
      server.options().onSending()
      server.options().onProgress(4)
      expect(upload.state.value).toMatchObject({
        status: 'uploading',
        file: lora,
        sent: 4
      })

      server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-1' })
      await expect(result).resolves.toEqual({
        filename: lora.name,
        modelType: 'loras',
        status: 'processing'
      })
      expect(upload.state.value).toEqual({ status: 'adding', file: lora })
      expect(server.wait).toHaveBeenCalledWith(
        { workspaceId: 'ws-1', deploymentId: 'dep-1' },
        'model-1',
        expect.any(AbortSignal)
      )

      server.settle('ready')
      await vi.waitFor(() =>
        expect(upload.state.value).toEqual({
          status: 'done',
          file: lora,
          modelType: 'loras',
          onDeployment: true
        })
      )
      expect(comfyApp.refreshComboInNodes).toHaveBeenCalledOnce()
      expect(library).not.toHaveBeenCalled()
    })

    it.for([{ outcome: 'failed' as const }, { outcome: 'gone' as const }])(
      'says the file was not added when the row ends $outcome',
      async ({ outcome }) => {
        const { upload } = await setupOnDeployment()
        const server = pendingDeploymentUpload()
        upload.choose(lora)

        const result = upload.upload()
        server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-1' })
        await result
        server.settle(outcome)

        await vi.waitFor(() =>
          expect(upload.state.value).toEqual({
            status: 'failed',
            file: lora,
            error:
              'my_style_v2.safetensors was not added to this deployment. Try again to replace it.',
            listedModelId: 'model-1',
            freshUpload: true
          })
        )
        expect(comfyApp.refreshComboInNodes).not.toHaveBeenCalled()
      }
    )

    async function failedOnDeployment() {
      const mounted = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      mounted.upload.choose(lora)
      const first = mounted.upload.upload()
      server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-1' })
      await first
      server.settle('failed')
      await vi.waitFor(() =>
        expect(mounted.upload.state.value.status).toBe('failed')
      )
      return { ...mounted, server }
    }

    it('removes the entry that ended failed, then adds the file again', async () => {
      const { upload, server } = await failedOnDeployment()
      let answerClear!: (cleared: boolean) => void
      const clear = vi
        .spyOn(deploymentModelUploadApi, 'clearDeploymentModel')
        .mockImplementation(
          () =>
            new Promise((resolve) => {
              answerClear = resolve
            })
        )

      const retry = upload.upload()
      expect(upload.state.value).toEqual({ status: 'removing', file: lora })
      expect(clear).toHaveBeenCalledWith(
        { workspaceId: 'ws-1', deploymentId: 'dep-1' },
        'model-1',
        expect.any(AbortSignal)
      )
      expect(server.spy).toHaveBeenCalledOnce()
      answerClear(true)
      await vi.waitFor(() => expect(server.spy).toHaveBeenCalledTimes(2))
      server.finish({ ok: true, modelId: 'model-2', blobId: 'blob-1' })

      await expect(retry).resolves.toMatchObject({ status: 'processing' })
      expect(upload.state.value).toEqual({ status: 'adding', file: lora })
    })

    it('adds nothing again and says the file is still listed when its entry cannot be removed', async () => {
      const { upload, server } = await failedOnDeployment()
      vi.spyOn(
        deploymentModelUploadApi,
        'clearDeploymentModel'
      ).mockResolvedValue(false)

      await expect(upload.upload()).resolves.toBeNull()
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: "Couldn't remove the file. It's still listed on the deployment.",
        listedModelId: 'model-1',
        freshUpload: true
      })
      expect(server.spy).toHaveBeenCalledOnce()
    })

    it('sends the file fresh on Try again after its entry ended failed, instead of reusing the stored bytes', async () => {
      const { upload, server } = await failedOnDeployment()
      vi.spyOn(
        deploymentModelUploadApi,
        'clearDeploymentModel'
      ).mockResolvedValue(true)
      expect(server.options().freshUpload).toBeUndefined()

      const retry = upload.upload()
      await vi.waitFor(() => expect(server.spy).toHaveBeenCalledTimes(2))
      server.finish({ ok: true, modelId: 'model-2', blobId: 'blob-1' })

      await expect(retry).resolves.toMatchObject({ status: 'processing' })
      expect(server.options().freshUpload).toBe(true)
    })

    it('still sends the file fresh on the next Try again after a fresh attempt fails before sending', async () => {
      const { upload, server } = await failedOnDeployment()
      vi.spyOn(
        deploymentModelUploadApi,
        'clearDeploymentModel'
      ).mockResolvedValue(true)

      const retry = upload.upload()
      await vi.waitFor(() => expect(server.spy).toHaveBeenCalledTimes(2))
      expect(server.options().freshUpload).toBe(true)
      server.finish({
        ok: false,
        reason: 'failed',
        cause: new TypeError('Failed to fetch')
      })
      await expect(retry).resolves.toBeNull()
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: 'Upload failed. Try again.',
        freshUpload: true
      })

      const again = upload.upload()
      await vi.waitFor(() => expect(server.spy).toHaveBeenCalledTimes(3))
      server.finish({ ok: true, modelId: 'model-2', blobId: 'blob-1' })

      await expect(again).resolves.toMatchObject({ status: 'processing' })
      expect(server.options().freshUpload).toBe(true)
    })

    it('says the file may still be on the deployment when a cancel kept an entry made from stored bytes, and removes nothing on Try again', async () => {
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      const clear = vi.spyOn(deploymentModelUploadApi, 'clearDeploymentModel')
      upload.choose(lora)

      const result = upload.upload()
      upload.cancel()
      server.finish({ ok: false, reason: 'cancelled', mayBeListed: true })

      await expect(result).resolves.toBeNull()
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error:
          'Upload canceled. The file may still be on the deployment, where you can remove it.'
      })

      void upload.upload()
      await vi.waitFor(() => expect(server.spy).toHaveBeenCalledTimes(2))
      expect(clear).not.toHaveBeenCalled()
    })

    it('says the file is still listed when a canceled upload could not remove its entry', async () => {
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      upload.choose(lora)

      const result = upload.upload()
      upload.cancel()
      server.finish({
        ok: false,
        reason: 'cancelled',
        modelId: 'model-1',
        stillListed: true
      })

      await expect(result).resolves.toBeNull()
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: "Couldn't remove the file. It's still listed on the deployment.",
        listedModelId: 'model-1'
      })
    })

    it('says it is still adding after the wait runs out, and checks again without adding again', async () => {
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      upload.choose(lora)

      const result = upload.upload()
      server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-1' })
      await result
      server.settle(undefined)
      await vi.waitFor(() =>
        expect(upload.state.value).toEqual({
          status: 'stillAdding',
          file: lora,
          modelType: 'loras',
          modelId: 'model-1'
        })
      )

      upload.checkAgain()
      expect(upload.state.value).toEqual({ status: 'adding', file: lora })
      expect(server.wait).toHaveBeenCalledTimes(2)
      expect(server.wait).toHaveBeenLastCalledWith(
        { workspaceId: 'ws-1', deploymentId: 'dep-1' },
        'model-1',
        expect.any(AbortSignal)
      )
      server.settle('ready')

      await vi.waitFor(() =>
        expect(upload.state.value).toMatchObject({ status: 'done' })
      )
      expect(server.spy).toHaveBeenCalledOnce()
    })

    it('offers this deployment, with its own folders, while the library takes no files', async () => {
      vi.mocked(useFeatureFlags().flags).modelUploadFolders = []
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      upload.choose(lora)

      expect(upload.canChooseDestination.value).toBe(true)
      expect(upload.isAvailable.value).toBe(false)
      expect(upload.typeFolders.value).toEqual(['checkpoints', 'loras'])
      void upload.upload()

      expect(server.spy).toHaveBeenCalledWith(
        lora,
        { workspaceId: 'ws-1', deploymentId: 'dep-1' },
        expect.objectContaining({ type: 'loras' })
      )
    })

    it('offers no library upload when adding is not on and the library takes no files', async () => {
      vi.mocked(useFeatureFlags().flags).modelUploadFolders = []
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      upload.choose(lora)

      const result = upload.upload()
      server.finish({ ok: false, reason: 'notOn' })
      await result

      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: "Adding models to a deployment isn't on for this workspace yet."
      })
      expect(upload.destination.value).toBe('deployment')
    })

    it("shows comfy-deploy's sentence when the add is refused", async () => {
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      upload.choose(lora)
      const message = 'This deployment already has a model named my_style_v2.'

      const result = upload.upload()
      server.finish({ ok: false, reason: 'refused', message })

      await expect(result).resolves.toBeNull()
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: message
      })
      expect(upload.destination.value).toBe('deployment')
    })

    it('turns the choice to the workspace library when adding is not on', async () => {
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      upload.choose(lora)

      const result = upload.upload()
      server.finish({ ok: false, reason: 'notOn' })
      await result

      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: "Adding models to a deployment isn't on for this workspace yet.",
        libraryOffered: true
      })
      expect(upload.destination.value).toBe('library')

      const library = pendingUpload()
      const retry = upload.upload()
      library.finish({ ok: true, taskId: TASK_ID })
      await expect(retry).resolves.toMatchObject({ taskId: TASK_ID })
      expect(server.spy).toHaveBeenCalledOnce()
    })

    it('stops the deployment upload on cancel', async () => {
      const { upload } = await setupOnDeployment()
      const server = pendingDeploymentUpload()
      upload.choose(lora)

      const result = upload.upload()
      upload.cancel()
      expect(server.options().signal.aborted).toBe(true)
      server.finish({ ok: false, reason: 'cancelled' })

      await expect(result).resolves.toBeNull()
      expect(upload.state.value).toEqual({
        status: 'failed',
        file: lora,
        error: 'Upload canceled.'
      })
    })

    describe('to the build', () => {
      interface PendingBuildSave {
        resolve: (release: { releaseId: string }) => void
        reject: (error: unknown) => void
      }

      const deploymentWithBuild = {
        deployment_id: 'dep-1',
        release_id: 'release-1',
        build_id: 'build-1',
        status: 'ready',
        can_start: false,
        created_at: '2026-10-01T00:00:00Z'
      }

      beforeEach(() => {
        Object.assign(useDeploymentPickStore(), {
          bootDeployment: deploymentWithBuild
        })
      })

      async function uploadToBuild() {
        const mounted = await setupOnDeployment()
        const server = pendingDeploymentUpload()
        mounted.upload.choose(lora)
        const result = mounted.upload.upload()
        return { ...mounted, server, result }
      }

      it.for([
        { to: 'deployment' as const, buildId: 'build-1', adds: true },
        { to: 'deployment' as const, buildId: undefined, adds: false },
        { to: 'library' as const, buildId: 'build-1', adds: false }
      ])(
        'adds the upload to the build on $to with build $buildId: $adds',
        ({ to, buildId, adds }) => {
          Object.assign(useDeploymentPickStore(), {
            bootDeployment: { ...deploymentWithBuild, build_id: buildId }
          })

          const { upload } = setup(to)

          expect(upload.canAddToBuild.value).toBe(adds)
        }
      )

      it('adds the same upload to the build once the deployment has it, for the deployment picked when Upload was pressed', async () => {
        let answer!: (release: { releaseId: string }) => void
        const addToBuild = vi
          .spyOn(workspaceApi, 'addDeploymentBuildModel')
          .mockReturnValue(
            new Promise((resolve) => {
              answer = resolve
            })
          )
        const { upload, server, result } = await uploadToBuild()
        Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-2' })
        Object.assign(useDeploymentPickStore(), {
          bootDeployment: { ...deploymentWithBuild, deployment_id: 'dep-2' }
        })
        expect(addToBuild).not.toHaveBeenCalled()

        server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })
        await result
        expect(addToBuild).not.toHaveBeenCalled()
        expect(upload.buildAdd.value).toBeUndefined()

        server.settle('ready')
        await vi.waitFor(() =>
          expect(upload.state.value).toMatchObject({ status: 'done' })
        )
        expect(addToBuild).toHaveBeenCalledExactlyOnceWith('ws-1', 'dep-1', {
          blobId: 'blob-9',
          type: 'loras',
          filename: lora.name
        })
        expect(upload.buildAdd.value).toEqual({ status: 'adding' })
        answer({ releaseId: 'release-2' })
        await vi.waitFor(() =>
          expect(upload.buildAdd.value).toEqual({ status: 'added' })
        )
        expect(useToast().toasts).toEqual([])
      })

      it('adds only the fresh upload to the build, once, after the first add ended failed and Try again ended ready', async () => {
        const addToBuild = vi
          .spyOn(workspaceApi, 'addDeploymentBuildModel')
          .mockResolvedValue({ releaseId: 'release-2' })
        vi.spyOn(
          deploymentModelUploadApi,
          'clearDeploymentModel'
        ).mockResolvedValue(true)
        const { upload, server, result } = await uploadToBuild()
        server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-1' })
        await result
        server.settle('failed')
        await vi.waitFor(() =>
          expect(upload.state.value).toMatchObject({ status: 'failed' })
        )

        const retry = upload.upload()
        await vi.waitFor(() => expect(server.spy).toHaveBeenCalledTimes(2))
        server.finish({ ok: true, modelId: 'model-2', blobId: 'blob-2' })
        await retry
        expect(addToBuild).not.toHaveBeenCalled()
        server.settle('ready')

        await vi.waitFor(() =>
          expect(upload.buildAdd.value).toEqual({ status: 'added' })
        )
        expect(addToBuild).toHaveBeenCalledExactlyOnceWith('ws-1', 'dep-1', {
          blobId: 'blob-2',
          type: 'loras',
          filename: lora.name
        })
      })

      it('adds the upload to the build once Check again finds the deployment has it', async () => {
        const addToBuild = vi
          .spyOn(workspaceApi, 'addDeploymentBuildModel')
          .mockResolvedValue({ releaseId: 'release-2' })
        const { upload, server, result } = await uploadToBuild()
        server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })
        await result
        server.settle(undefined)
        await vi.waitFor(() =>
          expect(upload.state.value).toMatchObject({ status: 'stillAdding' })
        )
        expect(addToBuild).not.toHaveBeenCalled()

        upload.checkAgain()
        server.settle('ready')

        await vi.waitFor(() =>
          expect(upload.buildAdd.value).toEqual({ status: 'added' })
        )
        expect(addToBuild).toHaveBeenCalledExactlyOnceWith('ws-1', 'dep-1', {
          blobId: 'blob-9',
          type: 'loras',
          filename: lora.name
        })
      })

      it('tells the person the model was not added to the build when the dialog closes before the deployment has it', async () => {
        const addToBuild = vi.spyOn(workspaceApi, 'addDeploymentBuildModel')
        const { app, server, result } = await uploadToBuild()
        server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })
        await result

        app.unmount()
        mountedApps.splice(0)
        server.settle('ready')
        await vi.waitFor(() =>
          expect(comfyApp.refreshComboInNodes).toHaveBeenCalledOnce()
        )

        expect(addToBuild).not.toHaveBeenCalled()
        expect(useToast().toasts).toMatchObject([
          {
            kind: 'warning',
            title:
              "This model wasn't added to the build, because the deployment hadn't finished adding it.",
            description: lora.name
          }
        ])
      })

      it.for([
        { buildId: 'build-1', warned: 1 },
        { buildId: undefined, warned: 0 }
      ])(
        'warns $warned time(s) when the dialog closes while the file is still sending, with build $buildId',
        async ({ buildId, warned }) => {
          Object.assign(useDeploymentPickStore(), {
            bootDeployment: { ...deploymentWithBuild, build_id: buildId }
          })
          const addToBuild = vi.spyOn(workspaceApi, 'addDeploymentBuildModel')
          const { app, upload } = await setupOnDeployment()
          const server = pendingDeploymentUpload()
          upload.choose(lora)
          const result = upload.upload()
          await vi.waitFor(() => expect(server.spy).toHaveBeenCalledOnce())

          app.unmount()
          mountedApps.splice(0)
          server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })

          await expect(result).resolves.toBeNull()
          expect(server.wait).not.toHaveBeenCalled()
          expect(addToBuild).not.toHaveBeenCalled()
          expect(useToast().toasts).toMatchObject(
            Array.from({ length: warned }, () => ({
              kind: 'warning',
              title:
                "This model wasn't added to the build, because the deployment hadn't finished adding it.",
              description: lora.name
            }))
          )
        }
      )

      it('adds nothing to the build when the deployment has no build', async () => {
        Object.assign(useDeploymentPickStore(), {
          bootDeployment: { ...deploymentWithBuild, build_id: undefined }
        })
        const addToBuild = vi.spyOn(workspaceApi, 'addDeploymentBuildModel')
        const { upload } = await setupOnDeployment()
        const server = pendingDeploymentUpload()
        upload.choose(lora)

        const result = upload.upload()
        server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })
        await result
        server.settle('ready')

        await vi.waitFor(() =>
          expect(upload.state.value).toMatchObject({ status: 'done' })
        )
        expect(addToBuild).not.toHaveBeenCalled()
        expect(upload.buildAdd.value).toBeUndefined()
      })

      it.for([
        {
          answer: 'a taken name',
          error: new WorkspaceApiError(
            'The build already has another loras/my_style_v2.safetensors.',
            409,
            'MODEL_NAME_TAKEN'
          ),
          shown:
            "Couldn't add this model to the build. The build already has another loras/my_style_v2.safetensors.",
          reported: false
        },
        {
          answer: 'an outage',
          error: new WorkspaceApiError('Service unavailable', 503),
          shown: "Couldn't add this model to the build.",
          reported: true
        }
      ])(
        'says the build was not changed after $answer, and still ends ready on the deployment',
        async ({ error, shown, reported }) => {
          vi.spyOn(workspaceApi, 'addDeploymentBuildModel').mockRejectedValue(
            error
          )
          const { upload, server, result } = await uploadToBuild()

          server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })
          await result
          server.settle('ready')

          await vi.waitFor(() =>
            expect(upload.buildAdd.value).toEqual({
              status: 'failed',
              error: shown
            })
          )
          expect(upload.state.value).toEqual({
            status: 'done',
            file: lora,
            modelType: 'loras',
            onDeployment: true
          })
          const reportedErrors = vi
            .mocked(reportError)
            .mock.calls.map(([cause]) => cause)
          expect(reportedErrors.includes(error)).toBe(reported)
        }
      )

      it.for([
        {
          answer: 'a taken name',
          respond: (build: PendingBuildSave) =>
            build.reject(
              new WorkspaceApiError(
                'The build already has another loras/my_style_v2.safetensors.',
                409,
                'MODEL_NAME_TAKEN'
              )
            ),
          toast: {
            kind: 'error',
            title:
              "Couldn't add this model to the build. The build already has another loras/my_style_v2.safetensors."
          },
          reports: 0
        },
        {
          answer: 'an outage',
          respond: (build: PendingBuildSave) =>
            build.reject(new WorkspaceApiError('Service unavailable', 503)),
          toast: {
            kind: 'error',
            title: "Couldn't add this model to the build."
          },
          reports: 1
        },
        {
          answer: 'a new build version',
          respond: (build: PendingBuildSave) =>
            build.resolve({ releaseId: 'release-2' }),
          toast: {
            kind: 'success',
            title: 'The build is getting a new version with this model.'
          },
          reports: 0
        }
      ])(
        'tells the person about $answer in a notice when the dialog closed while the build save was pending',
        async ({ respond, toast, reports }) => {
          let build!: PendingBuildSave
          vi.spyOn(workspaceApi, 'addDeploymentBuildModel').mockImplementation(
            () =>
              new Promise((resolve, reject) => {
                build = { resolve, reject }
              })
          )
          const { app, server, result } = await uploadToBuild()
          server.finish({ ok: true, modelId: 'model-1', blobId: 'blob-9' })
          await result
          server.settle('ready')
          await vi.waitFor(() =>
            expect(workspaceApi.addDeploymentBuildModel).toHaveBeenCalledOnce()
          )

          app.unmount()
          mountedApps.splice(0)
          respond(build)

          await vi.waitFor(() =>
            expect(useToast().toasts).toMatchObject([
              { ...toast, description: lora.name }
            ])
          )
          const buildReports = vi
            .mocked(reportError)
            .mock.calls.filter(
              ([, options]) =>
                options.errorType === 'error_adding_model_to_build'
            )
          expect(buildReports).toHaveLength(reports)
        }
      )
    })
  })

  it('offers no choice of where the file goes with no deployment picked', () => {
    const { upload } = setup('deployment')
    pendingUpload()
    const deployment = vi.spyOn(
      deploymentModelUploadApi,
      'uploadModelToDeployment'
    )
    upload.choose(lora)

    expect(upload.canChooseDestination.value).toBe(false)
    expect(upload.goesToDeployment.value).toBe(false)
    void upload.upload()
    expect(modelFileUploadApi.uploadModelFile).toHaveBeenCalledOnce()
    expect(deployment).not.toHaveBeenCalled()
  })
})
