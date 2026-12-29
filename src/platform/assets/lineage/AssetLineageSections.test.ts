import type {
  AssetLineageResponse,
  LineageCapture,
} from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosResponse } from 'axios'
import axios from 'axios'
import { omit } from 'es-toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import AssetLineageSections from '@/platform/assets/lineage/AssetLineageSections.vue'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {},
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: { en: enMessages },
})

const NO_CAPTURED_WORKFLOW: NonNullable<LineageCapture> = {
  cloud_workflow_id: null,
  workflow_version_id: null,
  forked_from_version_id: null,
  forked_from_workflow_id: null,
  pin: null,
  version: null,
  workflow_name: null,
}

const SAVED_WORKFLOW: NonNullable<LineageCapture> = {
  ...NO_CAPTURED_WORKFLOW,
  cloud_workflow_id: 'wf-1',
  workflow_name: 'Harbor scene',
  workflow_version_id: 'ver-3',
  version: 3,
  pin: 'verified',
}

function lineage(
  id: string,
  fields: Partial<AssetLineageResponse> = {},
): AssetLineageResponse {
  return {
    asset: {
      id,
      hash: null,
      edit: null,
      sources: null,
      sources_truncated: false,
    },
    job: {
      id: 'job-1',
      status: 'completed',
      create_time: '2026-12-12T15:41:00Z',
      run_by: null,
    },
    capture: SAVED_WORKFLOW,
    inputs: [],
    inputs_recorded: true,
    inputs_complete: true,
    stored_graph: null,
    ...fields,
  }
}

function refusal(status: number, headers: Record<string, string> = {}) {
  return new axios.AxiosError(
    'refused',
    String(status),
    undefined,
    undefined,
    fromPartial<AxiosResponse>({ status, data: {}, headers }),
  )
}

type Answer = unknown | (() => Promise<unknown>)

const answers = new Map<string, Answer>()

function lineageRequests() {
  return vi
    .mocked(ingestApiClient.get)
    .mock.calls.filter(([url]) => url.endsWith('/lineage'))
}

beforeEach(() => {
  answers.clear()
  vi.spyOn(ingestApiClient, 'get').mockImplementation(async (url) => {
    const route = [...answers.keys()].find((path) => url.endsWith(path))
    const answer = route && answers.get(route)
    if (answer === undefined) throw refusal(404)
    if (answer instanceof Error) throw answer
    return { data: typeof answer === 'function' ? await answer() : answer }
  })
})

function renderSections(props: { assetId?: string; isUpload?: boolean }) {
  return render(AssetLineageSections, {
    props: { fileName: 'opened.png', isUpload: false, ...props },
    global: { plugins: [i18n] },
  })
}

const section = () =>
  screen.queryByRole('region', { name: 'Generation details' })

describe('AssetLineageSections', () => {
  it('requests and shows nothing without a cloud asset id', async () => {
    renderSections({})
    await nextTick()

    expect(ingestApiClient.get).not.toHaveBeenCalled()
    expect(section()).not.toBeInTheDocument()
  })

  it('shows when the file ran and the version that ran, with no further request', async () => {
    answers.set('/assets/a-1/lineage', lineage('a-1'))
    renderSections({ assetId: 'a-1' })

    expect(await screen.findByText('v3')).toBeInTheDocument()
    expect(screen.getByText('Harbor scene')).toBeInTheDocument()
    expect(screen.getByText(/Dec 12, 2026/)).toBeInTheDocument()
    expect(
      vi.mocked(ingestApiClient.get).mock.calls.map(([url]) => url),
    ).toEqual([expect.stringMatching(/\/assets\/a-1\/lineage$/)])
  })

  it.for([
    {
      when: 'a named user',
      runBy: { id: 'u-1', name: 'Ada Park' },
      shown: 'Ada Park',
    },
    { when: 'an empty name', runBy: { id: 'u-1', name: '' }, shown: undefined },
    { when: 'no user', runBy: null, shown: undefined },
  ])('names who ran the job for $when', async ({ runBy, shown }) => {
    const read = lineage('a-1')
    answers.set('/assets/a-1/lineage', {
      ...read,
      job: read.job && { ...read.job, run_by: runBy },
    })
    renderSections({ assetId: 'a-1' })
    await screen.findByText('Ran on')

    expect(screen.queryByText('Run by')?.nextElementSibling?.textContent).toBe(
      shown,
    )
  })

  it('says a version too large to compare was not checked, without the edit help', async () => {
    answers.set(
      '/assets/a-1/lineage',
      lineage('a-1', { capture: { ...SAVED_WORKFLOW, pin: 'none' } }),
    )
    renderSections({ assetId: 'a-1' })

    expect(
      await screen.findByText('Version 3, not checked'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'About edited versions' }),
    ).not.toBeInTheDocument()
  })

  it('explains a workflow edited after its version was saved', async () => {
    answers.set(
      '/assets/a-1/lineage',
      lineage('a-1', { capture: { ...SAVED_WORKFLOW, pin: 'mismatch' } }),
    )
    renderSections({ assetId: 'a-1' })

    expect(await screen.findByText('Version 3, edited')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'About edited versions' }),
    ).toBeInTheDocument()
  })

  it.for<[string, NonNullable<LineageCapture>, string[]]>([
    ['a matching version', SAVED_WORKFLOW, ['Harbor scene', 'v3']],
    [
      'a workflow edited after saving',
      { ...SAVED_WORKFLOW, pin: 'mismatch' },
      ['Harbor scene', 'v3', 'Edited'],
    ],
    [
      'a workflow too large to compare',
      { ...SAVED_WORKFLOW, pin: 'none' },
      ['Harbor scene', 'v3', 'Not checked'],
    ],
    [
      'an unchecked workflow without a version',
      {
        ...SAVED_WORKFLOW,
        workflow_version_id: null,
        version: null,
        pin: 'none',
      },
      ['Harbor scene', 'Unavailable'],
    ],
    [
      'an unchecked version it cannot read',
      { ...SAVED_WORKFLOW, version: null, pin: 'none' },
      ['Harbor scene', 'Unavailable'],
    ],
    [
      'a matching version it cannot read',
      { ...SAVED_WORKFLOW, version: null },
      ['Harbor scene', 'Unavailable'],
    ],
    [
      'an unsaved workflow',
      { ...NO_CAPTURED_WORKFLOW, pin: 'none' },
      ['Unsaved workflow'],
    ],
    ['nothing readable', NO_CAPTURED_WORKFLOW, ['Unavailable']],
    [
      'an unknown pin',
      { ...SAVED_WORKFLOW, pin: 'later' },
      ['Harbor scene', 'Unavailable'],
    ],
    [
      'an unknown pin without a workflow',
      { ...NO_CAPTURED_WORKFLOW, pin: 'later' },
      ['Unavailable'],
    ],
  ])('names the workflow and version for %s', async ([, capture, shown]) => {
    answers.set('/assets/a-1/lineage', lineage('a-1', { capture }))
    renderSections({ assetId: 'a-1' })
    await screen.findByText('Workflow')

    await vi.waitFor(() =>
      expect(
        screen
          .queryAllByText(
            /^(Harbor scene|Unavailable|Unsaved workflow|Edited|Not checked|v\d+)$/,
          )
          .map((part) => part.textContent.trim()),
      ).toEqual(shown),
    )
  })

  it('shows the version as unavailable when the response has none', async () => {
    answers.set('/assets/a-1/lineage', {
      ...lineage('a-1'),
      capture: omit(SAVED_WORKFLOW, ['version']),
    })
    renderSections({ assetId: 'a-1' })

    expect(await screen.findByText('Unavailable')).toBeInTheDocument()
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument()
  })

  it('leaves the workflow out when the run recorded no capture', async () => {
    answers.set('/assets/a-1/lineage', lineage('a-1', { capture: null }))
    renderSections({ assetId: 'a-1' })

    expect(await screen.findByText('Ran on')).toBeInTheDocument()
    expect(screen.queryByText('Workflow')).not.toBeInTheDocument()
  })

  it.for([
    { isUpload: true, shown: true },
    { isUpload: false, shown: false },
  ])(
    'without a run, an upload ($isUpload) explains itself ($shown)',
    async ({ isUpload, shown }) => {
      answers.set(
        '/assets/a-1/lineage',
        lineage('a-1', { job: null, capture: null }),
      )
      renderSections({ assetId: 'a-1', isUpload })

      await vi.waitFor(() =>
        expect(!!screen.queryByText(/This file was uploaded/)).toBe(shown),
      )
      await vi.waitFor(() => expect(!!section()).toBe(shown))
    },
  )

  it('shows no trace when the server hides lineage', async () => {
    renderSections({ assetId: 'a-1' })

    await vi.waitFor(() => expect(lineageRequests()).toHaveLength(1))
    await vi.waitFor(() => expect(section()).not.toBeInTheDocument())
  })

  it('holds the retry until the rate limit ends and never retries by itself', async () => {
    vi.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    answers.set('/assets/a-1/lineage', refusal(429, { 'retry-after': '2' }))
    renderSections({ assetId: 'a-1' })
    await vi.advanceTimersByTimeAsync(0)

    const retry = screen.getByRole('button', { name: 'Try again' })
    expect(screen.getByText("History can't load right now")).toBeInTheDocument()
    expect(screen.getByText('Try again in 2 seconds.')).toBeInTheDocument()
    expect(retry).toBeDisabled()

    await vi.advanceTimersByTimeAsync(1000)
    expect(screen.getByText('Try again in 1 second.')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1000)
    expect(retry).toBeEnabled()
    expect(lineageRequests()).toHaveLength(1)

    answers.set('/assets/a-1/lineage', lineage('a-1'))
    await user.click(retry)
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText('v3')).toBeInTheDocument()
  })

  it.for([
    ['60', 'Try again in 60 seconds.'],
    ['61', 'Try again in 2 minutes.'],
    ['2700', 'Try again in 45 minutes.'],
  ])('counts a %s second rate limit as "%s"', async ([retryAfter, shown]) => {
    vi.useFakeTimers()
    answers.set(
      '/assets/a-1/lineage',
      refusal(429, { 'retry-after': retryAfter }),
    )
    renderSections({ assetId: 'a-1' })
    await vi.advanceTimersByTimeAsync(0)

    expect(screen.getByText(shown)).toBeInTheDocument()
  })

  it('counts a rate limit given as a date', async () => {
    vi.useFakeTimers()
    const retryAfter = new Date(Date.now() + 2_700_000).toUTCString()
    answers.set(
      '/assets/a-1/lineage',
      refusal(429, { 'retry-after': retryAfter }),
    )
    renderSections({ assetId: 'a-1' })
    await vi.advanceTimersByTimeAsync(0)

    expect(screen.getByText('Try again in 45 minutes.')).toBeInTheDocument()
  })

  it('switches from minutes to seconds once a minute or less is left', async () => {
    vi.useFakeTimers()
    answers.set('/assets/a-1/lineage', refusal(429, { 'retry-after': '121' }))
    renderSections({ assetId: 'a-1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText('Try again in 3 minutes.')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1000)
    expect(screen.getByText('Try again in 2 minutes.')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(59_000)
    expect(screen.getByText('Try again in 2 minutes.')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1000)
    expect(screen.getByText('Try again in 60 seconds.')).toBeInTheDocument()
  })

  it('offers the retry at once after any other failure', async () => {
    answers.set('/assets/a-1/lineage', refusal(500))
    renderSections({ assetId: 'a-1' })

    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeEnabled()
  })

  it('ignores an answer that arrives after another asset is opened', async () => {
    let answerLate = (_: AssetLineageResponse) => {}
    const late = new Promise<AssetLineageResponse>((resolve) => {
      answerLate = resolve
    })
    answers.set('/assets/a-1/lineage', () => late)
    answers.set(
      '/assets/a-2/lineage',
      lineage('a-2', { job: null, capture: null }),
    )
    const { rerender } = renderSections({ assetId: 'a-1', isUpload: true })
    await vi.waitFor(() => expect(lineageRequests()).toHaveLength(1))

    await rerender({ assetId: 'a-2', isUpload: true })
    await screen.findByText(/This file was uploaded/)
    answerLate(lineage('a-1'))
    await late
    await new Promise((resolve) => setTimeout(resolve))

    expect(screen.getByText(/This file was uploaded/)).toBeInTheDocument()
    expect(screen.queryByText('Ran on')).not.toBeInTheDocument()
  })

  describe('telemetry', () => {
    const sent = () =>
      vi
        .mocked(useTelemetry()!.trackLineageEvent)
        .mock.calls.map(([event]) => event)

    const opened = (isUpload: boolean) => ({
      name: 'lineage:panel_opened',
      properties: { is_upload: isUpload },
    })
    const noInputs = {
      name: 'lineage:inputs_viewed',
      properties: {
        recorded: true,
        ok_count: 0,
        ambiguous_count: 0,
        deleted_count: 0,
        external_count: 0,
        unavailable_count: 0,
      },
    }
    const verifiedPin = {
      name: 'lineage:pin_viewed',
      properties: { pin: 'verified', has_version: true },
    }

    beforeEach(() => {
      Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: true })
    })

    it('sends exactly the open, the input counts and the pin, with nothing that identifies the file', async () => {
      answers.set('/assets/a-1/lineage', lineage('a-1'))
      renderSections({ assetId: 'a-1' })
      await screen.findByText('v3')

      expect(sent()).toEqual([opened(false), noInputs, verifiedPin])
    })

    it('counts the open before the lineage answers and not again on a retry', async () => {
      answers.set('/assets/a-1/lineage', refusal(500))
      renderSections({ assetId: 'a-1' })
      expect(sent()).toEqual([opened(false)])
      const retry = await screen.findByRole('button', { name: 'Try again' })

      answers.set('/assets/a-1/lineage', lineage('a-1'))
      await userEvent.click(retry)
      await screen.findByText('v3')

      expect(sent()).toEqual([opened(false), noInputs, verifiedPin])
    })

    it('sends nothing again when the same file loses and regains its id', async () => {
      answers.set('/assets/a-1/lineage', lineage('a-1'))
      const { rerender } = renderSections({ assetId: 'a-1' })
      await screen.findByText('v3')
      await rerender({ assetId: undefined })
      await rerender({ assetId: 'a-1' })
      await screen.findByText('v3')

      expect(sent()).toHaveLength(3)
    })

    it('reports only the open for an upload without a readable run', async () => {
      answers.set(
        '/assets/a-1/lineage',
        lineage('a-1', { job: null, capture: null }),
      )
      renderSections({ assetId: 'a-1', isUpload: true })
      await screen.findByText(/This file was uploaded/)

      expect(sent()).toEqual([opened(true)])
    })

    it('sends nothing for a file without a cloud asset id', async () => {
      renderSections({})
      await nextTick()

      expect(sent()).toEqual([])
    })
  })
})
