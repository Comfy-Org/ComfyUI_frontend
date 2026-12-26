import type { AuthCredential, AuthScheme } from '@comfyorg/api-client/authTypes'
import type {
  AgentThreadListResponse,
  PaginationInfo,
} from '@comfyorg/ingest-types'
import { markErrorReported, reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { withAgentAuth } from '@/platform/auth/agentAuth'
import * as authRejection from '@/platform/auth/authRejection'
import { api } from '@/scripts/api'
import type {
  AgentThreadSummary,
  CloudWorkflowEntry,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { rememberPreviousCredentialForHandoff } from './agentOwnerHandoff'
import { describeAgentRequestFailure } from './agentRequestFailure'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/auth/agentAuth'))

import {
  AgentApiError,
  AgentOwnerHandoffFailedError,
  AgentResponseUnreadableError,
  createAgentRestClient,
  isCredentialNotOwnerRefusal,
  isLoopbackOnlyRefusal,
} from './agentRestClient'
import type { AgentRestClient } from './agentRestClient'

function jsonResponse(
  status: number,
  body: unknown,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function respond(response: Response) {
  vi.mocked(api.fetchApi).mockResolvedValueOnce(response)
}

function respondWithAuthScheme(
  response: Response,
  scheme: AuthScheme,
  credential?: AuthCredential,
) {
  vi.mocked(api.fetchApi).mockImplementationOnce(async (_route, init) => {
    init?.onAuthScheme?.(scheme)
    if (credential) init?.onAuthCredential?.(credential)
    return response
  })
}

function lastCall(): { route: string; init: RequestInit } {
  const [route, init] = vi.mocked(api.fetchApi).mock.calls.at(-1)!
  return { route, init: init ?? {} }
}

/** The tag set of the most recent `reportError` call. */
function reportedTags(): Record<string, unknown> | undefined {
  expect(reportError).toHaveBeenCalledOnce()
  return vi.mocked(reportError).mock.calls.at(-1)?.[1].tags
}

/** The cause of the most recent `reportError` call, which is typed `unknown`. */
function reportedError(): Error {
  const cause = vi.mocked(reportError).mock.calls.at(-1)?.[0]
  if (!(cause instanceof Error)) throw new Error('no Error was reported')
  return cause
}

function agentApiDiagnostics(requestPath: string, requestStatus: number) {
  return {
    request_path: requestPath,
    request_status: requestStatus,
    request_error: 'AgentApiError',
  }
}

function agentApiFingerprint(requestPath: string) {
  return [
    'agent-request-failure',
    'agent_api_auth_rejected',
    requestPath,
    'AgentApiError',
  ]
}

function contentType(init: RequestInit): string | undefined {
  return (init.headers as Record<string, string> | undefined)?.['Content-Type']
}

const makeClient = createAgentRestClient

async function retryAfterSeconds(
  header: string | null,
): Promise<number | undefined> {
  respond(
    jsonResponse(
      503,
      { error: 'unavailable' },
      header === null ? undefined : { 'Retry-After': header },
    ),
  )

  try {
    await makeClient().postMessage('thread-1', { content: 'hi' })
    throw new Error('Expected postMessage to reject')
  } catch (error) {
    if (!(error instanceof AgentApiError)) throw error
    return error.retryAfterSeconds
  }
}

const turnAccepted = {
  message_id: 'm1',
  thread_id: 't1',
  workflow_id: 'w1',
}

// `mockReset` does not touch plain fields, so a socket id set by one test would
// otherwise leak into the next.
beforeEach(() => {
  vi.mocked(api).clientId = undefined
})

describe('agentRestClient route + method', () => {
  it('postMessage targets the literal "new" thread path to open a thread', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('new', { content: 'hi' })

    const { route, init } = lastCall()
    expect(route).toBe('/agent/threads/new/messages')
    expect(init.method).toBe('POST')
  })

  it('percent-encodes a hostile thread id instead of retargeting the path', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1/x', { content: 'hi' })

    expect(lastCall().route).toBe('/agent/threads/t1%2Fx/messages')
  })

  it.for<
    [
      string,
      Parameters<AgentRestClient['postMessage']>[1]['workflowReferences'],
    ]
  >([
    ['omitted references', undefined],
    ['an empty reference list', []],
    ['one reference', [{ workflow_id: 'ref', name: 'Reference' }]],
  ])(
    'serializes explicit workflow references independently of open tabs: %s',
    async ([, workflowReferences]) => {
      respond(jsonResponse(202, turnAccepted))
      const input = {
        content: 'compare',
        workflowId: 'target',
        tabs: { open_tabs: [{ workflow_id: 'ordinary', name: 'Ordinary' }] },
        workflowReferences,
      }
      await makeClient().postMessage('new', input)
      const body = JSON.parse(lastCall().init.body as string)
      expect(body.open_tabs).toEqual(input.tabs.open_tabs)
      expect(body.workflow_id).toBe('target')
      if (workflowReferences === undefined)
        expect(body).not.toHaveProperty('workflow_references')
      else expect(body.workflow_references).toEqual(workflowReferences)
    },
  )

  it('getMessages GETs the thread messages path', async () => {
    respond(jsonResponse(200, []))
    await makeClient().getMessages('t7/x')

    const { route, init } = lastCall()
    expect(route).toBe('/agent/threads/t7%2Fx/messages')
    expect(init.method).toBe('GET')
  })

  it('getMessages forwards the caller abort signal to the request', async () => {
    respond(jsonResponse(200, []))
    const { signal } = new AbortController()
    await makeClient().getMessages('t7', { signal })

    expect(lastCall().init.signal).toBe(signal)
  })

  it('gets and puts the run-mode preference using the API contract', async () => {
    const preference = { mode: 'auto_limited' as const, credit_limit: 25 }
    const client: AgentRestClient = createAgentRestClient()
    respond(jsonResponse(200, preference))

    await expect(client.getRunMode()).resolves.toEqual(preference)
    expect(lastCall()).toMatchObject({
      route: '/agent/run-mode',
      init: { method: 'GET' },
    })

    respond(jsonResponse(200, preference))
    await client.putRunMode(preference)
    const { route, init } = lastCall()
    expect(route).toBe('/agent/run-mode')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body as string)).toEqual(preference)
  })

  it('accepts unlimited auto mode with a null credit limit', async () => {
    const preference = { mode: 'auto' as const, credit_limit: null }
    respond(jsonResponse(200, preference))

    await expect(createAgentRestClient().getRunMode()).resolves.toEqual(
      preference,
    )
  })

  it('rejects a non-positive limited mode response', async () => {
    respond(jsonResponse(200, { mode: 'auto_limited', credit_limit: 0 }))

    await expect(createAgentRestClient().getRunMode()).rejects.toThrow()
  })

  it('gets model features with optional thread_id and puts model preferences and thread selections', async () => {
    const features = {
      schema: 1,
      max_age_s: 300,
      enabled: true,
      default_selection: 'default',
      selected: { selection: 'fast', source: 'thread' },
      selections: [
        {
          id: 'default',
          kind: 'option',
          label: 'Default',
          send: { model_id: 'opus-5-5-v1', option_id: 'default' },
        },
        {
          id: 'fast',
          kind: 'option',
          label: 'Fast',
          send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' },
        },
      ],
      unknown_server_field: true,
    }
    const client = createAgentRestClient()

    respond(jsonResponse(200, features))
    await expect(client.getModelFeatures()).resolves.toMatchObject({
      ok: true,
      value: {
        enabled: true,
        default_selection: 'default',
      },
    })
    expect(lastCall()).toMatchObject({
      route: '/agent/features',
      init: { method: 'GET' },
    })

    respond(jsonResponse(200, features))
    await client.getModelFeatures({ threadId: 't1/x' })
    expect(lastCall()).toMatchObject({
      route: '/agent/features?thread_id=t1%2Fx',
      init: { method: 'GET' },
    })

    const sendPayload = {
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    }
    respond(jsonResponse(200, { selection: 'fast' }))
    await expect(client.putModelPreference(sendPayload)).resolves.toEqual({
      ok: true,
      value: { selection: 'fast' },
    })
    expect(lastCall().route).toBe('/agent/model-preference')
    expect(lastCall().init.method).toBe('PUT')
    expect(JSON.parse(String(lastCall().init.body))).toEqual(sendPayload)

    respond(jsonResponse(200, { selection: 'fast' }))
    await expect(
      client.putThreadModelSelection('t1/x', sendPayload),
    ).resolves.toEqual({ ok: true, value: { selection: 'fast' } })
    expect(lastCall().route).toBe('/agent/threads/t1%2Fx/model-selection')
    expect(lastCall().init.method).toBe('PUT')
    expect(JSON.parse(String(lastCall().init.body))).toEqual(sendPayload)

    respond(jsonResponse(503, { error: 'unavailable' }))
    await expect(client.getModelFeatures()).resolves.toMatchObject({
      ok: false,
      cause: expect.objectContaining({ status: 503 }),
    })

    const broken503 = new Response(null, {
      status: 503,
      headers: { 'Retry-After': '12' },
    })
    vi.spyOn(broken503, 'text').mockRejectedValueOnce(
      new TypeError('stream interrupted'),
    )
    respond(broken503)
    await expect(client.getModelFeatures()).resolves.toMatchObject({
      ok: false,
      cause: expect.objectContaining({ status: 503, retryAfterSeconds: 12 }),
    })

    respond(
      jsonResponse(422, {
        code: 'model_unavailable',
        error: 'model not available',
      }),
    )
    await expect(client.putModelPreference(sendPayload)).resolves.toMatchObject(
      {
        ok: false,
        cause: expect.objectContaining({ status: 422 }),
      },
    )

    respond(jsonResponse(404, { error: 'not found' }))
    await expect(
      client.putThreadModelSelection('t1', sendPayload),
    ).resolves.toMatchObject({
      ok: false,
      cause: expect.objectContaining({ status: 404 }),
    })

    const callsBeforeInvalid = vi.mocked(api.fetchApi).mock.calls.length
    await expect(
      client.putModelPreference({ model_id: '' }),
    ).resolves.toMatchObject({
      ok: false,
      cause: expect.objectContaining({ name: 'ZodError' }),
    })
    await expect(
      client.putThreadModelSelection('t1', {
        model_id: '',
      }),
    ).resolves.toMatchObject({
      ok: false,
      cause: expect.objectContaining({ name: 'ZodError' }),
    })
    expect(vi.mocked(api.fetchApi).mock.calls.length).toBe(callsBeforeInvalid)
  })

  it('accepts lenient OpenAPI model features with missing optional fields and unknown keys', async () => {
    const client = createAgentRestClient()

    respond(jsonResponse(200, { enabled: false, future_flag: 'v2' }))
    await expect(client.getModelFeatures()).resolves.toMatchObject({
      ok: true,
      value: { enabled: false },
    })

    respond(
      jsonResponse(200, {
        enabled: true,
        groups: [{ id: 'recommended', label: 'Recommended', extra_group: 1 }],
        selected: {
          selection: 'default',
          source: 'workspace_default',
          extra_selected: true,
        },
        selections: [
          {
            id: 'default',
            label: 'Default',
            cost_tier: 4,
            extra_selection: 'ignored',
            send: { model_id: 'opus-5-5-v1' },
          },
        ],
        unknown_root: { nested: true },
      }),
    )
    await expect(client.getModelFeatures()).resolves.toMatchObject({
      ok: true,
      value: {
        enabled: true,
        selected: { selection: 'default', source: 'workspace_default' },
        selections: [
          {
            id: 'default',
            label: 'Default',
            cost_tier: 4,
            send: { model_id: 'opus-5-5-v1' },
          },
        ],
      },
    })

    respond(jsonResponse(200, { selection: 'default' }))
    await expect(
      client.putModelPreference({ model_id: 'opus-5-5-v1' }),
    ).resolves.toEqual({
      ok: true,
      value: { selection: 'default' },
    })
  })

  it('cancelMessage POSTs the cancel path with an empty JSON body', async () => {
    respond(jsonResponse(202, { status: 'cancelling' }))
    await makeClient().cancelMessage('t7/x', 'm3/y')

    const { route, init } = lastCall()
    expect(route).toBe('/agent/threads/t7%2Fx/messages/m3%2Fy/cancel')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{}')
  })

  it('answerAsk POSTs the selected option to the encoded ask path', async () => {
    respond(jsonResponse(202, { status: 'answered' }))
    await makeClient().answerAsk('t7/x', 'turn-1:call/1', { selected: ['run'] })

    const { route, init } = lastCall()
    expect(route).toBe('/agent/threads/t7%2Fx/asks/turn-1%3Acall%2F1/answer')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ selected: ['run'] })
  })

  it('answerAsk sends free text as other_text alongside the chosen ids', async () => {
    respond(jsonResponse(202, { status: 'answered' }))
    await makeClient().answerAsk('t7', 'ask-1', {
      selected: ['a'],
      other_text: 'something else',
    })

    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      selected: ['a'],
      other_text: 'something else',
    })
  })

  it.for([
    {
      name: 'a status-only 202 from an older backend',
      body: { status: 'answered' },
    },
    {
      name: 'a 202 that reports the committed answer',
      body: { status: 'answered', selected: ['run'] },
    },
  ])('answerAsk accepts $name', async ({ body }) => {
    respond(jsonResponse(202, body))

    await expect(
      makeClient().answerAsk('t7', 'ask-1', { selected: ['run'] }),
    ).resolves.toEqual(body)
  })

  it('listCloudWorkflows GETs the paginated workflows path until has_more is false', async () => {
    const page = (
      offset: number,
      data: CloudWorkflowEntry[],
      hasMore: boolean,
      nextCursor?: string,
    ) =>
      jsonResponse(200, {
        data,
        pagination: {
          offset,
          limit: 100,
          total: data.length,
          has_more: hasMore,
          next_cursor: nextCursor,
        },
      })
    respond(page(0, [{ id: 'wf-1', name: 'one' }], true, 'next page'))
    respond(page(1, [{ id: 'wf-2', name: 'two' }], false))

    const listing = await makeClient().listCloudWorkflows()

    expect(vi.mocked(api.fetchApi).mock.calls[0][0]).toBe(
      '/workflows?limit=100',
    )
    expect(vi.mocked(api.fetchApi).mock.calls[1][0]).toBe(
      '/workflows?limit=100&after=next%20page',
    )
    expect(listing.entries.map((w) => w.id)).toEqual(['wf-1', 'wf-2'])
    // The walk reached a page that said so, which is the only thing that lets a
    // caller read an absent id as evidence.
    expect(listing.complete).toBe(true)
  })

  it('listCloudWorkflows narrows the listing to a name when given one', async () => {
    respond(
      jsonResponse(200, {
        data: [{ id: 'wf-1', name: 'Portrait & Co' }],
        pagination: { offset: 0, limit: 100, total: 1, has_more: false },
      }),
    )

    const listing = await makeClient().listCloudWorkflows({
      name: 'Portrait & Co',
    })

    expect(vi.mocked(api.fetchApi).mock.calls[0][0]).toBe(
      '/workflows?name=Portrait%20%26%20Co&limit=100',
    )
    expect(listing).toEqual({
      entries: [{ id: 'wf-1', name: 'Portrait & Co' }],
      complete: true,
    })
  })

  describe('listCloudWorkflows offset paging (Cloud sends no cursor)', () => {
    const offsetPage = (
      offset: number,
      ids: string[],
      hasMore: boolean,
      total = 3,
    ) =>
      jsonResponse(200, {
        data: ids.map((id) => ({ id, name: id })),
        pagination: { offset, limit: 100, total, has_more: hasMore },
      })

    it('re-reads the last row of each page so a shift cannot go unseen', async () => {
      respond(offsetPage(0, ['wf-1', 'wf-2'], true))
      respond(offsetPage(1, ['wf-2', 'wf-3'], false))

      const listing = await makeClient().listCloudWorkflows()

      expect(
        vi.mocked(api.fetchApi).mock.calls.map(([route]) => route),
      ).toEqual(['/workflows?limit=100', '/workflows?limit=100&offset=1'])
      expect(listing.entries.map(({ id }) => id)).toEqual([
        'wf-1',
        'wf-2',
        'wf-3',
      ])
      expect(listing.complete).toBe(true)
    })

    // PR #24817 review: Cloud has no snapshot and no stable sort, so a
    // workflow deleted or created mid-walk shifts later rows. A listing that
    // may have skipped a row must not claim to be complete: callers read
    // "complete" as proof a workflow is gone or a name is unique.
    it.for([
      {
        name: 'a row deleted before the boundary',
        next: offsetPage(1, ['wf-3'], false, 2),
      },
      {
        name: 'a row deleted with the total unchanged',
        next: offsetPage(1, ['wf-3', 'wf-4'], false),
      },
      {
        name: 'a row inserted before the boundary',
        next: offsetPage(1, ['wf-1', 'wf-2', 'wf-3'], false, 4),
      },
      {
        name: 'a changed total',
        next: offsetPage(1, ['wf-2', 'wf-3'], false, 4),
      },
      {
        name: 'a repeated row',
        next: offsetPage(1, ['wf-2', 'wf-1', 'wf-3'], false),
      },
      { name: 'a page with no new rows', next: offsetPage(1, ['wf-2'], true) },
      { name: 'an empty page', next: offsetPage(1, [], true) },
    ])('reports $name as incomplete', async ({ next }) => {
      respond(offsetPage(0, ['wf-1', 'wf-2'], true))
      respond(next)

      const listing = await makeClient().listCloudWorkflows()

      expect(api.fetchApi).toHaveBeenCalledTimes(2)
      expect(listing.entries.map(({ id }) => id)).toEqual(['wf-1', 'wf-2'])
      expect(listing.complete).toBe(false)
    })

    // PM-2754: one page at a time, a large library outlasts the pre-send wait.
    function holdPages() {
      const held = new Map<string, (response: Response) => void>()
      const signals = new Map<string, AbortSignal>()
      vi.mocked(api.fetchApi).mockImplementation(
        (route, init) =>
          new Promise<Response>((resolve, reject) => {
            held.set(route, resolve)
            const signal = init?.signal
            if (!signal) return
            signals.set(route, signal)
            signal.addEventListener('abort', () => reject(signal.reason))
          }),
      )
      return {
        signalFor: (offset: number) =>
          signals.get(`/workflows?limit=100&offset=${offset}`)!,
        requested: () => [...held.keys()],
        async answer(offset: number, response: Response) {
          const route =
            offset === 0
              ? '/workflows?limit=100'
              : `/workflows?limit=100&offset=${offset}`
          await vi.waitFor(() => expect(held.has(route)).toBe(true))
          held.get(route)!(response)
        },
      }
    }
    const pageAt = (offset: number, total: number) =>
      offsetPage(
        offset,
        [0, 1, 2].map((i) => `wf-${offset + i}`),
        offset + 3 < total,
        total,
      )

    it('requests four later pages at a time and lists them in order', async () => {
      const pages = holdPages()
      const listing = makeClient().listCloudWorkflows()

      await pages.answer(0, pageAt(0, 13))
      await vi.waitFor(() => expect(pages.requested()).toHaveLength(5))
      for (const offset of [8, 6, 4, 2])
        await pages.answer(offset, pageAt(offset, 13))
      await pages.answer(10, pageAt(10, 13))

      const { entries, complete } = await listing
      expect(entries.map(({ id }) => id)).toEqual(
        Array.from({ length: 13 }, (_, i) => `wf-${i}`),
      )
      expect(complete).toBe(true)
      expect(pages.requested()).toHaveLength(6)
    })

    it('reports a shift seen by a page requested early as incomplete', async () => {
      const pages = holdPages()
      const listing = makeClient().listCloudWorkflows()

      await pages.answer(0, pageAt(0, 7))
      await pages.answer(4, pageAt(4, 7))
      await pages.answer(2, offsetPage(2, ['wf-3', 'wf-4'], true, 7))

      const { entries, complete } = await listing
      expect(entries.map(({ id }) => id)).toEqual(['wf-0', 'wf-1', 'wf-2'])
      expect(complete).toBe(false)
    })

    it('reads ahead again from the offsets a short page moved to', async () => {
      const pages = holdPages()
      const listing = makeClient().listCloudWorkflows()

      await pages.answer(0, pageAt(0, 13))
      await pages.answer(2, offsetPage(2, ['wf-2', 'wf-3'], true, 13))
      await pages.answer(3, offsetPage(3, ['wf-3', 'wf-4'], true, 13))
      // PR #25193 review: the new plan still needs 4, 6 and 8, so they stay.
      for (const offset of [4, 6, 8])
        expect(pages.signalFor(offset).aborted).toBe(false)
      for (const offset of [4, 5, 6, 7, 8, 9, 10, 11])
        await pages.answer(
          offset,
          offsetPage(
            offset,
            [`wf-${offset}`, `wf-${offset + 1}`],
            offset < 11,
            13,
          ),
        )

      await expect(listing).resolves.toMatchObject({ complete: true })
      const routes = vi.mocked(api.fetchApi).mock.calls.map(([route]) => route)
      expect(routes).toHaveLength(new Set(routes).size)
    })

    // PR #25193 review: a plan made after page k may only cover the pages
    // the walk will still read before its MAX_LIST_PAGES stop.
    it('never reads ahead past the page limit after replanning', async () => {
      vi.mocked(api.fetchApi).mockImplementation(async (route) => {
        const offset = Number(
          new URL(route, 'http://test').searchParams.get('offset') ?? 0,
        )
        const length = offset < 98 ? 3 : 2
        return offsetPage(
          offset,
          Array.from({ length }, (_, i) => `wf-${offset + i}`),
          true,
          1_000_000,
        )
      })

      const listing = await makeClient().listCloudWorkflows()

      expect(listing.complete).toBe(false)
      // Pages 1-50 step by 2 to offset 98; pages 51-100 step by 1 from 99.
      const offsets = vi
        .mocked(api.fetchApi)
        .mock.calls.map(([route]) =>
          Number(new URL(route, 'http://test').searchParams.get('offset') ?? 0),
        )
      expect(Math.max(...offsets)).toBe(148)
    })

    // PR #25193 review: a page longer than the planned stride skips offsets.
    it('aborts planned pages a long page skipped past', async () => {
      const pages = holdPages()
      const listing = makeClient().listCloudWorkflows()

      await pages.answer(0, pageAt(0, 13))
      await pages.answer(
        2,
        offsetPage(
          2,
          [2, 3, 4, 5, 6].map((i) => `wf-${i}`),
          true,
          13,
        ),
      )

      await vi.waitFor(() => expect(pages.signalFor(4).aborted).toBe(true))
      expect(pages.signalFor(6).aborted).toBe(false)
      await vi.waitFor(() =>
        expect(pages.requested()).toContain('/workflows?limit=100&offset=10'),
      )
      for (const offset of [6, 8, 10])
        await pages.answer(offset, pageAt(offset, 13))

      await expect(listing).resolves.toMatchObject({ complete: true })
    })

    it('never requests a queued page a long page skipped past', async () => {
      const pages = holdPages()
      const listing = makeClient().listCloudWorkflows()

      await pages.answer(0, pageAt(0, 13))
      await pages.answer(2, offsetPage(2, ['wf-2', 'wf-3'], true, 13))
      await pages.answer(
        3,
        offsetPage(
          3,
          [3, 4, 5, 6].map((i) => `wf-${i}`),
          true,
          13,
        ),
      )

      await vi.waitFor(() =>
        expect(pages.requested()).toContain('/workflows?limit=100&offset=7'),
      )
      expect(pages.requested()).not.toContain('/workflows?limit=100&offset=5')
      for (const offset of [6, 8, 10])
        await pages.answer(offset, pageAt(offset, 13))

      await expect(listing).resolves.toMatchObject({ complete: true })
    })

    it('aborts the pages read ahead when the walk stops early', async () => {
      const pages = holdPages()
      const listing = makeClient().listCloudWorkflows()

      await pages.answer(0, pageAt(0, 13))
      await pages.answer(2, offsetPage(2, ['wf-9'], true, 13))

      await expect(listing).resolves.toMatchObject({ complete: false })
      for (const offset of [4, 6, 8])
        expect(pages.signalFor(offset).aborted).toBe(true)
    })

    it('aborts the pages read ahead when the caller aborts', async () => {
      const pages = holdPages()
      const controller = new AbortController()
      const listing = makeClient().listCloudWorkflows({
        signal: controller.signal,
      })

      await pages.answer(0, pageAt(0, 13))
      await vi.waitFor(() => expect(pages.requested()).toHaveLength(5))
      controller.abort()

      for (const offset of [2, 4, 6, 8])
        expect(pages.signalFor(offset).aborted).toBe(true)
      await expect(listing).rejects.toBe(controller.signal.reason)
    })

    it('waits for the earlier page when a later one fails first', async () => {
      const pages = holdPages()
      const listing = makeClient().listCloudWorkflows()

      await pages.answer(0, pageAt(0, 7))
      await pages.answer(4, jsonResponse(503, {}))
      await pages.answer(2, pageAt(2, 7))

      const { entries, complete } = await listing
      expect(entries.map(({ id }) => id)).toEqual(
        Array.from({ length: 5 }, (_, i) => `wf-${i}`),
      )
      expect(complete).toBe(false)
    })

    it('stops an endless walk at the page limit', async () => {
      vi.mocked(api.fetchApi).mockImplementation(async (route) => {
        const offset = Number(
          new URL(route, 'http://test').searchParams.get('offset') ?? 0,
        )
        return offsetPage(
          offset,
          [`wf-${offset}`, `wf-${offset + 1}`],
          true,
          1_000_000,
        )
      })

      const listing = await makeClient().listCloudWorkflows()

      expect(api.fetchApi).toHaveBeenCalledTimes(100)
      expect(listing.complete).toBe(false)
    })

    it('stops walking when a superseded caller aborts', async () => {
      const controller = new AbortController()
      vi.mocked(api.fetchApi).mockImplementationOnce(async () => {
        controller.abort()
        return offsetPage(0, ['wf-1', 'wf-2'], true)
      })

      await expect(
        makeClient().listCloudWorkflows({ signal: controller.signal }),
      ).rejects.toBeDefined()
      expect(api.fetchApi).toHaveBeenCalledTimes(1)
    })

    it.for([
      {
        name: 'a network failure',
        cause: () => new TypeError('Failed to fetch'),
      },
      {
        name: 'a server error',
        cause: () => jsonResponse(503, { message: 'unavailable' }),
      },
    ])(
      'keeps the pages already read when a later page hits $name',
      async ({ cause }) => {
        respond(offsetPage(0, ['wf-1', 'wf-2'], true))
        const failure = cause()
        if (failure instanceof Response) respond(failure)
        else vi.mocked(api.fetchApi).mockRejectedValueOnce(failure)

        const listing = await makeClient().listCloudWorkflows()

        expect(listing.entries.map(({ id }) => id)).toEqual(['wf-1', 'wf-2'])
        expect(listing.complete).toBe(false)
        expect(reportError).toHaveBeenCalledWith(expect.anything(), {
          surface: 'agent',
          errorType: 'agent_cloud_workflow_later_page_failed',
        })
      },
    )

    // An expired token or a malformed page is not a partial success: the
    // listing fails the same way a first-page failure does.
    it.for([
      { name: 'an auth rejection', response: () => jsonResponse(401, {}) },
      { name: 'a rate limit', response: () => jsonResponse(429, {}) },
      {
        name: 'an unreadable page',
        response: () => jsonResponse(200, { data: 'not a list' }),
      },
    ])(
      'fails the listing when a later page hits $name',
      async ({ response }) => {
        respond(offsetPage(0, ['wf-1', 'wf-2'], true))
        respond(response())

        await expect(makeClient().listCloudWorkflows()).rejects.toBeDefined()
        expect(reportError).not.toHaveBeenCalledWith(expect.anything(), {
          surface: 'agent',
          errorType: 'agent_cloud_workflow_later_page_failed',
        })
      },
    )
  })

  it('stops when pagination cycles through previously seen cursors', async () => {
    for (const cursor of ['a', 'b', 'a']) {
      respond(
        jsonResponse(200, {
          data: [],
          pagination: {
            offset: 0,
            limit: 100,
            total: 0,
            has_more: true,
            next_cursor: cursor,
          },
        }),
      )
    }
    const listing = await makeClient().listCloudWorkflows()
    expect(api.fetchApi).toHaveBeenCalledTimes(3)
    expect(listing.complete).toBe(false)
  })

  it('preserves workflow-list rejection after a successful first page', async () => {
    respond(
      jsonResponse(200, {
        data: [{ id: 'wf-1', name: 'one' }],
        pagination: {
          offset: 0,
          limit: 100,
          total: 2,
          has_more: true,
          next_cursor: 'page-2',
        },
      }),
    )
    const cause = new TypeError('Failed to fetch')
    vi.mocked(api.fetchApi).mockRejectedValueOnce(cause)

    await expect(makeClient().listCloudWorkflows()).rejects.toBe(cause)
  })

  it('includes saved workflows beyond the fifth page', async () => {
    for (let page = 0; page < 6; page++) {
      respond(
        jsonResponse(200, {
          data: [{ id: `wf-${page}`, name: `Workflow ${page}` }],
          pagination: {
            offset: page,
            limit: 100,
            total: 6,
            has_more: page < 5,
            next_cursor: `page-${page + 1}`,
          },
        }),
      )
    }
    const listing = await makeClient().listCloudWorkflows()
    expect(listing.entries.map(({ id }) => id)).toEqual([
      'wf-0',
      'wf-1',
      'wf-2',
      'wf-3',
      'wf-4',
      'wf-5',
    ])
    expect(listing.complete).toBe(true)
  })
})

describe('listThreads pagination', () => {
  function threadPage(
    ids: string[],
    { has_more, next_cursor }: Pick<PaginationInfo, 'has_more' | 'next_cursor'>,
  ): Response {
    const threads: AgentThreadSummary[] = ids.map((id) => ({
      id,
      title: id,
      preview: '',
      workflow_id: '',
      status: 'active',
      message_count: 1,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
      last_message_at: '2026-10-01T00:00:00Z',
    }))
    return jsonResponse(200, {
      threads,
      pagination: { offset: 0, limit: 100, total: 0, has_more, next_cursor },
    } satisfies AgentThreadListResponse)
  }

  it('follows next_cursor at the maximum page size until has_more is false', async () => {
    respond(
      threadPage(['th-1', 'th-2'], {
        has_more: true,
        next_cursor: 'next page',
      }),
    )
    respond(threadPage(['th-3'], { has_more: false }))

    const result = await makeClient().listThreads()

    expect(vi.mocked(api.fetchApi).mock.calls.map(([route]) => route)).toEqual([
      '/agent/threads?limit=100',
      '/agent/threads?limit=100&after=next%20page',
    ])
    expect(result).toMatchObject({
      status: 'complete',
      threads: [{ id: 'th-1' }, { id: 'th-2' }, { id: 'th-3' }],
    })
  })

  it('filters every page by workflow id', async () => {
    respond(
      threadPage(['th-new'], { has_more: true, next_cursor: 'older page' }),
    )
    respond(threadPage(['th-old'], { has_more: false }))

    const result = await makeClient().listThreads({ workflowId: 'wf/one' })

    expect(vi.mocked(api.fetchApi).mock.calls.map(([route]) => route)).toEqual([
      '/agent/threads?workflow_id=wf%2Fone&limit=100',
      '/agent/threads?workflow_id=wf%2Fone&limit=100&after=older%20page',
    ])
    expect(result).toMatchObject({
      status: 'complete',
      threads: [{ id: 'th-new' }, { id: 'th-old' }],
    })
  })

  it.for([
    {
      reason: 'missing_cursor',
      ids: ['th-1'],
      pages: () => [threadPage(['th-1'], { has_more: true })],
    },
    {
      reason: 'repeated_cursor',
      ids: ['th-1', 'th-2'],
      pages: () => [
        threadPage(['th-1'], { has_more: true, next_cursor: 'a' }),
        threadPage(['th-2'], { has_more: true, next_cursor: 'a' }),
      ],
    },
  ])(
    'returns $reason with the threads it did fetch when paging stops before the last page',
    async ({ reason, ids, pages }) => {
      pages().forEach(respond)

      await expect(makeClient().listThreads()).resolves.toMatchObject({
        status: 'incomplete',
        reason,
        threads: ids.map((id) => ({ id })),
      })
    },
  )

  it('lists a repeated page once when every cursor answers with page 1', async () => {
    const page1 = () =>
      threadPage(['th-1', 'th-2'], {
        has_more: true,
        next_cursor: 'a',
      })
    respond(page1())
    respond(page1())

    await expect(makeClient().listThreads()).resolves.toEqual({
      status: 'incomplete',
      reason: 'repeated_cursor',
      threads: [
        expect.objectContaining({ id: 'th-1' }),
        expect.objectContaining({ id: 'th-2' }),
      ],
    })
  })

  it('passes the caller abort signal to every page request', async () => {
    respond(threadPage(['th-1'], { has_more: true, next_cursor: 'page-2' }))
    respond(threadPage(['th-2'], { has_more: false }))
    const { signal } = new AbortController()

    await makeClient().listThreads({ signal })

    expect(
      vi.mocked(api.fetchApi).mock.calls.map(([, init]) => init?.signal),
    ).toEqual([signal, signal])
  })

  it('returns the threads already fetched when a later page fails', async () => {
    respond(threadPage(['th-1'], { has_more: true, next_cursor: 'page-2' }))
    respond(jsonResponse(503, { error: 'unavailable' }))

    await expect(makeClient().listThreads()).resolves.toEqual({
      status: 'incomplete',
      reason: 'request_failed',
      threads: [expect.objectContaining({ id: 'th-1' })],
    })
  })
  it.for([
    {
      name: 'invalid JSON',
      response: () => new Response('{'),
      error: 'AgentResponseUnreadableError',
    },
    {
      name: 'invalid schema',
      response: () => jsonResponse(200, {}),
      error: 'ZodError',
    },
  ])('returns a failure for $name', async ({ response, error }) => {
    respond(response())

    await expect(makeClient().listThreads()).resolves.toEqual({
      status: 'failed',
      cause: expect.objectContaining({ name: error }),
    })
  })

  it('returns the transport failure as data', async () => {
    const cause = new TypeError('Failed to fetch')
    vi.mocked(api.fetchApi).mockRejectedValueOnce(cause)

    await expect(makeClient().listThreads()).resolves.toEqual({
      status: 'failed',
      cause,
    })
  })

  it('does not start a cancelled listing', async () => {
    const controller = new AbortController()
    controller.abort()
    respond(threadPage([], { has_more: false }))

    await expect(
      makeClient().listThreads({ signal: controller.signal }),
    ).resolves.toEqual({
      status: 'aborted',
    })
    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it('does not request another page after cancellation during a page read', async () => {
    const controller = new AbortController()
    vi.mocked(api.fetchApi).mockImplementationOnce(async () => {
      controller.abort()
      return threadPage(['th-1'], { has_more: true, next_cursor: 'page-2' })
    })
    respond(threadPage([], { has_more: false }))

    await expect(
      makeClient().listThreads({ signal: controller.signal }),
    ).resolves.toEqual({
      status: 'aborted',
    })
    expect(api.fetchApi).toHaveBeenCalledTimes(1)
  })
})

describe('getIdentity', () => {
  it('reads the identity the agent authenticated this client as', async () => {
    respond(
      jsonResponse(200, { workspace_id: 'w-local', user_id: 'local-user' }),
    )

    const identity = await makeClient().getIdentity()

    expect(identity).toEqual({ userId: 'local-user' })
    expect(lastCall().route).toBe('/agent/identity')
  })

  it('rejects a malformed identity rather than returning a partial one', async () => {
    respond(jsonResponse(200, { workspace_id: 'w-local', user_id: '' }))

    await expect(makeClient().getIdentity()).rejects.toThrow()
  })
})

// The one read that can tell a live version-less draft from a deleted
// workflow: cloud's `GetByID` excludes soft-deleted rows but, unlike `List`,
// not version-less ones.
describe('getCloudWorkflow', () => {
  it('GETs the encoded single-workflow path and returns the row', async () => {
    respond(
      jsonResponse(200, {
        id: 'wf/1',
        latest_version: 0,
        created_by: 'user-1',
        created_at: '2026-09-11T10:00:00Z',
        updated_at: '2026-09-11T10:00:00Z',
      }),
    )

    const row = await makeClient().getCloudWorkflow('wf/1')

    const { route, init } = lastCall()
    expect(route).toBe('/workflows/wf%2F1')
    expect(init.method).toBe('GET')
    // A draft that no save or run has promoted is live and reads version 0.
    expect(row.latest_version).toBe(0)
  })

  it.for([403, 404, 500])(
    'rejects with status %i so a 404 can be told from a refusal',
    async (status) => {
      respond(jsonResponse(status, { error: 'nope' }))

      await expect(makeClient().getCloudWorkflow('wf-1')).rejects.toMatchObject(
        {
          name: 'AgentApiError',
          status,
        },
      )
    },
  )
})

describe('getWorkflowSidebarFile', () => {
  it('GETs the encoded sidebar-file path and returns its workflow path', async () => {
    respond(
      jsonResponse(200, {
        path: 'workflows/projects/saved.json',
        modified: 1_793_000_000_000,
        size: 456,
      }),
    )

    await expect(makeClient().getWorkflowSidebarFile('wf/1')).resolves.toEqual({
      path: 'workflows/projects/saved.json',
    })

    const { route, init } = lastCall()
    expect(route).toBe('/workflows/wf%2F1/sidebar-file')
    expect(init.method).toBe('GET')
  })

  it.for([404, 409, 500])(
    'rejects with status %i so unavailable and failed lookups stay distinct',
    async (status) => {
      respond(jsonResponse(status, { error: 'nope' }))

      await expect(
        makeClient().getWorkflowSidebarFile('wf-1'),
      ).rejects.toMatchObject({ name: 'AgentApiError', status })
    },
  )
})

describe('getWorkflowDraft', () => {
  it('GETs the agent draft by encoded workflow id and returns its content', async () => {
    const content = { nodes: [], links: [], version: 0.4 }
    respond(jsonResponse(200, { content, version: 7 }))

    await expect(makeClient().getWorkflowDraft('wf/1')).resolves.toEqual(
      content,
    )

    const { route, init } = lastCall()
    expect(route).toBe('/agent/draft?workflow_id=wf%2F1')
    expect(init.method).toBe('GET')
  })

  it('rejects a missing draft with status 404', async () => {
    respond(jsonResponse(404, { error: 'no draft' }))

    await expect(makeClient().getWorkflowDraft('wf-1')).rejects.toMatchObject({
      name: 'AgentApiError',
      status: 404,
    })
  })
})

describe('getWorkflowContent', () => {
  it('GETs the encoded content path and returns the workflow JSON', async () => {
    const workflowJson = { nodes: [{ id: 1 }], links: [], version: 0.4 }
    respond(
      jsonResponse(200, {
        id: 'v-1',
        version: 2,
        created_by: 'user-1',
        created_at: '2026-09-11T10:00:00Z',
        workflow_json: workflowJson,
      }),
    )

    await expect(makeClient().getWorkflowContent('wf/1')).resolves.toEqual(
      workflowJson,
    )

    const { route, init } = lastCall()
    expect(route).toBe('/workflows/wf%2F1/content')
    expect(init.method).toBe('GET')
  })
})

describe('postMessage wire body', () => {
  const buildVersion = `${__COMFYUI_FRONTEND_VERSION__}+${__COMFYUI_FRONTEND_COMMIT__}`

  it('uses snake_case workflow_id and includes only the keys provided plus the build', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', {
      content: 'build it',
      workflowId: 'wf-9',
      selection: { nodeId: 3 },
      attachments: ['a1'],
    })

    const { init } = lastCall()
    const parsed = JSON.parse(init.body as string) as Record<string, unknown>
    expect(parsed).toEqual({
      content: 'build it',
      ask_kinds: ['run_approval', 'ask_user', 'delete_approval', 'paused'],
      workflow_id: 'wf-9',
      selection: { nodeId: 3 },
      attachments: ['a1'],
      client_version: buildVersion,
    })
    expect(contentType(init)).toBe('application/json')
  })

  it('sends a plain canvas selection as canvas_selection, apart from selection', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', {
      content: 'what is this',
      canvasSelection: { node_ids: ['7'], workflow_id: 'wf-9' },
    })

    const parsed = JSON.parse(String(lastCall().init.body)) as Record<
      string,
      unknown
    >
    expect(parsed.canvas_selection).toEqual({
      node_ids: ['7'],
      workflow_id: 'wf-9',
    })
    expect(parsed).not.toHaveProperty('selection')
  })

  it('sends current_tab_unbound when the turn comes from a tab with no workflow', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', {
      content: 'add a node',
      currentTabUnbound: true,
    })

    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      content: 'add a node',
      ask_kinds: ['run_approval', 'ask_user', 'delete_approval', 'paused'],
      current_tab_unbound: true,
      client_version: buildVersion,
    })
  })

  it('omits absent optionals rather than sending them as undefined keys', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', { content: 'just text' })

    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      content: 'just text',
      ask_kinds: ['run_approval', 'ask_user', 'delete_approval', 'paused'],
      client_version: buildVersion,
    })
  })

  // The id this send already reports on app:agent_message_sent has to reach the
  // server, which echoes it onto agent_turn_started. Without it on the wire the
  // message -> turn step of the activation funnel is countable but not
  // attributable, and nothing else fails loudly - so assert the wire key.
  it('sends client_message_id so the turn can be joined back to this message', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', {
      content: 'build it',
      clientMessageId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    })

    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      content: 'build it',
      ask_kinds: ['run_approval', 'ask_user', 'delete_approval', 'paused'],
      client_message_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      client_version: buildVersion,
    })
  })

  it('omits client_message_id when the caller has none', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', { content: 'build it' })

    expect(
      Object.keys(JSON.parse(String(lastCall().init.body)) as object),
    ).not.toContain('client_message_id')
  })

  it('sends model_selection when provided and omits it when absent', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', {
      content: 'build it',
      modelSelection: {
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast',
      },
    })
    expect(JSON.parse(String(lastCall().init.body))).toMatchObject({
      model_selection: {
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast',
      },
    })

    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', { content: 'build it' })
    expect(
      Object.keys(JSON.parse(String(lastCall().init.body)) as object),
    ).not.toContain('model_selection')
  })

  // ComfyUI delivers a prompt's execution events only to the socket that
  // submitted it, so a local run the agent starts on our behalf has to be
  // submitted as THIS tab or the canvas shows no node highlights, no progress
  // and no outputs for it (PM-1875). Nothing else carries the id to the server.
  it("sends this tab's socket id so agent runs reach this canvas", async () => {
    vi.mocked(api).clientId = 'tab-socket-id'
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', { content: 'run it' })

    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      content: 'run it',
      ask_kinds: ['run_approval', 'ask_user', 'delete_approval', 'paused'],
      client_id: 'tab-socket-id',
      client_version: buildVersion,
    })
  })

  it('omits client_id before the socket has reported one', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', { content: 'run it' })

    expect(
      Object.keys(JSON.parse(String(lastCall().init.body)) as object),
    ).not.toContain('client_id')
  })

  it('sends draft.content when a draft is provided', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', {
      content: "what's on my canvas",
      draft: { content: { nodes: [{ id: 1, type: 'LoadImage' }], links: [] } },
    })

    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      content: "what's on my canvas",
      ask_kinds: ['run_approval', 'ask_user', 'delete_approval', 'paused'],
      draft: { content: { nodes: [{ id: 1, type: 'LoadImage' }], links: [] } },
      client_version: buildVersion,
    })
  })

  it('sends draft.doc_seq beside the content it describes', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', {
      content: 'edit',
      draft: { content: { nodes: [], links: [] }, doc_seq: 12 },
    })

    expect(
      (JSON.parse(String(lastCall().init.body)) as { draft: unknown }).draft,
    ).toEqual({ content: { nodes: [], links: [] }, doc_seq: 12 })
  })

  it('sends only draft.content when the provider hands over a wider snapshot', async () => {
    respond(jsonResponse(202, turnAccepted))
    const snapshotWithVersion = {
      content: { nodes: [{ id: 1, type: 'LoadImage' }], links: [] },
      version: 4,
    }
    await makeClient().postMessage('t1', {
      content: "what's on my canvas",
      draft: snapshotWithVersion,
    })

    const parsed = JSON.parse(String(lastCall().init.body)) as {
      draft: unknown
    }
    expect(parsed.draft).toEqual({
      content: { nodes: [{ id: 1, type: 'LoadImage' }], links: [] },
    })
  })

  it('reports the submitting build in a form the server keeps', async () => {
    respond(jsonResponse(202, turnAccepted))
    await makeClient().postMessage('t1', { content: 'build it' })

    const { client_version } = JSON.parse(String(lastCall().init.body)) as {
      client_version?: string
    }
    expect(client_version).toMatch(/^[A-Za-z0-9.+-]{1,64}$/)
    expect(client_version?.split('+')).toEqual([
      __COMFYUI_FRONTEND_VERSION__,
      __COMFYUI_FRONTEND_COMMIT__,
    ])
  })
})

describe('uploadImage multipart', () => {
  it('posts FormData with the blob appended under "image" with the filename, no manual Content-Type', async () => {
    respond(jsonResponse(200, { name: 'x.png', subfolder: '', type: 'input' }))
    const appendSpy = vi.spyOn(FormData.prototype, 'append')
    const blob = new Blob(['bytes'], { type: 'image/png' })
    const controller = new AbortController()
    await makeClient().uploadImage(blob, 'x.png', controller.signal)

    const { route, init } = lastCall()
    expect(route).toBe('/upload/image')
    expect(init.method).toBe('POST')
    expect(init.body).toBeInstanceOf(FormData)
    expect(init.signal).toBe(controller.signal)
    const [field, sent, name] = appendSpy.mock.calls.at(-1)!
    expect([field, name]).toEqual(['image', 'x.png'])
    expect(sent).toBeInstanceOf(Blob)
    expect(sent.type).toBe('image/png')
    expect(await sent.text()).toBe('bytes')
    expect(contentType(init)).toBeUndefined()
    appendSpy.mockRestore()
  })

  it('sends bytes read up front, not the picked file, so the body cannot be cut short while streaming', async () => {
    respond(jsonResponse(200, { name: 'x.heic', subfolder: '', type: 'input' }))
    const appendSpy = vi.spyOn(FormData.prototype, 'append')
    const file = new File(['photo-bytes'], 'x.heic', { type: 'image/heic' })
    const readSpy = vi.spyOn(file, 'arrayBuffer')

    await makeClient().uploadImage(file, 'x.heic')

    expect(readSpy).toHaveBeenCalledOnce()
    const sent = appendSpy.mock.calls.at(-1)![1]
    expect(sent).not.toBe(file)
    expect(sent.type).toBe('image/heic')
    expect(await sent.text()).toBe('photo-bytes')
    appendSpy.mockRestore()
  })

  it('sends nothing when the upload is cancelled while the file is read', async () => {
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
    const controller = new AbortController()
    const read = file.arrayBuffer.bind(file)
    vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
      controller.abort()
      return read()
    })
    const callsBefore = vi.mocked(api.fetchApi).mock.calls.length

    await expect(
      makeClient().uploadImage(file, 'a.jpg', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(vi.mocked(api.fetchApi).mock.calls.length).toBe(callsBefore)
  })

  it('streams a file above the in-memory cap as is', async () => {
    respond(jsonResponse(200, { name: 'v.mp4', subfolder: '', type: 'input' }))
    const appendSpy = vi.spyOn(FormData.prototype, 'append')
    const big = new Blob(['x'], { type: 'video/mp4' })
    Object.defineProperty(big, 'size', { value: 25 * 1024 * 1024 + 1 })
    const readSpy = vi.spyOn(big, 'arrayBuffer')

    await makeClient().uploadImage(big, 'v.mp4')

    expect(readSpy).not.toHaveBeenCalled()
    expect(appendSpy).toHaveBeenCalledWith('image', big, 'v.mp4')
    appendSpy.mockRestore()
  })

  it('fails before sending when the picked file cannot be read', async () => {
    const file = new File(['x'], 'gone.jpg', { type: 'image/jpeg' })
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(
      new DOMException('unreadable', 'NotReadableError'),
    )
    const callsBefore = vi.mocked(api.fetchApi).mock.calls.length

    await expect(makeClient().uploadImage(file, 'gone.jpg')).rejects.toThrow(
      'unreadable',
    )
    expect(vi.mocked(api.fetchApi).mock.calls.length).toBe(callsBefore)
  })
})

describe('success response parsing', () => {
  it('parses the postMessage 202 through zAgentTurnAccepted, keeping extra workflow_id', async () => {
    respond(jsonResponse(202, turnAccepted))

    const result = await makeClient().postMessage('t1', { content: 'hi' })

    expect(result.message_id).toBe('m1')
    expect(result.thread_id).toBe('t1')
    expect((result as Record<string, unknown>).workflow_id).toBe('w1')
  })

  it('parses a postMessage 202 model_selection receipt loosely across unknown strategies, contracts, sources, and wires', async () => {
    respond(
      jsonResponse(202, {
        ...turnAccepted,
        model_selection: {
          contract: 'v2',
          model_id: 'gpt-6.1-sol-v1',
          source: 'thread_selection',
          strategy: 'openai',
          wire: 'future_wire',
        },
      }),
    )

    const result = await makeClient().postMessage('t1', { content: 'hi' })

    expect(result.model_selection).toMatchObject({
      contract: 'v2',
      model_id: 'gpt-6.1-sol-v1',
      source: 'thread_selection',
      strategy: 'openai',
      wire: 'future_wire',
    })
  })

  it('degrades a non-object postMessage 202 model_selection receipt without rejecting the accepted turn', async () => {
    respond(
      jsonResponse(202, {
        ...turnAccepted,
        model_selection: 'unexpected-receipt-shape',
      }),
    )

    const result = await makeClient().postMessage('t1', { content: 'hi' })

    expect(result.message_id).toBe('m1')
    expect(result.model_selection).toBeUndefined()
  })

  it.for([
    {
      name: 'an incomplete thread row',
      response: {
        threads: [{ id: 'th-1', title: 'Thread' }],
        pagination: { has_more: false, limit: 20, offset: 0, total: 1 },
      },
      path: ['threads', 0, 'created_at'],
    },
    {
      name: 'incomplete pagination',
      response: {
        threads: [],
        pagination: { has_more: false },
      },
      path: ['pagination', 'limit'],
    },
  ])(
    'returns a schema failure for $name from the agent service',
    async ({ response, path }) => {
      respond(jsonResponse(200, response))

      await expect(makeClient().listThreads()).resolves.toEqual({
        status: 'failed',
        cause: expect.objectContaining({
          name: 'ZodError',
          issues: expect.arrayContaining([expect.objectContaining({ path })]),
        }),
      })
    },
  )
})

describe('error mapping', () => {
  it('formats an attachment rejection without parsing the evolving accepted policy', async () => {
    respond(
      jsonResponse(422, {
        accepted: {
          image: ['.png', '.future-image-format'],
          text: [],
          video: [],
        },
        error: 'server fallback',
        rejected: ['draft.future-image-format'],
        rejected_count: 1,
        type: 'ATTACHMENT_TYPE_NOT_ACCEPTED',
      }),
    )

    const error = await makeClient()
      .postMessage('t1', { content: 'try it' })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AgentApiError)
    expect((error as AgentApiError).message).toContain(
      'draft.future-image-format is not a file type the agent accepts',
    )
  })

  it('does not treat another error type as an attachment rejection', async () => {
    respond(
      jsonResponse(422, {
        error: 'another route failed',
        rejected: ['private.pdf'],
        rejected_count: 1,
        type: 'OTHER_ERROR',
      }),
    )

    const error = await makeClient()
      .getMessages('t1')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AgentApiError)
    expect((error as AgentApiError).message).toBe('another route failed')
  })
  it.for(['', '   '])(
    'gives a status-bearing message when the supplied message is %j',
    (message) => {
      expect(new AgentApiError(message, 500, undefined).message).toBe(
        'Agent request failed (HTTP 500)',
      )
    },
  )

  it('maps a plain-string error body to its message with the status and parsed body', async () => {
    respond(jsonResponse(409, { error: 'turn is not running' }))

    const error = await makeClient()
      .cancelMessage('t1', 'm1')
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(AgentApiError)
    const apiError = error as AgentApiError
    expect(apiError.message).toBe('turn is not running')
    expect(apiError.status).toBe(409)
    expect(apiError.body).toEqual({ error: 'turn is not running' })
  })

  it('reads the ingest-shaped {error:{message,type}} nested message', async () => {
    respond(
      jsonResponse(403, {
        error: { message: 'access denied', type: 'forbidden' },
      }),
    )

    const error = await makeClient()
      .getMessages('t-x')
      .catch((e: unknown) => e)

    expect((error as AgentApiError).message).toBe('access denied')
    expect((error as AgentApiError).status).toBe(403)
  })

  it('retains the Agent admission body and Retry-After delay', async () => {
    const body = {
      error: {
        message: 'Billing status is temporarily unavailable; please retry.',
        type: 'SERVICE_UNAVAILABLE',
        reason: 'funds_unavailable',
      },
    }
    respond(jsonResponse(503, body, { 'Retry-After': '5' }))

    const error = await makeClient()
      .postMessage('t1', { content: 'try it' })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AgentApiError)
    const apiError = error as AgentApiError
    expect(apiError.message).toBe(body.error.message)
    expect(apiError.body).toEqual(body)
    expect(Reflect.get(apiError, 'retryAfterSeconds')).toBe(5)
  })

  it('uses bounded request context instead of an unhelpful status text', async () => {
    respond(
      new Response('gateway boom', {
        status: 502,
        statusText: 'No error message',
      }),
    )

    const error = await makeClient()
      .getMessages('t1')
      .catch((e: unknown) => e)

    if (!(error instanceof AgentApiError)) throw error
    expect(error.message).toBe(
      'Agent request failed (HTTP 502, get_thread_messages)',
    )
    expect(error.status).toBe(502)
    expect(error.body).toBeUndefined()
  })

  it('keeps a useful status text inside the bounded fallback', async () => {
    respond(
      new Response('gateway boom', {
        status: 502,
        statusText: 'Bad Gateway',
      }),
    )

    const error = await makeClient()
      .getMessages('t1')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AgentApiError)
    expect((error as AgentApiError).message).toBe(
      'Agent request failed (HTTP 502 Bad Gateway, get_thread_messages)',
    )
  })

  it('bounds status text included in the fallback', async () => {
    const statusText = 'x'.repeat(200)
    respond(new Response('gateway boom', { status: 502, statusText }))

    const error = await makeClient()
      .getMessages('t1')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AgentApiError)
    expect((error as AgentApiError).message).toBe(
      `Agent request failed (HTTP 502 ${'x'.repeat(80)}, get_thread_messages)`,
    )
  })

  it('falls back to the HTTP status and operation when the response has no error body', async () => {
    respond(new Response('', { status: 503 }))

    const error = await makeClient()
      .getMessages('t1')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AgentApiError)
    expect((error as AgentApiError).message).toBe(
      'Agent request failed (HTTP 503, get_thread_messages)',
    )
  })

  it('uses the bounded fallback when a structured error message is blank', async () => {
    respond(jsonResponse(503, { error: '   ' }))

    const error = await makeClient()
      .getMessages('t1')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AgentApiError)
    expect((error as AgentApiError).message).toBe(
      'Agent request failed (HTTP 503, get_thread_messages)',
    )
  })

  it('carries its operation so a non-auth status can still be tagged downstream (PM-2103)', async () => {
    respond(new Response('', { status: 503 }))

    const error = await makeClient()
      .postMessage('t1', { content: 'try it' })
      .catch((caught: unknown) => caught)

    if (!(error instanceof AgentApiError)) throw error
    expect(error.operation).toBe('post_thread_message')
    expect(error.status).toBe(503)
  })

  it('throws zod when a success body violates the response schema (anti-drift)', async () => {
    respond(jsonResponse(200, { wrong: 'shape' }))

    const error = await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(AgentApiError)
  })

  it('reports the operation, status and auth scheme on a 401 (PM-1802)', async () => {
    respondWithAuthScheme(
      jsonResponse(401, {
        error: 'Authentication method not allowed for this endpoint',
      }),
      'web-session',
    )

    await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    // Exact, not `objectContaining`: the whole point of the tag set is that it
    // is bounded and carries no user-scoped identifier, which a partial match
    // cannot falsify.
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_api_auth_rejected',
      tags: {
        operation: 'get_thread_messages',
        status: 401,
        authScheme: 'web-session',
        credential: 'unreported',
        backendReason: 'auth_method_not_allowed',
        ...agentApiDiagnostics('/agent/threads/{threadId}/messages', 401),
      },
      fingerprint: agentApiFingerprint('/agent/threads/{threadId}/messages'),
      level: 'warning',
    })
  })

  it('reports cloud-auth-header as the scheme when that path was taken (PM-1802)', async () => {
    respondWithAuthScheme(
      jsonResponse(403, { error: 'access denied' }),
      'cloud-auth-header',
    )

    await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'get_thread_messages',
      status: 403,
      authScheme: 'cloud-auth-header',
      credential: 'unreported',
      backendReason: 'other',
      ...agentApiDiagnostics('/agent/threads/{threadId}/messages', 403),
    })
  })

  it('reports none as the scheme when nothing authenticated the request (PM-1802)', async () => {
    respondWithAuthScheme(jsonResponse(401, { error: 'unauthorized' }), 'none')

    await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'get_thread_messages',
      status: 401,
      authScheme: 'none',
      credential: 'unreported',
      backendReason: 'other',
      ...agentApiDiagnostics('/agent/threads/{threadId}/messages', 401),
    })
  })

  it('reports unreported rather than guessing when fetchApi drops the callback (PM-1802)', async () => {
    respond(jsonResponse(401, { error: 'unauthorized' }))

    await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'get_thread_messages',
      status: 401,
      authScheme: 'unreported',
      credential: 'unreported',
      backendReason: 'other',
      ...agentApiDiagnostics('/agent/threads/{threadId}/messages', 401),
    })
  })

  it('does not classify the client fallback as backend refusal text', async () => {
    respondWithAuthScheme(new Response('', { status: 401 }), 'web-session')

    await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'get_thread_messages',
      status: 401,
      authScheme: 'web-session',
      credential: 'unreported',
      ...agentApiDiagnostics('/agent/threads/{threadId}/messages', 401),
    })
  })

  it('reports the credential kind and the backend refusal details on an auth-type rejection', async () => {
    respondWithAuthScheme(
      jsonResponse(403, {
        accepted: ['bearer_jwt', 'x_api_key'],
        error: {
          type: 'auth_type_not_allowed',
          message:
            'Authentication method not allowed for this endpoint. Accepted: bearer_jwt, x_api_key',
        },
      }),
      'web-session',
      'session-cookie',
    )

    const error = await makeClient()
      .getRunMode()
      .catch((e: unknown) => e)

    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_api_auth_rejected',
      tags: {
        operation: 'get_run_mode',
        status: 403,
        authScheme: 'web-session',
        credential: 'session-cookie',
        backendReason: 'auth_method_not_allowed',
        backendErrorType: 'auth_type_not_allowed',
        acceptedMethods: 'bearer_jwt,x_api_key',
        ...agentApiDiagnostics('/agent/run-mode', 403),
      },
      fingerprint: agentApiFingerprint('/agent/run-mode'),
      level: 'warning',
    })
    expect(reportedError().message).toBe(
      'Agent API request rejected by authentication',
    )
    expect(error).toBeInstanceOf(AgentApiError)
  })

  it.for([
    ['session-cookie', 'web-session'],
    ['bearer', 'cloud-auth-header'],
    ['api-key', 'cloud-auth-header'],
    ['none', 'none'],
  ] as const)(
    'tags the %s credential so cookie-only, missing and wrong tokens stay distinguishable',
    async ([credential, scheme]) => {
      respondWithAuthScheme(
        jsonResponse(401, { code: 'UNAUTHORIZED', message: 'no credential' }),
        scheme,
        credential,
      )

      await makeClient()
        .getRunMode()
        .catch((e: unknown) => e)

      expect(reportedTags()).toMatchObject({
        authScheme: scheme,
        credential,
        backendReason: 'other',
        backendErrorCode: 'UNAUTHORIZED',
      })
    },
  )

  it('classifies the ingest { code, message } shape from its message field', async () => {
    respondWithAuthScheme(
      jsonResponse(401, {
        code: 'UNAUTHORIZED',
        message: 'Authentication method not allowed for this endpoint',
      }),
      'web-session',
      'session-cookie',
    )

    await makeClient()
      .getRunMode()
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'get_run_mode',
      status: 401,
      authScheme: 'web-session',
      credential: 'session-cookie',
      backendReason: 'auth_method_not_allowed',
      backendErrorCode: 'UNAUTHORIZED',
      ...agentApiDiagnostics('/agent/run-mode', 401),
    })
  })

  it.for([
    'user 3f2b8c1e-9a4d-4e57-8b1a-0c6d2f7e5a91 not authorized for workspace 7d1e4b2a-5c3f-4a68-9e0b-1f2a3b4c5d6e',
    'invalid key 9f86d081884c7d659a2feaa0c55ad015',
    'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc rejected',
    'denied for someone@example.com',
    'x '.repeat(5000),
  ])('reports no part of free-form backend text: %s', async (text) => {
    respondWithAuthScheme(
      jsonResponse(403, { error: text }),
      'cloud-auth-header',
      'bearer',
    )

    await makeClient()
      .getRunMode()
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'get_run_mode',
      status: 403,
      authScheme: 'cloud-auth-header',
      credential: 'bearer',
      backendReason: 'other',
      ...agentApiDiagnostics('/agent/run-mode', 403),
    })
    expect(vi.mocked(reportError).mock.calls.at(-1)?.[1].context).toBe(
      undefined,
    )
    expect(JSON.stringify(vi.mocked(reportError).mock.calls)).not.toMatch(
      /[0-9a-f]{12,}|eyJ|example\.com/,
    )
  })

  it('still throws the original error unchanged when the reporter throws', async () => {
    vi.mocked(reportError).mockImplementationOnce(() => {
      throw new Error('sink down')
    })
    respondWithAuthScheme(
      jsonResponse(403, { error: 'access denied' }),
      'cloud-auth-header',
      'bearer',
    )

    const error = await makeClient()
      .getRunMode()
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(AgentApiError)
    expect(error).toMatchObject({ status: 403, message: 'access denied' })
    expect(markErrorReported).not.toHaveBeenCalled()
  })

  it('still reports the base tags when classifying the backend body throws', async () => {
    const classify = vi
      .spyOn(authRejection, 'authRejectionTags')
      .mockImplementationOnce(() => {
        throw new Error('classifier bug')
      })
    respondWithAuthScheme(
      jsonResponse(403, { error: 'access denied' }),
      'cloud-auth-header',
      'bearer',
    )

    const error = await makeClient()
      .getRunMode()
      .catch((e: unknown) => e)
    classify.mockRestore()

    expect(error).toBeInstanceOf(AgentApiError)
    expect(reportedTags()).toEqual({
      operation: 'get_run_mode',
      status: 403,
      authScheme: 'cloud-auth-header',
      credential: 'bearer',
      ...agentApiDiagnostics('/agent/run-mode', 403),
    })
  })

  it('never reports a thread, message or ask id from the failing path (PM-1802)', async () => {
    const identifiers = ['t-secret', 'm-secret', 'ask-secret']
    respondWithAuthScheme(
      jsonResponse(403, { error: 'access denied' }),
      'cloud-auth-header',
    )
    await makeClient()
      .answerAsk('t-secret', 'ask-secret', { selected: ['run'] })
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'answer_thread_ask',
      status: 403,
      authScheme: 'cloud-auth-header',
      credential: 'unreported',
      backendReason: 'other',
      ...agentApiDiagnostics(
        '/agent/threads/{threadId}/asks/{askId}/answer',
        403,
      ),
    })
    const serialized = JSON.stringify([
      reportedError().message,
      vi.mocked(reportError).mock.calls.at(-1)?.[1],
    ])
    expect(
      identifiers.map((identifier) => serialized.includes(identifier)),
    ).toEqual([false, false, false])
  })

  it('never reports a message id from a failed cancel path (PM-1802)', async () => {
    respondWithAuthScheme(
      jsonResponse(403, { error: 'access denied' }),
      'cloud-auth-header',
    )

    await makeClient()
      .cancelMessage('t-secret', 'm-secret')
      .catch((e: unknown) => e)

    expect(reportedTags()).toEqual({
      operation: 'cancel_thread_message',
      status: 403,
      authScheme: 'cloud-auth-header',
      credential: 'unreported',
      backendReason: 'other',
      ...agentApiDiagnostics(
        '/agent/threads/{threadId}/messages/{messageId}/cancel',
        403,
      ),
    })
    const serialized = JSON.stringify([
      reportedError().message,
      vi.mocked(reportError).mock.calls.at(-1)?.[1],
    ])
    expect(
      ['t-secret', 'm-secret'].map((identifier) =>
        serialized.includes(identifier),
      ),
    ).toEqual([false, false])
  })

  it('never reports a pagination cursor or query value (PM-1802)', async () => {
    const page = (nextCursor: string) =>
      jsonResponse(200, {
        data: [],
        pagination: {
          offset: 0,
          limit: 100,
          total: 0,
          has_more: true,
          next_cursor: nextCursor,
        },
      })
    respond(page('cursor-secret'))
    respondWithAuthScheme(
      jsonResponse(401, { error: 'unauthorized' }),
      'cloud-auth-header',
    )

    await makeClient()
      .listCloudWorkflows()
      .catch((e: unknown) => e)

    expect(lastCall().route).toContain('cursor-secret')
    expect(reportedTags()).toEqual({
      operation: 'list_cloud_workflows',
      status: 401,
      authScheme: 'cloud-auth-header',
      credential: 'unreported',
      backendReason: 'other',
      ...agentApiDiagnostics('/workflows', 401),
    })
  })

  it('reports a stable message rather than the backend response text (PM-1802)', async () => {
    respondWithAuthScheme(
      jsonResponse(401, {
        error:
          'Authentication method not allowed for this endpoint. Accepted: bearer_jwt, x_api_key',
      }),
      'web-session',
    )

    const error = await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    // Grouping identity must not move with the backend's wording, but the
    // caller-facing error still carries it for the UI.
    expect(reportedError().message).toBe(
      'Agent API request rejected by authentication',
    )
    expect(error).toBeInstanceOf(AgentApiError)
    expect(error).toHaveProperty(
      'message',
      'Authentication method not allowed for this endpoint. Accepted: bearer_jwt, x_api_key',
    )
    expect(markErrorReported).toHaveBeenCalledExactlyOnceWith(error)
  })

  describe("the local host's loopback-fence refusal (cloud#14874)", () => {
    const refusal = {
      error:
        'The agent only works when ComfyUI is opened on the computer it runs on, by a local address. Open http://127.0.0.1:8188 in a browser on that computer to use the agent.',
      code: 'agent_loopback_only',
    }

    it('does not report it as an auth rejection', async () => {
      respondWithAuthScheme(jsonResponse(403, refusal), 'web-session')

      const error = await makeClient()
        .getRunMode()
        .catch((e: unknown) => e)

      expect(reportError).not.toHaveBeenCalled()
      expect(markErrorReported).not.toHaveBeenCalled()
      expect(error).toBeInstanceOf(AgentApiError)
    })

    it("carries the host's own sentence to the caller for display", async () => {
      respondWithAuthScheme(jsonResponse(403, refusal), 'web-session')

      const error = await makeClient()
        .listThreads()
        .then((listing) => (listing.status === 'failed' ? listing.cause : null))

      expect(error).toMatchObject({ status: 403, message: refusal.error })
      expect(isLoopbackOnlyRefusal(error)).toBe(true)
    })

    it.for([
      ['a 403 with no code at all', 403, { error: 'access denied' }],
      ['another 403 code', 403, { error: 'nope', code: 'origin_not_allowed' }],
      ['the same code on a 401', 401, refusal],
      [
        'the code with no message',
        403,
        { error: '', code: 'agent_loopback_only' },
      ],
    ] as const)(
      'still reports %s as an auth rejection',
      async ([, status, body]) => {
        respondWithAuthScheme(jsonResponse(status, body), 'web-session')

        const error = await makeClient()
          .getRunMode()
          .catch((e: unknown) => e)

        expect(reportedTags()).toMatchObject({
          operation: 'get_run_mode',
          status,
        })
        expect(isLoopbackOnlyRefusal(error)).toBe(false)
      },
    )

    it.for([
      ['undefined', undefined],
      ['null', null],
      ['the bare code string', 'agent_loopback_only'],
      ['a number', 42],
      ['an empty object', {}],
    ] as const)('is false for %s rather than throwing', ([, value]) => {
      expect(isLoopbackOnlyRefusal(value)).toBe(false)
    })
  })

  it('does not report auth telemetry for a non-auth error status', async () => {
    respond(jsonResponse(503, { error: 'unavailable' }))

    await makeClient()
      .getMessages('t-1')
      .catch((e: unknown) => e)

    expect(reportError).not.toHaveBeenCalled()
  })

  describe("the local agent's owner-handoff refusal (BE-25360)", () => {
    const refusal = { code: 'credential_not_owner' }

    beforeEach(() => {
      rememberPreviousCredentialForHandoff(null)
    })

    it('does not report it as an auth rejection', async () => {
      rememberPreviousCredentialForHandoff('previous-cred')
      respond(jsonResponse(403, refusal))
      respond(new Response(null, { status: 204 }))
      respond(jsonResponse(200, { mode: 'auto', credit_limit: null }))

      await makeClient().getRunMode()

      expect(reportError).not.toHaveBeenCalled()
      expect(markErrorReported).not.toHaveBeenCalled()
    })

    it('hands off to the new account and retries the refused request on 204', async () => {
      rememberPreviousCredentialForHandoff('previous-cred')
      respond(jsonResponse(403, refusal))
      respond(new Response(null, { status: 204 }))
      respond(jsonResponse(200, { mode: 'auto', credit_limit: null }))

      const result = await makeClient().getRunMode()

      expect(result).toEqual({ mode: 'auto', credit_limit: null })
      expect(api.fetchApi).toHaveBeenCalledTimes(3)
      const [handoffRoute, handoffInit] = vi.mocked(api.fetchApi).mock.calls[1]
      expect(handoffRoute).toBe('/agent/owner')
      expect(handoffInit?.method).toBe('POST')
      expect(JSON.parse(handoffInit?.body as string)).toEqual({
        previous_credential: 'previous-cred',
      })
    })

    it('spends the pending credential at most once', async () => {
      rememberPreviousCredentialForHandoff('previous-cred')
      respond(jsonResponse(403, refusal))
      respond(new Response(null, { status: 204 }))
      respond(jsonResponse(200, { mode: 'auto', credit_limit: null }))
      await makeClient().getRunMode()

      respond(jsonResponse(403, refusal))
      const error = await makeClient()
        .getRunMode()
        .catch((e: unknown) => e)

      expect(error).toBeInstanceOf(AgentApiError)
      expect(api.fetchApi).toHaveBeenCalledTimes(4)
    })

    it('falls back to telling the user to restart ComfyUI when the handoff call itself is refused', async () => {
      rememberPreviousCredentialForHandoff('stale-previous-cred')
      respond(jsonResponse(403, refusal))
      respond(jsonResponse(403, { error: 'the previous credential is stale' }))

      const error = await makeClient()
        .getRunMode()
        .catch((e: unknown) => e)

      expect(error).toBeInstanceOf(AgentOwnerHandoffFailedError)
      expect((error as Error).cause).toBeInstanceOf(AgentApiError)
      expect(api.fetchApi).toHaveBeenCalledTimes(2)
    })

    it('surfaces the original refusal unchanged when no previous credential was remembered', async () => {
      respond(jsonResponse(403, refusal))

      const error = await makeClient()
        .getRunMode()
        .catch((e: unknown) => e)

      expect(error).toBeInstanceOf(AgentApiError)
      expect(error).not.toBeInstanceOf(AgentOwnerHandoffFailedError)
      expect(api.fetchApi).toHaveBeenCalledTimes(1)
    })

    it.for([
      ['a 403 with no code at all', 403, { error: 'access denied' }],
      ['another 403 code', 403, { error: 'nope', code: 'origin_not_allowed' }],
      ['the same code on a 401', 401, refusal],
    ] as const)('is false for %s', async ([, status, body]) => {
      expect(
        isCredentialNotOwnerRefusal(new AgentApiError('x', status, body)),
      ).toBe(false)
    })

    it.for([
      ['undefined', undefined],
      ['null', null],
      ['the bare code string', 'credential_not_owner'],
    ] as const)('is false for %s rather than throwing', ([, value]) => {
      expect(isCredentialNotOwnerRefusal(value)).toBe(false)
    })
  })

  it('keeps a genuinely unreadable POST response distinct without exposing its route', async () => {
    respond(
      new Response('{"message_id":"m1","thread_', {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const error = await makeClient()
      .postMessage('t1', { content: 'hi' })
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(AgentResponseUnreadableError)
    expect(error).not.toBeInstanceOf(AgentApiError)
    expect((error as Error).message).toBe('Unreadable agent response body')
  })

  it.for([
    { contentType: 'Text/HTML; charset=utf-8', htmlBody: true },
    { contentType: 'application/json; sample=text/html', htmlBody: false },
    { contentType: 'application/json', htmlBody: false },
  ])(
    'marks an unreadable 2xx send ack as an HTML page only when it is served as $contentType',
    async ({ contentType, htmlBody }) => {
      respond(
        new Response('<html><head><title>Blocked</title></head></html>', {
          status: 200,
          headers: { 'Content-Type': contentType },
        }),
      )

      const error = await makeClient()
        .postMessage('new', { content: 'hi' })
        .catch((e: unknown) => e)

      expect(error).toBeInstanceOf(AgentResponseUnreadableError)
      expect((error as AgentResponseUnreadableError).htmlBody).toBe(htmlBody)
    },
  )

  it('keeps unreadable transcript HTML in the ordinary read failure path', async () => {
    respond(
      new Response('<html><title>Blocked</title></html>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    )

    await expect(makeClient().getMessages('t1')).rejects.toMatchObject({
      name: 'AgentResponseUnreadableError',
      htmlBody: false,
    })
  })

  it.for([
    new TypeError('Failed to fetch'),
    new DOMException('The operation was aborted', 'AbortError'),
  ])(
    'preserves $name transport failure identity after response headers',
    async (cause) => {
      const response = jsonResponse(200, [])
      vi.spyOn(response, 'json').mockRejectedValueOnce(cause)
      respond(response)

      await expect(makeClient().listThreads()).resolves.toEqual({
        status: 'failed',
        cause,
      })
    },
  )

  it('treats a non-SyntaxError body read failure after 202 headers on postMessage as unreadable', async () => {
    const response = jsonResponse(202, {
      thread_id: 't1',
      message_id: 'm1',
    })
    vi.spyOn(response, 'json').mockRejectedValueOnce(
      new TypeError('network stream dropped'),
    )
    respond(response)

    const error = await makeClient()
      .postMessage('t1', { content: 'hi' })
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(AgentResponseUnreadableError)
  })
})

describe('Retry-After contract', () => {
  it.for([
    { label: 'absent header', header: null, expected: undefined },
    { label: 'integer delta-seconds', header: '5', expected: 5 },
    { label: 'zero delta-seconds', header: '0', expected: 0 },
    { label: 'malformed HTTP-date', header: 'not-a-date', expected: undefined },
    {
      label: 'HTTP-date shaped but unparseable',
      header: 'Wed, 99 Foo 2026 07:28:00 GMT',
      expected: undefined,
    },
    { label: 'empty header', header: '', expected: undefined },
    { label: 'fractional delta-seconds', header: '1.5', expected: undefined },
    { label: 'negative delta-seconds', header: '-1', expected: undefined },
    {
      label: 'unsafe-integer delta-seconds',
      header: '9007199254740993',
      expected: undefined,
    },
    {
      label: 'overflowing delta-seconds',
      header: '9'.repeat(400),
      expected: undefined,
    },
  ])('returns $expected for a $label', async ({ header, expected }) => {
    expect(await retryAfterSeconds(header)).toBe(expected)
  })

  it.for([
    { header: 'Wed, 21 Oct 2026 07:28:00 GMT', expected: 30 },
    { header: 'Wed, 21 Oct 2026 07:27:00 GMT', expected: 0 },
  ])('reads the HTTP-date $header as a delay', async ({ header, expected }) => {
    vi.setSystemTime(new Date('2026-10-21T07:27:30Z'))

    expect(await retryAfterSeconds(header)).toBe(expected)
  })

  it.for([
    { label: 'RFC 850', header: 'Wednesday, 21-Oct-26 07:28:00 GMT' },
    { label: 'asctime', header: 'Wed Oct 21 07:28:00 2026' },
  ])('accepts the obsolete $label form of HTTP-date', async ({ header }) => {
    vi.setSystemTime(new Date('2026-10-21T07:27:30Z'))

    expect(await retryAfterSeconds(header)).toBe(30)
  })

  it('reads a space-padded asctime day as UTC, not as local time', async () => {
    vi.setSystemTime(new Date('1994-11-06T08:49:07Z'))

    expect(await retryAfterSeconds('Sun Nov  6 08:49:37 1994')).toBe(30)
  })

  it.for([
    { label: 'zoneless ISO-8601 timestamp', header: '2099-12-31T00:00:00' },
    { label: 'ISO-8601 timestamp in UTC', header: '2099-12-31T00:00:00Z' },
    { label: 'ISO-8601 calendar date', header: '2099-12-31' },
    { label: 'US-style date', header: 'December 31, 2099' },
    {
      label: 'IMF-fixdate missing its zone',
      header: 'Wed, 21 Oct 2026 07:28:00',
    },
    {
      label: 'IMF-fixdate with an out-of-range day',
      header: 'Wed, 32 Oct 2026 07:28:00 GMT',
    },
  ])(
    'returns undefined for a $label, which is not an HTTP-date',
    async ({ header }) => {
      vi.setSystemTime(new Date('2026-10-21T07:27:30Z'))

      expect(await retryAfterSeconds(header)).toBeUndefined()
    },
  )

  it.for([
    {
      label: 'February 29 outside a leap year',
      header: 'Wed, 29 Feb 2023 07:28:00 GMT',
    },
    {
      label: 'a day past the end of the month',
      header: 'Wed, 31 Nov 2026 07:28:00 GMT',
    },
    { label: 'an hour past midnight', header: 'Wed, 21 Oct 2026 24:00:00 GMT' },
    {
      label: 'a minute past the hour',
      header: 'Wed, 21 Oct 2026 07:60:00 GMT',
    },
    {
      label: 'an out-of-range RFC 850 day',
      header: 'Wednesday, 29-Feb-23 07:28:00 GMT',
    },
    {
      label: 'an out-of-range asctime day',
      header: 'Sun Nov 31 07:28:00 2026',
    },
    {
      label: 'an IMF-fixdate year before 1900',
      header: 'Mon, 06 Nov 1899 08:49:37 GMT',
    },
    {
      label: 'an asctime year before 1900',
      header: 'Mon Nov  6 08:49:37 1899',
    },
  ])('returns undefined for $label', async ({ header }) => {
    vi.setSystemTime(new Date('2026-10-21T07:27:30Z'))

    expect(await retryAfterSeconds(header)).toBeUndefined()
  })

  it('accepts February 29 in a leap year', async () => {
    vi.setSystemTime(new Date('2024-02-29T07:27:30Z'))

    expect(await retryAfterSeconds('Thu, 29 Feb 2024 07:28:00 GMT')).toBe(30)
  })

  it('represents a midnight leap second as the instant after :59', async () => {
    vi.setSystemTime(new Date('2026-10-21T23:59:30Z'))

    expect(await retryAfterSeconds('Wed, 21 Oct 2026 23:59:60 GMT')).toBe(30)
  })

  it('ignores a day-name that disagrees with the date', async () => {
    vi.setSystemTime(new Date('2026-10-21T07:27:30Z'))

    expect(await retryAfterSeconds('Mon, 21 Oct 2026 07:28:00 GMT')).toBe(30)
  })

  it('resolves an RFC 850 two-digit year against the rolling 50-year window', async () => {
    vi.setSystemTime(new Date('2026-10-21T07:27:30Z'))

    const expected = Math.ceil(
      (Date.UTC(2060, 9, 21, 7, 28, 0) - Date.now()) / 1000,
    )
    expect(await retryAfterSeconds('Thursday, 21-Oct-60 07:28:00 GMT')).toBe(
      expected,
    )
  })

  it('reads an RFC 850 year more than 50 years ahead as the past year it names', async () => {
    vi.setSystemTime(new Date('2026-10-21T07:27:30Z'))

    expect(await retryAfterSeconds('Tuesday, 21-Oct-80 07:28:00 GMT')).toBe(0)
  })

  it('applies the RFC 850 50-year rule to the full timestamp', async () => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    expect(await retryAfterSeconds('Thursday, 31-Dec-76 00:00:00 GMT')).toBe(0)
  })

  it('rolls an RFC 850 year into the next century when it is within 50 years', async () => {
    vi.setSystemTime(new Date('2076-01-01T00:00:00Z'))

    const expected = Math.ceil(
      (Date.UTC(2100, 11, 31, 0, 0, 0) - Date.now()) / 1000,
    )
    expect(await retryAfterSeconds('Friday, 31-Dec-00 00:00:00 GMT')).toBe(
      expected,
    )
  })
})

const emptyThreadPage = {
  threads: [],
  pagination: { offset: 0, limit: 1, total: 0, has_more: false },
}

describe('user auth on agent requests', () => {
  beforeEach(() => {
    vi.mocked(withAgentAuth).mockImplementation(async (init) => {
      const headers = new Headers(init.headers)
      headers.set('Authorization', 'Bearer id-token')
      return { ...init, headers }
    })
  })

  it('hands the request its own method, headers and body to be authorized', async () => {
    respond(jsonResponse(202, turnAccepted))

    await makeClient().postMessage('new', { content: 'hi' })

    expect(withAgentAuth).toHaveBeenCalledOnce()
    const [authorizing] = vi.mocked(withAgentAuth).mock.calls[0]
    expect(authorizing.method).toBe('POST')
    expect(new Headers(authorizing.headers).get('Content-Type')).toBe(
      'application/json',
    )
    expect(JSON.parse(String(authorizing.body))).toMatchObject({
      content: 'hi',
    })
  })

  it('fetches with the authorized init rather than rebuilding one', async () => {
    respond(jsonResponse(200, []))

    await makeClient().getMessages('t1')

    expect(lastCall().init).toBe(
      await vi.mocked(withAgentAuth).mock.results[0].value,
    )
    expect(new Headers(lastCall().init.headers).get('Authorization')).toBe(
      'Bearer id-token',
    )
  })

  it('refreshes the credential with the cheapest authorized request', async () => {
    respond(jsonResponse(200, emptyThreadPage))

    await makeClient().refreshCredential()

    const { route, init } = lastCall()
    expect(route).toBe('/agent/threads?limit=1')
    expect(init.method).toBe('GET')
    expect(new Headers(init.headers).get('Authorization')).toBe(
      'Bearer id-token',
    )
  })

  it('sends no auth header for a signed-out user', async () => {
    vi.mocked(withAgentAuth).mockImplementation(async (init) => init)
    respond(jsonResponse(200, []))

    await makeClient().getMessages('t1')

    expect(new Headers(lastCall().init.headers).has('Authorization')).toBe(
      false,
    )
  })
})

describe('usage status', () => {
  it('reads whether the agent has been used from the usage-status endpoint', async () => {
    respond(jsonResponse(200, { has_used_agent: false }))

    await expect(makeClient().getUsageStatus()).resolves.toEqual({
      has_used_agent: false,
    })
    expect(lastCall().route).toBe('/agent/usage-status')
  })

  it('rejects a successful response missing has_used_agent', async () => {
    respond(jsonResponse(200, {}))

    await expect(makeClient().getUsageStatus()).rejects.toMatchObject({
      name: 'ZodError',
      issues: expect.arrayContaining([
        expect.objectContaining({ path: ['has_used_agent'] }),
      ]),
    })
  })

  it('rejects with the HTTP status when the request fails', async () => {
    respond(jsonResponse(500, { error: 'unavailable' }))

    await expect(makeClient().getUsageStatus()).rejects.toMatchObject({
      name: 'AgentApiError',
      status: 500,
    })
  })
})

describe('postMessage request timeout', () => {
  it('aborts a stalled body read at 60s, records failure diagnostics, and rejects with AgentResponseUnreadableError', async () => {
    vi.useFakeTimers()
    try {
      vi.mocked(api.fetchApi).mockImplementationOnce(async (_route, init) => {
        const signal = init?.signal
        return {
          ok: true,
          status: 202,
          json: () =>
            new Promise((_resolve, reject) => {
              signal?.addEventListener('abort', () => reject(signal.reason), {
                once: true,
              })
            }),
        } as Response
      })

      const sending = makeClient().postMessage('new', { content: 'stalled' })
      const caught = sending.catch((error: unknown) => error)

      await vi.advanceTimersByTimeAsync(60_000)

      const failure = await caught
      expect(failure).toBeInstanceOf(AgentResponseUnreadableError)
      expect((failure as Error).cause).toMatchObject({
        name: 'TimeoutError',
      })
      expect(lastCall().init.signal?.aborted).toBe(true)
      expect(describeAgentRequestFailure(failure)).toEqual({
        request_path: '/agent/threads/{threadId}/messages',
        request_error: 'AgentResponseUnreadableError',
        request_timed_out: true,
        request_elapsed_s: 60,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('records a send that failed before its deadline as not timed out, with its elapsed seconds', async () => {
    vi.useFakeTimers()
    try {
      vi.mocked(api.fetchApi).mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2_400))
        return jsonResponse(500, { error: 'boom' })
      })

      const caught = makeClient()
        .postMessage('t1', { content: 'slow fail' })
        .catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(2_400)

      const failure = await caught
      expect(failure).toBeInstanceOf(AgentApiError)
      expect(describeAgentRequestFailure(failure)).toEqual({
        request_path: '/agent/threads/{threadId}/messages',
        request_status: 500,
        request_error: 'AgentApiError',
        request_timed_out: false,
        request_elapsed_s: 2,
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('deleteThread', () => {
  it('sends DELETE to the encoded thread endpoint and accepts 204 No Content', async () => {
    respond(new Response(null, { status: 204 }))

    await expect(makeClient().deleteThread('t7/x')).resolves.toBeUndefined()

    const { route, init } = lastCall()
    expect(route).toBe('/agent/threads/t7%2Fx')
    expect(init.method).toBe('DELETE')
    expect(init.body).toBeUndefined()
  })

  it('parses Retry-After into AgentApiError on 503', async () => {
    respond(
      jsonResponse(
        503,
        {
          error: 'cancellation was not confirmed; retry delete',
          code: 'cancel_not_requested',
          retryable: true,
        },
        { 'Retry-After': '2' },
      ),
    )

    await expect(makeClient().deleteThread('t7')).rejects.toMatchObject({
      name: 'AgentApiError',
      status: 503,
      retryAfterSeconds: 2,
      operation: 'delete_thread',
    })
  })

  it.for([404, 405, 500])(
    'throws AgentApiError with status %i on failure',
    async (status) => {
      respond(jsonResponse(status, { error: 'failed' }))

      await expect(makeClient().deleteThread('t7')).rejects.toMatchObject({
        name: 'AgentApiError',
        status,
        operation: 'delete_thread',
      })
    },
  )
})
