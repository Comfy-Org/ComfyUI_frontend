import type { JobAssetsResult } from '@comfyorg/api-client/jobs/jobTypes'
import type { TaskResponse } from '@comfyorg/api-client/taskSchema'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosResponse } from 'axios'
import { AxiosError } from 'axios'
import { range } from 'es-toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import ExportSelectedHistoryDialog from '@/platform/assets/lineage/ExportSelectedHistoryDialog.vue'
import HistoryExportProgressPanel from '@/platform/assets/lineage/HistoryExportProgressPanel.vue'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/composables/useFeatureFlags'))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {},
})

const TASK_ID = '1396cc07-bab2-4f12-9b54-741f83f9224c'
const OTHER_TASK_ID = '2b7f3a52-6a55-4d0e-9d0c-5b0c5d1f7e11'
const POLL_MS = 2_000
const FAILED = "Couldn't export the history. Try again."
const CANCELED = 'Export canceled. Nothing was downloaded.'

const uuid = (n: number) =>
  `7c1f1c52-3b0e-4c39-9b8e-${String(n).padStart(12, '0')}`

const file = (id: string): AssetItem => ({
  id,
  name: `${id}.png`,
  tags: ['input'],
  created_at: '2026-12-10T12:00:00Z',
  updated_at: '2026-12-10T12:00:00Z',
})

const files = (count: number) => range(count).map((n) => file(uuid(n)))

const completed: Partial<TaskResponse> = {
  status: 'completed',
  result: { export_name: 'trace-1.zip' },
}

function answerPolls(...answers: Partial<TaskResponse>[]) {
  let at = 0
  vi.mocked(api.fetchApi).mockImplementation(async (route, options) => {
    if (options?.method === 'DELETE') return new Response(null, { status: 204 })
    if (route.startsWith('/assets/exports/'))
      return Response.json({ url: 'https://files.test/trace-1.zip' })
    return Response.json({
      id: TASK_ID,
      idempotency_key: 'key',
      task_name: 'task:lineage_trace',
      payload: {},
      create_time: '2026-12-28T00:00:00Z',
      update_time: '2026-12-28T00:00:00Z',
      ...answers[Math.min(at++, answers.length - 1)],
    })
  })
}

function startsTask() {
  return vi
    .spyOn(ingestApiClient, 'post')
    .mockResolvedValue({ data: { task_id: TASK_ID, status: 'created' } })
}

const serverCancels = () =>
  vi
    .mocked(api.fetchApi)
    .mock.calls.filter(([, options]) => options?.method === 'DELETE')
    .map(([route]) => route)

function watchDownloads() {
  const downloads: string[] = []
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(
    (url) => void downloads.push(url),
  )
  return downloads
}

function openDialog(assets: AssetItem[]) {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync })
  render(
    defineComponent({
      components: { ExportSelectedHistoryDialog, HistoryExportProgressPanel },
      setup: () => ({ assets, isOpen: ref(true) }),
      template: `
        <button @click="isOpen = true">Open again</button>
        <ExportSelectedHistoryDialog v-if="isOpen" :assets @close="isOpen = false" />
        <HistoryExportProgressPanel />
      `,
    }),
    {
      global: {
        plugins: [
          createI18n({
            legacy: false,
            locale: 'en',
            messages: { en: enMessages },
          }),
        ],
      },
    },
  )
  const click = async (name: string) =>
    user.click(await screen.findByRole('button', { name }))
  return {
    confirm: () => click('Export history'),
    cancelDialog: () => click('Cancel'),
    cancelExport: () => click('Cancel export'),
    openAgain: () => click('Open again'),
  }
}

const shownToasts = () => useToast().toasts.map(({ title }) => title)

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: true })
})

describe('ExportSelectedHistoryDialog', () => {
  it.for([
    {
      count: 1,
      intro: "Download this file's history as a ZIP to keep or share.",
    },
    {
      count: 50,
      intro:
        'Download the history of these 50 files as one ZIP to keep or share.',
    },
  ])('exports $count selected in one request', async ({ count, intro }) => {
    const post = startsTask()
    answerPolls({ status: 'running' })
    const { confirm } = openDialog(files(count))

    expect(await screen.findByText(intro)).toBeVisible()
    expect(post).not.toHaveBeenCalled()
    await confirm()

    expect(post.mock.calls.map(([, body]) => body)).toEqual([
      { asset_ids: files(count).map(({ id }) => id) },
    ])
  })

  it('says how many to unselect when the selected cards hold more than 50 files', async () => {
    const post = startsTask()
    vi.mocked(api.getJobAssets).mockResolvedValue({
      assets: files(52),
      complete: true,
    })
    openDialog([
      {
        ...file('job-1'),
        user_metadata: { jobId: 'job-1', subfolder: '', outputCount: 50 },
      },
    ])

    await vi.advanceTimersByTimeAsync(0)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(shownToasts()).toEqual([
      'You can export the history of up to 50 files at a time. Unselect 2 files to continue.',
    ])
    expect(post).not.toHaveBeenCalled()
  })

  it('says so instead of opening when no selected file can be exported', async () => {
    openDialog([file('local')])

    await vi.advanceTimersByTimeAsync(0)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(shownToasts()).toEqual([FAILED])
  })

  it.for([
    {
      failure: 'fails',
      answer: async () => ({ assets: [], complete: false }),
    },
    {
      failure: 'throws',
      answer: () => {
        throw new Error('lookup broke')
      },
    },
  ])(
    'sends nothing when reading the files of a card $failure',
    async ({ answer }) => {
      const post = startsTask()
      vi.mocked(api.getJobAssets).mockImplementation(answer)
      const card = {
        ...file('job-1'),
        user_metadata: { jobId: 'job-1', subfolder: '', outputCount: 3 },
      }
      openDialog([...files(1), card])

      await vi.advanceTimersByTimeAsync(0)

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(shownToasts()).toEqual([FAILED])
      expect(post).not.toHaveBeenCalled()
    },
  )

  it('stays quiet when the dialog is canceled before the files are read', async () => {
    let finishRead = (_: JobAssetsResult) => {}
    vi.mocked(api.getJobAssets).mockReturnValue(
      new Promise((resolve) => {
        finishRead = resolve
      }),
    )
    const { cancelDialog } = openDialog([
      {
        ...file('job-1'),
        user_metadata: { jobId: 'job-1', subfolder: '', outputCount: 3 },
      },
    ])

    await cancelDialog()
    finishRead({ assets: [], complete: false })
    await vi.advanceTimersByTimeAsync(0)

    expect(shownToasts()).toEqual([])
  })

  it('moves progress to the panel, then downloads the ZIP', async () => {
    startsTask()
    const downloads = watchDownloads()
    answerPolls({ status: 'running' }, completed)
    const { confirm } = openDialog(files(3))

    await confirm()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('History of 3 files')).toBeVisible()
    expect(
      screen.getByText('Preparing the ZIP for 3 files…', {
        selector: '[role="status"]',
      }),
    ).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(2 * POLL_MS)

    expect(downloads).toEqual(['https://files.test/trace-1.zip'])
    expect(shownToasts()).toEqual(['History downloaded'])
    expect(useTelemetry()!.trackLineageEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'lineage:export_created',
      properties: { outcome: 'downloaded' },
    })
    expect(
      screen.queryByRole('button', { name: 'Cancel export' }),
    ).not.toBeInTheDocument()
  })

  it('keeps the dialog open with the wait when the hourly limit is reached', async () => {
    startsTask().mockRejectedValue(
      new AxiosError(
        'refused',
        undefined,
        undefined,
        undefined,
        fromPartial<AxiosResponse>({
          status: 429,
          data: {},
          headers: { 'retry-after': '2700' },
        }),
      ),
    )
    const { confirm } = openDialog(files(3))

    await confirm()

    expect(shownToasts()).toEqual([
      "You've reached the hourly export limit. Try again in 45 minutes.",
    ])
    expect(screen.getByRole('button', { name: 'Export history' })).toBeEnabled()
  })

  it('reports a failed export and clears that message on the next try', async () => {
    startsTask()
    answerPolls({ status: 'failed' }, { status: 'running' })
    const { confirm, openAgain } = openDialog(files(3))

    await confirm()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(shownToasts()).toEqual([FAILED])

    await openAgain()
    await confirm()
    expect(shownToasts()).toEqual([])
  })

  it('downloads nothing after Cancel export', async () => {
    startsTask()
    const downloads = watchDownloads()
    answerPolls(completed)
    const { confirm, cancelExport } = openDialog(files(3))

    await confirm()
    await cancelExport()
    expect(shownToasts()).toEqual([CANCELED])
    expect(serverCancels()).toEqual([`/tasks/${TASK_ID}`])

    await vi.advanceTimersByTimeAsync(10 * POLL_MS)
    expect(downloads).toEqual([])
    expect(serverCancels()).toHaveLength(1)
    expect(shownToasts()).not.toContain('History downloaded')
    expect(useTelemetry()!.trackLineageEvent).not.toHaveBeenCalled()
  })

  it('cancels on the server the task of an export canceled before the answer', async () => {
    let accept = () => {}
    vi.spyOn(ingestApiClient, 'post').mockReturnValue(
      new Promise((resolve) => {
        accept = () => resolve({ data: { task_id: TASK_ID } })
      }),
    )
    const { confirm, cancelDialog } = openDialog(files(3))

    await confirm()
    await cancelDialog()
    expect(shownToasts()).toEqual([CANCELED])
    accept()
    await vi.advanceTimersByTimeAsync(0)

    expect(serverCancels()).toEqual([`/tasks/${TASK_ID}`])
    expect(shownToasts()).toEqual([CANCELED])
    expect(screen.queryByText('History of 3 files')).not.toBeInTheDocument()
  })

  it('counts the ZIPs while more than one export runs', async () => {
    const statuses = () =>
      screen.getAllByRole('status').map(({ textContent }) => textContent.trim())
    const post = startsTask()
    answerPolls({ status: 'running' })
    const { confirm, openAgain } = openDialog(files(3))

    await confirm()
    expect(statuses()).toContain('Preparing the ZIP for 3 files…')

    post.mockResolvedValue({ data: { task_id: OTHER_TASK_ID } })
    await openAgain()
    await confirm()
    expect(screen.getAllByText('Preparing 2 ZIPs…')).toHaveLength(2)
    expect(statuses()).toContain('Preparing 2 ZIPs…')

    const [cancelFirst] = screen.getAllByRole('button', {
      name: 'Cancel export',
    })
    await userEvent.click(cancelFirst, {
      advanceTimers: vi.advanceTimersByTimeAsync,
    })
    expect(statuses()).toContain('Preparing the ZIP for 3 files…')
    expect(serverCancels()).toEqual([`/tasks/${TASK_ID}`])
  })

  it('shows one export when the server returns the task already running', async () => {
    startsTask()
    const downloads = watchDownloads()
    answerPolls({ status: 'running' }, completed)
    const { confirm, openAgain } = openDialog(files(3))

    await confirm()
    await openAgain()
    await confirm()
    expect(screen.getAllByText('History of 3 files')).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(3 * POLL_MS)
    expect(downloads).toHaveLength(1)
  })

  it('keeps the running export when a repeat of it is canceled before the answer', async () => {
    const post = startsTask()
    const downloads = watchDownloads()
    answerPolls({ status: 'running' }, completed)
    const { confirm, cancelDialog, openAgain } = openDialog(files(3))
    await confirm()

    let accept = () => {}
    post.mockReturnValue(
      new Promise((resolve) => {
        accept = () => resolve({ data: { task_id: TASK_ID } })
      }),
    )
    await openAgain()
    await confirm()
    await cancelDialog()
    accept()
    await vi.advanceTimersByTimeAsync(2 * POLL_MS)

    expect(serverCancels()).toEqual([])
    expect(downloads).toHaveLength(1)
  })

  it('says the export was canceled when another tab canceled the shared task', async () => {
    startsTask()
    const downloads = watchDownloads()
    answerPolls({ status: 'cancelled' })
    const { confirm } = openDialog(files(3))

    await confirm()
    await vi.advanceTimersByTimeAsync(POLL_MS)

    expect(shownToasts()).toEqual([CANCELED])
    expect(
      screen.queryByRole('button', { name: 'Cancel export' }),
    ).not.toBeInTheDocument()
    expect(downloads).toEqual([])
    expect(serverCancels()).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
    expect(useTelemetry()!.trackLineageEvent).not.toHaveBeenCalled()
  })
})
