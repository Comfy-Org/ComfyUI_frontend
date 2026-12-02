import { render, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { createI18n } from 'vue-i18n'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useToast } from '@/components/ui/toast/toastStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'

import ModelImportProgressDialog from './ModelImportProgressDialog.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages }
})

function renderDialog() {
  const store = useAssetDownloadStore()
  store.trackDownload('task-123', 'checkpoints', 'model.safetensors')
  render(ModelImportProgressDialog, {
    global: { plugins: [i18n] }
  })
  return store
}

describe('ModelImportProgressDialog cancellation', () => {
  it('forwards the task ID and disables its cancel action while pending', async () => {
    const user = userEvent.setup()
    const store = renderDialog()
    vi.spyOn(store, 'cancelDownload').mockImplementation((taskId) => {
      store.cancellingTaskIds.add(taskId)
      return new Promise<never>(() => {})
    })

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const cancelButton = screen.getByRole('button', {
      name: 'Cancel Download'
    })
    await user.click(cancelButton)

    expect(store.cancelDownload).toHaveBeenCalledWith('task-123')
    expect(cancelButton).toBeDisabled()
  })

  it('reports cancellation failures and shows the error toast', async () => {
    const user = userEvent.setup()
    const store = renderDialog()
    const error = new Error('Cancellation unavailable')
    vi.spyOn(store, 'cancelDownload').mockResolvedValue({ ok: false, error })

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    await user.click(screen.getByRole('button', { name: 'Cancel Download' }))

    await waitFor(() => {
      expect(reportError).toHaveBeenCalledWith(error, {
        surface: 'assets',
        errorType: 'asset_download_cancellation_failure',
        logToConsole: false
      })
      expect(useToast().error).toHaveBeenCalledWith('Error', {
        description: 'Cancellation unavailable'
      })
    })
  })

  it('allows a provisional cancellation to be dismissed', async () => {
    const user = userEvent.setup()
    const store = renderDialog()

    store.downloadList[0].status = 'cancellation_pending'
    await nextTick()

    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(store.hasDownloads).toBe(false))
  })

  it('restores the close control once a cancellation settles', async () => {
    const store = renderDialog()

    store.downloadList[0].status = 'cancellation_pending'
    await nextTick()
    expect(screen.getByRole('button', { name: 'Close' })).toBeVisible()

    // The store bounds how long a cancellation stays provisional, so the
    // dialog cannot be pinned open without a close control until a reload.
    store.downloadList[0].status = 'cancelled'
    await nextTick()

    expect(screen.getByRole('button', { name: 'Close' })).toBeVisible()
  })

  it('dismisses a settled cancellation', async () => {
    const user = userEvent.setup()
    const store = renderDialog()

    store.downloadList[0].status = 'cancelled'
    await nextTick()

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(store.hasDownloads).toBe(false)
  })

  it('dismisses a failed download while reconciliation continues', async () => {
    const user = userEvent.setup()
    const store = renderDialog()

    store.downloadList[0].status = 'failed'
    await nextTick()

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(store.hasDownloads).toBe(false)
  })
})

it('renders only while a download is tracked', async () => {
  render(ModelImportProgressDialog, { global: { plugins: [i18n] } })
  expect(screen.queryByRole('button', { name: 'Expand' })).toBeNull()

  useAssetDownloadStore().trackDownload(
    'task-123',
    'checkpoints',
    'model.safetensors'
  )
  await nextTick()

  expect(screen.getByRole('button', { name: 'Expand' })).toBeVisible()
})

describe('ModelImportProgressDialog announcements', () => {
  it.for([
    { status: 'running', announcement: 'Importing Models' },
    { status: 'failed', announcement: '1 download failed' },
    { status: 'completed', announcement: 'All downloads completed' },
    { status: 'cancelled', announcement: 'Cancelled' }
  ] as const)(
    'announces "$announcement" when the import is $status',
    async ({ status, announcement }) => {
      const store = renderDialog()

      store.downloadList[0].status = status
      await nextTick()

      expect(
        screen.getByText(announcement, { selector: '[role="status"]' })
      ).toBeInTheDocument()
    }
  )
})

describe('ModelImportProgressDialog after a file upload', () => {
  function renderWith(
    downloads: Array<{ taskId: string; name: string; upload: boolean }>
  ) {
    const store = useAssetDownloadStore()
    for (const { taskId, name, upload } of downloads) {
      store.trackDownload(
        taskId,
        'loras',
        name,
        upload ? { source: 'upload' } : undefined
      )
    }
    render(ModelImportProgressDialog, { global: { plugins: [i18n] } })
    for (const download of store.downloadList) download.status = 'completed'
    return nextTick()
  }

  function announced(text: string) {
    return screen.getByText(text, { selector: '[role="status"]' })
  }

  it('names the uploaded file and says it is in the library', async () => {
    await renderWith([
      { taskId: 'task-1', name: 'my_style_v2.safetensors', upload: true }
    ])

    expect(
      announced('my_style_v2.safetensors is in your library')
    ).toBeInTheDocument()
  })

  it('counts several uploaded files', async () => {
    await renderWith([
      { taskId: 'task-1', name: 'my_style_v2.safetensors', upload: true },
      { taskId: 'task-2', name: 'portrait.safetensors', upload: true }
    ])

    expect(announced('2 models are in your library')).toBeInTheDocument()
  })

  it('keeps the link import wording when a link import is in the list', async () => {
    await renderWith([
      { taskId: 'task-1', name: 'my_style_v2.safetensors', upload: true },
      { taskId: 'task-2', name: 'model.safetensors', upload: false }
    ])

    expect(announced('All downloads completed')).toBeInTheDocument()
  })
})

describe('ModelImportProgressDialog after a build adds models', () => {
  it('says the models are in the build once they are ready', async () => {
    const store = useAssetDownloadStore()
    store.trackBuildModels('r-2', ['a.safetensors', 'b.safetensors'])
    render(ModelImportProgressDialog, { global: { plugins: [i18n] } })
    store.updateBuildModels('r-2', { status: 'completed' })
    await nextTick()

    expect(
      screen.getByText('2 models are in your build', {
        selector: '[role="status"]'
      })
    ).toBeInTheDocument()
  })
})
