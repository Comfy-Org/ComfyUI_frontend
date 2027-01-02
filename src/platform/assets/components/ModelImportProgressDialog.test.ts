import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { cleanup, render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { taskService } from '@/platform/tasks/services/taskService'
import { api } from '@/scripts/api'

import ModelImportProgressDialog from './ModelImportProgressDialog.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderDialog() {
  const store = useAssetDownloadStore()
  store.trackDownload('task-123', 'checkpoints', 'model.safetensors')
  render(ModelImportProgressDialog, {
    global: { plugins: [i18n] },
  })
  return store
}

function holdCancellation() {
  let accept!: () => void
  vi.spyOn(taskService, 'cancelTask').mockReturnValue(
    new Promise((resolve) => {
      accept = () => resolve({ ok: true, value: 'cancelling' })
    }),
  )
  return accept
}

describe('ModelImportProgressDialog cancellation', () => {
  it('forwards the task ID once and keeps the pending action in the tab order', async () => {
    const user = userEvent.setup()
    const store = renderDialog()
    const accept = holdCancellation()
    const cancelDownload = vi.spyOn(store, 'cancelDownload')

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const cancelButton = screen.getByRole('button', {
      name: 'Cancel Download',
    })
    await user.click(cancelButton)

    expect(cancelButton).toHaveAttribute('aria-disabled', 'true')
    await user.tab()
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(cancelButton).toHaveFocus()
    await user.keyboard('{Enter}[Space]')
    expect(cancelDownload).toHaveBeenCalledExactlyOnceWith('task-123')

    accept()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Collapse' })).toHaveFocus(),
    )
  })

  it.for([
    { outcome: 'cancelling', rereadStatus: 'running' },
    { outcome: 'missing', rereadStatus: 'running' },
    { outcome: 'not-cancellable', rereadStatus: 'completed' },
  ] as const)(
    'moves focus to Collapse when cancel returns $outcome and the task re-reads as $rereadStatus',
    async ({ outcome, rereadStatus }) => {
      const user = userEvent.setup()
      renderDialog()
      vi.spyOn(taskService, 'cancelTask').mockResolvedValue({
        ok: true,
        value: outcome,
      })
      vi.spyOn(taskService, 'getTask').mockResolvedValue({
        ok: true,
        value: {
          id: 'task-123',
          idempotency_key: 'task-123',
          task_name: 'task:download_file',
          payload: {},
          status: rereadStatus,
          create_time: '2026-01-01T00:00:00Z',
          update_time: '2026-01-01T00:00:00Z',
        },
      })

      await user.click(screen.getByRole('button', { name: 'Expand' }))
      screen.getByRole('button', { name: 'Cancel Download' }).focus()
      await user.keyboard('{Enter}')

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Collapse' })).toHaveFocus(),
      )
    },
  )

  it('leaves focus where the user moved it while cancellation is pending', async () => {
    const user = userEvent.setup()
    renderDialog()
    const accept = holdCancellation()

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    screen.getByRole('button', { name: 'Cancel Download' }).focus()
    await user.keyboard('{Enter}')
    const filterButton = screen.getByRole('button', { name: 'All' })
    filterButton.focus()
    accept()

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cancel Download' }),
      ).toBeNull(),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(filterButton).toHaveFocus()
  })

  it('leaves focus on the page after a click on the toast heading while cancellation is pending', async () => {
    const user = userEvent.setup()
    renderDialog()
    const accept = holdCancellation()

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const cancel = screen.getByRole('button', { name: 'Cancel Download' })
    cancel.focus()
    await user.keyboard('{Enter}')
    expect(cancel).toHaveFocus()
    await user.click(screen.getByRole('heading', { name: 'Importing Models' }))
    expect(document.body).toHaveFocus()

    accept()
    await waitFor(() => expect(cancel).not.toBeInTheDocument())
    await vi.advanceTimersByTimeAsync(0)
    expect(document.body).toHaveFocus()
  })

  it('does not reclaim focus when the next focused control disappears', async () => {
    const user = userEvent.setup()
    const store = renderDialog()
    store.trackDownload('task-456', 'checkpoints', 'other.safetensors')
    const accept = holdCancellation()

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const [cancel, other] = screen.getAllByRole('button', {
      name: 'Cancel Download',
    })
    cancel.focus()
    await user.keyboard('{Enter}')
    other.focus()
    expect(other).toHaveFocus()
    store.downloadList[1].status = 'completed'
    await nextTick()
    expect(document.body).toHaveFocus()

    accept()
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cancel Download' }),
      ).toBeNull(),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(document.body).toHaveFocus()
  })

  it.for(['resolves', 'rejects'] as const)(
    'stops tracking focus on unmount before the cancellation request %s',
    async (outcome) => {
      const user = userEvent.setup()
      const store = renderDialog()
      await user.click(screen.getByRole('button', { name: 'Expand' }))
      const added = vi.spyOn(document, 'addEventListener')
      let settle!: () => void
      const response = new Promise<Response>((resolve, reject) => {
        settle =
          outcome === 'resolves'
            ? () => resolve(new Response(null, { status: 204 }))
            : () => reject(new Error('Network offline'))
      })
      vi.spyOn(api, 'fetchApi').mockReturnValueOnce(response)

      await user.click(screen.getByRole('button', { name: 'Cancel Download' }))
      const listener = added.mock.calls.find(([type]) => type === 'focusin')
      expect(listener).toBeDefined()
      const removed = vi.spyOn(document, 'removeEventListener')
      cleanup()
      expect(store.cancellingTaskIds.has('task-123')).toBe(true)
      expect.soft(removed.mock.calls).toContainEqual(listener)

      const next = document.body.appendChild(document.createElement('button'))
      onTestFinished(() => next.remove())
      next.focus()
      settle()
      await vi.advanceTimersByTimeAsync(0)
      expect(store.cancellingTaskIds.has('task-123')).toBe(false)
      expect(next).toHaveFocus()
    },
  )

  it('leaves focus alone when Cancel is clicked without taking focus', async () => {
    const user = userEvent.setup()
    renderDialog()
    vi.spyOn(taskService, 'cancelTask').mockImplementation(async () => {
      filterButton.blur()
      return { ok: true, value: 'cancelling' }
    })

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const filterButton = screen.getByRole('button', { name: 'All' })
    filterButton.focus()
    const cancelButton = screen.getByRole('button', { name: 'Cancel Download' })
    cancelButton.addEventListener('mousedown', (event) =>
      event.preventDefault(),
    )
    await user.click(cancelButton)

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cancel Download' }),
      ).toBeNull(),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(document.body).toHaveFocus()
  })

  it('returns focus to Collapse when the browser blurred Cancel and cancellation fails', async () => {
    const user = userEvent.setup()
    renderDialog()
    vi.spyOn(taskService, 'cancelTask').mockImplementation(async () => {
      screen.getByRole('button', { name: 'Cancel Download' }).blur()
      return { ok: false, error: new Error('Cancellation unavailable') }
    })

    await user.click(screen.getByRole('button', { name: 'Expand' }))
    screen.getByRole('button', { name: 'Cancel Download' }).focus()
    await user.keyboard('{Enter}')

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Collapse' })).toHaveFocus(),
    )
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
        logToConsole: false,
      })
      expect(useToast().error).toHaveBeenCalledWith('Error', {
        description: 'Cancellation unavailable',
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
    'model.safetensors',
  )
  await nextTick()

  expect(screen.getByRole('button', { name: 'Expand' })).toBeVisible()
})

describe('ModelImportProgressDialog announcements', () => {
  it.for([
    { status: 'running', announcement: 'Importing Models' },
    { status: 'failed', announcement: '1 download failed' },
    { status: 'completed', announcement: 'All downloads completed' },
    { status: 'cancelled', announcement: 'Canceled' },
  ] as const)(
    'announces "$announcement" when the import is $status',
    async ({ status, announcement }) => {
      const store = renderDialog()

      store.downloadList[0].status = status
      await nextTick()

      expect(
        screen.getByText(announcement, { selector: '[role="status"]' }),
      ).toBeInTheDocument()
    },
  )
})

describe('ModelImportProgressDialog after a file upload', () => {
  function renderWith(
    downloads: Array<{ taskId: string; name: string; upload: boolean }>,
  ) {
    const store = useAssetDownloadStore()
    for (const { taskId, name, upload } of downloads) {
      store.trackDownload(
        taskId,
        'loras',
        name,
        upload ? { source: 'upload' } : undefined,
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
      { taskId: 'task-1', name: 'my_style_v2.safetensors', upload: true },
    ])

    expect(
      announced('my_style_v2.safetensors is in your library'),
    ).toBeInTheDocument()
  })

  it('counts several uploaded files', async () => {
    await renderWith([
      { taskId: 'task-1', name: 'my_style_v2.safetensors', upload: true },
      { taskId: 'task-2', name: 'portrait.safetensors', upload: true },
    ])

    expect(announced('2 models are in your library')).toBeInTheDocument()
  })

  it('keeps the link import wording when a link import is in the list', async () => {
    await renderWith([
      { taskId: 'task-1', name: 'my_style_v2.safetensors', upload: true },
      { taskId: 'task-2', name: 'model.safetensors', upload: false },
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
        selector: '[role="status"]',
      }),
    ).toBeInTheDocument()
  })
})
