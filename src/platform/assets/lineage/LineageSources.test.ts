import type {
  AssetLineageResponse,
  AssetLineageSourcesResponse,
  LineageGroup,
  LineageInput,
} from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosResponse } from 'axios'
import axios from 'axios'
import { range } from 'es-toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import AssetLineageSections from '@/platform/assets/lineage/AssetLineageSections.vue'
import LineageCopiesList from '@/platform/assets/lineage/LineageCopiesList.vue'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'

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

function group(ids: string[], fields: Partial<LineageGroup> = {}) {
  return {
    asset_ids: ids,
    count: ids.length,
    edit: null,
    sources: [],
    sources_truncated: false,
    ...fields,
  } satisfies LineageGroup
}

function input(slot: string, fields: Partial<LineageInput> = {}): LineageInput {
  return {
    asset_id: null,
    digest: null,
    groups: [],
    item_index: 0,
    match: null,
    node_id: '1',
    reason: null,
    slot,
    slot_ref: null,
    state: 'unavailable',
    truncated: false,
    via: null,
    ...fields,
  }
}

function lineage(
  inputs: LineageInput[],
  fields: Partial<AssetLineageResponse> = {},
): AssetLineageResponse {
  return {
    asset: {
      id: 'opened',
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
    capture: null,
    inputs,
    inputs_recorded: true,
    inputs_complete: true,
    stored_graph: 'intact',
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

let opened: AssetLineageResponse
let sourcePages: (AssetLineageSourcesResponse | Error)[]
let failedFileReads: number
let fileCreatedAt: string

function pageRequests() {
  return vi
    .mocked(ingestApiClient.get)
    .mock.calls.filter(([url]) => url.endsWith('/lineage/sources'))
    .map(([, config]) => config?.params)
}

beforeEach(() => {
  sourcePages = []
  failedFileReads = 0
  fileCreatedAt = '2026-12-10T12:00:00Z'
  vi.spyOn(ingestApiClient, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/lineage')) return { data: opened }
    if (url.endsWith('/lineage/sources')) {
      const page = sourcePages.shift()
      if (!page || page instanceof Error) throw page ?? refusal(500)
      return { data: page }
    }
    const id = url.slice(url.lastIndexOf('/') + 1)
    if (id.startsWith('hidden')) throw refusal(404)
    if (id.startsWith('broken') && failedFileReads-- > 0) throw refusal(500)
    return {
      data: {
        id,
        name: `${id}.png`,
        tags: ['input'],
        created_at: fileCreatedAt,
        updated_at: '2026-12-10T12:00:00Z',
      },
    }
  })
})

function renderSources(response: AssetLineageResponse, isUpload = false) {
  opened = response
  const onOpen = vi.fn()
  render(AssetLineageSections, {
    props: { assetId: 'opened', fileName: 'opened.png', isUpload, onOpen },
    global: { plugins: [i18n] },
  })
  return { onOpen }
}

describe('Sources', () => {
  it('reads a file date without a time zone as UTC', async () => {
    vi.stubEnv('TZ', 'America/New_York')
    fileCreatedAt = '2026-12-10T02:00:00'
    renderSources(lineage([input('image', { state: 'ok', asset_id: 'photo' })]))
    expect(await screen.findByText('Dec 9')).toBeInTheDocument()
  })

  it.for<[string, Partial<LineageInput>, string]>([
    ['ok', { state: 'ok', asset_id: 'photo' }, 'photo.png'],
    ['external', { state: 'external', asset_id: 'linked' }, 'linked.png'],
    [
      'a file it cannot read',
      { state: 'ok', asset_id: 'hidden' },
      'Unavailable',
    ],
    ['deleted', { state: 'deleted' }, 'Deleted'],
    ['unavailable', { state: 'unavailable' }, 'Unavailable'],
    ['an unknown state', { state: 'later', asset_id: 'x' }, 'Unavailable'],
    [
      'an unknown state from a scan',
      { state: 'later', reason: 'not_recorded' },
      'Unavailable',
    ],
    ['not_recorded', { reason: 'not_recorded' }, "Can't match"],
    [
      'copies of one upload',
      { state: 'ambiguous', groups: [group(['a', 'b'])] },
      'a.png',
    ],
    [
      'copies in different groups',
      { state: 'ambiguous', groups: [group(['a']), group(['b'])] },
      'Same content as 2 files',
    ],
    [
      'copies in one group that lists none to open',
      { state: 'ambiguous', groups: [group([], { count: 3 })] },
      'Same content as 3 files',
    ],
    [
      'copies that do not fit',
      { state: 'ambiguous', truncated: true, groups: [group(['a', 'b'])] },
      'Same content as 2+ files',
    ],
    [
      'copies the server had no budget to list',
      { state: 'ambiguous', truncated: true, slot_ref: 'ref' },
      'Same content as 2+ files',
    ],
  ])('shows an input that is %s', async ([, fields, label]) => {
    renderSources(lineage([input('image', fields)]))
    await screen.findByRole('region', { name: 'Sources' })

    expect(await screen.findByText(label)).toBeInTheDocument()
    expect(screen.queryByText(/came from/i)).not.toBeInTheDocument()
  })

  it.for<[string, AssetLineageResponse, string]>([
    ['no inputs', lineage([]), 'Made without any files'],
    [
      'unrecorded inputs',
      lineage([], { inputs_recorded: false, inputs_complete: false }),
      "Sources weren't recorded for this file.",
    ],
    [
      'unrecorded inputs that only have files it could not check',
      lineage([input('image', { reason: 'too_many_inputs' })], {
        inputs_recorded: false,
        inputs_complete: false,
      }),
      "Sources weren't recorded for this file.",
    ],
    [
      'unrecorded inputs that match nothing',
      lineage([input('image', { reason: 'not_recorded' })], {
        inputs_recorded: false,
        inputs_complete: false,
      }),
      "Sources weren't recorded for this file.",
    ],
    [
      'a partial list',
      lineage([], { inputs_complete: false }),
      'Some files used to make this one might be missing from this list.',
    ],
  ])('explains %s', async ([, response, help]) => {
    renderSources(response)
    await screen.findByRole('region', { name: 'Sources' })

    expect(screen.getByText(help)).toBeInTheDocument()
    expect(screen.queryByText('Not captured')).not.toBeInTheDocument()
  })

  const UNRECORDED = { inputs_recorded: false, inputs_complete: false }
  const UNMATCHED = input('unmatched', { reason: 'not_recorded' })
  const SHORT_BANNER = "Sources weren't recorded for this file."
  const LONG_BANNER =
    "Sources weren't recorded for this file, so these are our best guess from the workflow."

  it.for<[string, LineageInput[], string, string[]]>([
    ['only inputs that match nothing', [UNMATCHED], SHORT_BANNER, []],
    [
      'a matched file',
      [input('image', { state: 'ok', asset_id: 'photo' }), UNMATCHED],
      LONG_BANNER,
      ['photo.png', "Can't match"],
    ],
    [
      'several matching copies',
      [
        input('image', {
          state: 'ambiguous',
          groups: [group(['a']), group(['b'])],
        }),
        UNMATCHED,
      ],
      LONG_BANNER,
      ['Same content as 2 files', "Can't match"],
    ],
    [
      'a deleted match',
      [input('image', { state: 'deleted' }), UNMATCHED],
      LONG_BANNER,
      ['Deleted', "Can't match"],
    ],
    [
      'an input that could not be checked',
      [input('image'), UNMATCHED],
      SHORT_BANNER,
      ['Unavailable', "Can't match"],
    ],
  ])(
    'calls unrecorded sources a guess only for a match: %s',
    async ([, inputs, banner, labels]) => {
      renderSources(lineage(inputs, UNRECORDED))
      const sources = await screen.findByRole('region', { name: 'Sources' })

      expect(within(sources).getByText(banner)).toBeInTheDocument()
      await vi.waitFor(() =>
        expect(
          within(sources)
            .queryAllByText(
              /^(photo\.png|Same content as|Deleted|Unavailable|Can't match)/,
            )
            .map((label) => label.textContent.trim()),
        ).toEqual(labels),
      )
    },
  )

  it('lists inputs that match nothing beside the count of unchecked ones', async () => {
    renderSources(
      lineage(
        [UNMATCHED, input('extra', { reason: 'too_many_inputs' })],
        UNRECORDED,
      ),
    )
    const sources = await screen.findByRole('region', { name: 'Sources' })

    expect(within(sources).getByText(SHORT_BANNER)).toBeInTheDocument()
    expect(within(sources).getByText('1 file')).toBeInTheDocument()
    expect(within(sources).getByText("Can't match")).toBeInTheDocument()
  })

  it("lists a recorded input it can't match", async () => {
    renderSources(lineage([UNMATCHED]))

    expect(await screen.findByText("Can't match")).toBeInTheDocument()
    expect(screen.queryByText(SHORT_BANNER)).not.toBeInTheDocument()
  })

  it('shows copies of one upload as a single file that opens', async () => {
    const user = userEvent.setup()
    const { onOpen } = renderSources(
      lineage([
        input('image', { state: 'ambiguous', groups: [group(['a', 'b'])] }),
      ]),
    )
    const sources = await screen.findByRole('region', { name: 'Sources' })
    await user.click(await screen.findByRole('button', { name: /a\.png/ }))

    expect(onOpen.mock.calls).toEqual([
      [{ kind: 'file', asset: expect.objectContaining({ id: 'a' }) }],
    ])
    expect(within(sources).getAllByRole('listitem')).toHaveLength(1)
    expect(sources).not.toHaveTextContent(/same content/i)
  })

  it('lists every file of a run whose workflow is gone without claiming a match', async () => {
    renderSources(
      lineage(
        [
          input('a', { state: 'ok', asset_id: 'one', reason: 'graph_removed' }),
          input('b', { state: 'ok', asset_id: 'two', reason: 'graph_removed' }),
        ],
        { stored_graph: 'removed', inputs_complete: false },
      ),
    )
    await screen.findByRole('region', { name: 'Sources' })

    expect(await screen.findByText('one.png')).toBeInTheDocument()
    expect(await screen.findByText('two.png')).toBeInTheDocument()
    expect(
      screen.getByText(/its workflow is gone, so we can't tell which/),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/Matches 1 of|same content/i),
    ).not.toBeInTheDocument()
  })

  it('counts the inputs that were not checked', async () => {
    renderSources(
      lineage(
        range(28).map((at) => input(`c${at}`, { reason: 'too_many_inputs' })),
        { inputs_complete: false },
      ),
    )
    await screen.findByRole('region', { name: 'Sources' })

    expect(screen.getByText('Unavailable')).toBeInTheDocument()
    expect(screen.getByText('28 files')).toBeInTheDocument()
  })

  it.for<[string, LineageGroup['edit'], string, string[]]>([
    ['a match', null, 'Same content as original.png', []],
    [
      'a claimed edit',
      { via: 'edited', claimed: true },
      'Edited from original.png',
      [
        "The uploader says they edited this in the mask editor, but we can't confirm that.",
      ],
    ],
    [
      'a stripped upload',
      { via: 'stripped', claimed: false },
      'Edited from original.png',
      ['This file was uploaded without its saved workflow.'],
    ],
  ])('names the output behind %s', async ([, edit, line, notes]) => {
    const sources = [{ asset_id: 'original', job_id: null }]
    renderSources(
      lineage([
        input('image', {
          state: 'ok',
          asset_id: 'photo',
          groups: [group(['photo'], { edit, sources })],
        }),
      ]),
    )
    await screen.findByRole('region', { name: 'Sources' })

    expect(await screen.findByText(line)).toBeInTheDocument()
    expect(
      screen
        .queryAllByText(/^(The uploader|This file was uploaded)/)
        .map((note) => note.textContent),
    ).toEqual(notes)
  })

  it('asks to open the file and the copies that are clicked', async () => {
    const user = userEvent.setup()
    const copies = input('image', {
      state: 'ambiguous',
      groups: [group(['a']), group(['b'])],
    })
    const { onOpen } = renderSources(
      lineage([input('mask', { state: 'ok', asset_id: 'photo' }), copies]),
    )
    await screen.findByRole('region', { name: 'Sources' })

    await user.click(await screen.findByRole('button', { name: /photo.png/ }))
    await user.click(screen.getByRole('button', { name: /Same content as 2/ }))

    expect(onOpen.mock.calls).toEqual([
      [{ kind: 'file', asset: expect.objectContaining({ id: 'photo' }) }],
      [{ kind: 'copies', assetId: 'opened', input: copies }],
    ])
  })
})

const ids = (from: number, to: number) => range(from, to).map((at) => `c${at}`)

function renderCopies(fields: Partial<LineageInput>) {
  render(LineageCopiesList, {
    props: {
      step: {
        kind: 'copies',
        assetId: 'opened',
        input: input('image', { state: 'ambiguous', ...fields }),
      },
    },
    global: { plugins: [i18n] },
  })
  return userEvent.setup()
}

const rows = () => screen.findAllByRole('listitem')

describe('Copies', () => {
  it('replaces the first ten with twenty, then follows the cursor', async () => {
    sourcePages = [
      { groups: [group(ids(0, 20))], next_cursor: 'next', truncated: false },
      { groups: [group(ids(20, 25))], truncated: false },
    ]
    const user = renderCopies({
      groups: [group(ids(0, 10))],
      slot_ref: 'ref',
      truncated: true,
    })
    expect(await rows()).toHaveLength(10)
    expect(screen.getByText('Showing 10 of 10+')).toBeInTheDocument()
    expect(pageRequests()).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByText('Showing 20 of 20+')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByText('Showing 25 of 25')).toBeInTheDocument()

    expect(await rows()).toHaveLength(25)
    expect(
      screen.queryByRole('button', { name: 'Show more' }),
    ).not.toBeInTheDocument()
    expect(pageRequests()).toEqual([
      { slot_ref: 'ref', cursor: undefined, limit: 20 },
      { slot_ref: 'ref', cursor: 'next', limit: 10 },
    ])
  })

  it('loads the first page itself when the answer listed none', async () => {
    sourcePages = [{ groups: [group(ids(0, 3))], truncated: false }]
    renderCopies({ slot_ref: 'ref', truncated: true })

    expect(await screen.findByText('Showing 3 of 3')).toBeInTheDocument()
  })

  it('says so when no copy can be read any more', async () => {
    sourcePages = [{ groups: [], truncated: false }]
    renderCopies({ slot_ref: 'ref', truncated: true })

    expect(await screen.findByText('Unavailable')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps paging when the first page lists no copy it can read', async () => {
    sourcePages = [
      { groups: [], next_cursor: 'next', truncated: false },
      { groups: [group(ids(0, 2))], truncated: false },
    ]
    const user = renderCopies({ slot_ref: 'ref', truncated: true })
    await user.click(await screen.findByRole('button', { name: 'Show more' }))

    expect(await screen.findByText('Showing 2 of 2')).toBeInTheDocument()
  })

  it('offers no paging without a slot to page', async () => {
    renderCopies({ groups: [group(ids(0, 2))], truncated: true })

    expect(await screen.findByText('Showing 2 of 2+')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Show more' }),
    ).not.toBeInTheDocument()
  })

  it('keeps the loaded copies when the next page fails', async () => {
    sourcePages = [
      refusal(500),
      { groups: [group(ids(0, 12))], truncated: false },
    ]
    const user = renderCopies({
      groups: [group(ids(0, 10))],
      slot_ref: 'ref',
      truncated: true,
    })
    await user.click(await screen.findByRole('button', { name: 'Show more' }))

    expect(
      await screen.findByText("Couldn't load more files."),
    ).toBeInTheDocument()
    expect(await rows()).toHaveLength(10)

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Showing 12 of 12')).toBeInTheDocument()
  })

  it('holds the next page while the rate limit lasts', async () => {
    sourcePages = [refusal(429, { 'retry-after': '3500' })]
    const user = renderCopies({
      groups: [group(ids(0, 10))],
      slot_ref: 'ref',
      truncated: true,
    })
    await user.click(await screen.findByRole('button', { name: 'Show more' }))

    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeDisabled()
    expect(screen.getByText('Try again in 59 minutes.')).toBeInTheDocument()
  })
})

describe('the opened file', () => {
  const RUN = lineage([]).job
  const ORIGINAL = [{ asset_id: 'original', job_id: null }]
  const SAME_NAME = [{ asset_id: 'opened', job_id: null }]
  const UPLOADED =
    "This file was uploaded, not made in Comfy, so there's no run to show."
  const IDENTICAL =
    "These files are identical, but that doesn't mean one was made from the other."
  const IDENTICAL_TO_ONE =
    "Being identical doesn't mean one was made from the other."

  function panelLines() {
    return screen
      .queryAllByText(
        /^(Same content as|This file is identical|Being identical|These files|This file was|Generation details|Ran on)/,
      )
      .map((line) => line.textContent.trim())
  }

  it.for<
    [
      string,
      Partial<AssetLineageResponse['asset']>,
      boolean,
      AssetLineageResponse['job'],
      string[],
    ]
  >([
    [
      'an upload with the same content as an output',
      { sources: ORIGINAL },
      true,
      null,
      [
        'This file is identical to original.png.',
        IDENTICAL_TO_ONE,
        'Generation details',
        UPLOADED,
      ],
    ],
    [
      'an upload with the same content and name as an output',
      { sources: SAME_NAME },
      true,
      null,
      [
        'This file is identical to another file named opened.png.',
        IDENTICAL_TO_ONE,
        'Generation details',
        UPLOADED,
      ],
    ],
    [
      'more matching outputs than are listed, the first with the same name,',
      { sources: SAME_NAME, sources_truncated: true },
      true,
      null,
      [
        'Same content as opened.png and more',
        IDENTICAL,
        'Generation details',
        UPLOADED,
      ],
    ],
    [
      'more matching outputs than are listed',
      { sources: ORIGINAL, sources_truncated: true },
      true,
      null,
      [
        'Same content as original.png and more',
        IDENTICAL,
        'Generation details',
        UPLOADED,
      ],
    ],
    [
      'several matching outputs',
      { sources: [...ORIGINAL, { asset_id: 'second', job_id: null }] },
      true,
      null,
      [
        'Same content as original.png and more',
        IDENTICAL,
        'Generation details',
        UPLOADED,
      ],
    ],
    [
      'a file with no matching output',
      { sources: [] },
      true,
      null,
      ['Generation details', UPLOADED],
    ],
    [
      'a matching output it cannot read',
      { sources: [{ asset_id: 'hidden', job_id: null }] },
      true,
      null,
      ['Generation details', UPLOADED],
    ],
    [
      'a run whose output matches an earlier one',
      { sources: ORIGINAL },
      false,
      RUN,
      [
        'This file is identical to original.png.',
        IDENTICAL_TO_ONE,
        'Generation details',
        'Ran on',
      ],
    ],
    [
      'a file without a run that is not an upload',
      { sources: ORIGINAL },
      false,
      null,
      ['This file is identical to original.png.', IDENTICAL_TO_ONE],
    ],
  ])(
    'shows where %s came from above its generation details',
    async ([, asset, isUpload, job, shown]) => {
      renderSources(
        lineage([], { asset: { ...lineage([]).asset, ...asset }, job }),
        isUpload,
      )

      await vi.waitFor(() => expect(panelLines()).toEqual(shown))
    },
  )

  it('opens the file it names', async () => {
    const user = userEvent.setup()
    const { onOpen } = renderSources(
      lineage([], {
        asset: { ...lineage([]).asset, sources: ORIGINAL },
        job: null,
      }),
      true,
    )

    await user.click(
      await screen.findByRole('button', { name: 'original.png' }),
    )

    expect(onOpen).toHaveBeenCalledWith({
      kind: 'file',
      asset: expect.objectContaining({ id: 'original' }),
    })
  })

  it('offers a retry when the file it came from fails to load', async () => {
    const user = userEvent.setup()
    failedFileReads = 1
    renderSources(
      lineage([], {
        asset: {
          ...lineage([]).asset,
          sources: [{ asset_id: 'broken', job_id: null }],
        },
        job: null,
      }),
      true,
    )

    expect(
      await screen.findByText("History can't load right now"),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(
      await screen.findByRole('button', { name: 'broken.png' }),
    ).toBeInTheDocument()
    expect(panelLines()).toEqual([
      'This file is identical to broken.png.',
      IDENTICAL_TO_ONE,
      'Generation details',
      UPLOADED,
    ])
  })

  it('shows nothing for a file without a run, an upload or an origin', async () => {
    renderSources(lineage([], { job: null }))

    await vi.waitFor(() =>
      expect(
        vi
          .mocked(ingestApiClient.get)
          .mock.calls.some(([url]) => url.endsWith('/lineage')),
      ).toBe(true),
    )
    await vi.waitFor(() => expect(panelLines()).toEqual([]))
  })
})
