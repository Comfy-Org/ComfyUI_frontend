import type { TaskResponse } from '@comfyorg/api-client/taskSchema'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosResponse } from 'axios'
import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import ExportHistoryDialog from '@/platform/assets/lineage/ExportHistoryDialog.vue'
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
const FAILED = "Couldn't export the history. Try again."
const LIMITED = "You've reached the hourly export limit."

const running: Partial<TaskResponse> = { status: 'running' }
const completed: Partial<TaskResponse> = {
  status: 'completed',
  result: { success: true, export_name: 'trace-1.zip', assets: 3, cuts: 0 },
}

function task(fields: Partial<TaskResponse>): TaskResponse {
  return {
    id: TASK_ID,
    idempotency_key: 'key',
    task_name: 'task:lineage_trace',
    payload: {},
    status: 'created',
    create_time: '2026-12-22T00:00:00Z',
    update_time: '2026-12-22T00:00:00Z',
    ...fields,
  }
}

function refusal(
  status: number,
  headers: Partial<Record<string, string>> = {},
) {
  return new AxiosError(
    'refused',
    undefined,
    undefined,
    undefined,
    fromPartial<AxiosResponse>({ status, data: {}, headers }),
  )
}

/** Answers the polls in order, repeating the last one. */
function answerPolls(...answers: (Partial<TaskResponse> | number)[]) {
  let at = 0
  vi.mocked(api.fetchApi).mockImplementation(async (route) => {
    if (route.startsWith('/assets/exports/')) {
      return Response.json({ url: 'https://files.test/trace-1.zip' })
    }
    const answer = answers[Math.min(at++, answers.length - 1)]
    return typeof answer === 'number'
      ? new Response(null, { status: answer })
      : Response.json(task(answer))
  })
}

function startsTask() {
  return vi
    .spyOn(ingestApiClient, 'post')
    .mockResolvedValue({ data: { task_id: TASK_ID, status: 'created' } })
}

function watchDownloads() {
  const downloads: string[] = []
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(
    (url) => void downloads.push(url),
  )
  return downloads
}

async function openDialog() {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync })
  render(ExportHistoryDialog, {
    props: { assetId: 'asset-1' },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
    },
  })
  await user.click(screen.getByRole('button', { name: 'Export history' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Export history' }),
  )
  return {
    dialog,
    confirm: () =>
      user.click(dialog.getByRole('button', { name: 'Export history' })),
    cancel: () => user.click(dialog.getByRole('button', { name: 'Cancel' })),
  }
}

const shownToasts = () =>
  useToast().toasts.map(({ kind, title }) => ({ kind, title }))

const sentEvents = () =>
  vi
    .mocked(useTelemetry()!.trackLineageEvent)
    .mock.calls.map(([event]) => event)

const ended = (outcome: string) => ({
  name: 'lineage:export_created',
  properties: { outcome },
})

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: true })
})

describe('ExportHistoryDialog', () => {
  it('says what the ZIP holds and requests nothing until confirmed', async () => {
    const post = startsTask()
    const { dialog } = await openDialog()

    const items = (name: string) =>
      within(dialog.getByRole('list', { name }))
        .getAllByRole('listitem')
        .map((item) => item.textContent.trim())

    expect(
      dialog.getByText(
        "Download this file's history as a ZIP to keep or share.",
      ),
    ).toBeVisible()
    expect(items("What's included")).toEqual([
      'Every step and when it happened',
      'Workflow names and versions',
      'Asset IDs and content hashes',
      'Names of people who ran each step',
    ])
    expect(items('Not included')).toEqual(['Prompts'])
    expect(post).not.toHaveBeenCalled()
  })

  it('exports the one open file, then downloads the ZIP and closes', async () => {
    const post = startsTask()
    const downloads = watchDownloads()
    answerPolls(running, completed)
    const { dialog, confirm } = await openDialog()

    await confirm()
    await vi.advanceTimersByTimeAsync(2_000)

    expect(
      dialog.getByRole('button', { name: 'Export history', busy: true }),
    ).toBeDisabled()
    expect(downloads).toEqual([])

    await vi.advanceTimersByTimeAsync(2_000)

    expect(post.mock.calls.map(([url, body]) => [url, body])).toEqual([
      [
        expect.stringContaining('/assets/lineage/export'),
        { asset_ids: ['asset-1'] },
      ],
    ])
    expect(downloads).toEqual(['https://files.test/trace-1.zip'])
    expect(sentEvents()).toEqual([ended('downloaded')])
    expect(shownToasts()).toEqual([
      { kind: 'success', title: 'History downloaded' },
    ])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it.for([
    {
      why: 'the hourly limit is reached for a while',
      status: 429,
      headers: { 'retry-after': '2700' },
      shown: `${LIMITED} Try again in 45 minutes.`,
      reports: 0,
    },
    {
      why: 'the hourly limit ends within a minute',
      status: 429,
      headers: { 'retry-after': '30' },
      shown: `${LIMITED} Try again in 30 seconds.`,
      reports: 0,
    },
    {
      why: 'the hourly limit is reached without a wait',
      status: 429,
      headers: {},
      shown: LIMITED,
      reports: 0,
    },
    {
      why: 'the workspace cannot export',
      status: 404,
      headers: {},
      shown: FAILED,
      reports: 0,
    },
    {
      why: 'the server fails',
      status: 500,
      headers: {},
      shown: FAILED,
      reports: 1,
    },
  ])(
    'keeps the dialog open for another try when $why',
    async ({ status, headers, shown, reports }) => {
      const post = startsTask().mockRejectedValue(refusal(status, headers))
      const { dialog, confirm } = await openDialog()

      await confirm()

      expect(shownToasts()).toEqual([{ kind: 'error', title: shown }])
      expect(
        dialog.getByRole('button', { name: 'Export history' }),
      ).toBeEnabled()
      expect(post).toHaveBeenCalledTimes(1)
      expect(reportError).toHaveBeenCalledTimes(reports)
    },
  )

  it.for<{ why: string; polls: (Partial<TaskResponse> | number)[] }>([
    { why: 'fails', polls: [{ status: 'failed' }] },
    { why: 'is cancelled', polls: [{ status: 'cancelled' }] },
    {
      why: 'completes without a ZIP',
      polls: [
        { status: 'completed', result: { success: false, error: 'too large' } },
      ],
    },
    { why: 'can no longer be read', polls: [404] },
  ])('fails and reports once when the task $why', async ({ polls }) => {
    startsTask()
    const downloads = watchDownloads()
    answerPolls(...polls)
    const { confirm } = await openDialog()

    await confirm()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(shownToasts()).toEqual([{ kind: 'error', title: FAILED }])
    expect(sentEvents()).toEqual([ended('failed')])
    expect(downloads).toEqual([])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: 'assets',
      errorType: 'error_exporting_asset_history',
    })
  })

  it('keeps waiting through a poll that fails once', async () => {
    startsTask()
    const downloads = watchDownloads()
    answerPolls(500, completed)
    const { confirm } = await openDialog()

    await confirm()
    await vi.advanceTimersByTimeAsync(4_000)

    expect(downloads).toHaveLength(1)
  })

  it('replaces the failure message when a retry works', async () => {
    startsTask().mockRejectedValueOnce(refusal(429))
    watchDownloads()
    answerPolls(completed)
    const { confirm } = await openDialog()

    await confirm()
    await confirm()
    await vi.advanceTimersByTimeAsync(2_000)

    expect(sentEvents()).toEqual([ended('limited'), ended('downloaded')])
    expect(shownToasts()).toEqual([
      { kind: 'success', title: 'History downloaded' },
    ])
  })

  it('stops the task poll in flight when the dialog closes', async () => {
    startsTask()
    const polls: AbortSignal[] = []
    vi.mocked(api.fetchApi).mockImplementation(async (_route, options) => {
      polls.push(options?.signal ?? new AbortController().signal)
      return new Promise<Response>(() => {})
    })
    const { confirm, cancel } = await openDialog()

    await confirm()
    await vi.advanceTimersByTimeAsync(2_000)
    await cancel()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(polls.map((signal) => signal.aborted)).toEqual([true])
  })

  it('downloads nothing after Cancel', async () => {
    startsTask()
    const downloads = watchDownloads()
    answerPolls(completed)
    const { confirm, cancel } = await openDialog()

    await confirm()
    await cancel()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(downloads).toEqual([])
    expect(sentEvents()).toEqual([])
    expect(shownToasts()).toEqual([])
  })
})
