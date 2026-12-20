import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'
import type { AgentModelFeatures } from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'

import { useAgentModelSelectionStore } from './agentModelSelectionStore'
import { useAgentSendGateStore } from './agentSendGateStore'
import {
  INITIAL_MODEL_SELECTION_STATE,
  reduceModelSelection,
  resolveTurnModelSelection,
} from './modelSelectionState'

vi.mock(import('@/scripts/api'))
const region = vi.hoisted(() => ({
  inChina: false,
  pending: undefined as Promise<boolean> | undefined,
}))
vi.mock(import('@comfyorg/account-ui/auth/regionProbe'), () => ({
  isInChina: vi.fn(() => region.pending ?? Promise.resolve(region.inChina)),
}))
vi.mock(import('@/workbench/extensions/agent/services/agent/agentAuth'))

const fetchApi = vi.mocked(api.fetchApi)

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function dialFeatures(
  overrides: Partial<AgentModelFeatures> = {},
): AgentModelFeatures {
  return {
    schema: 1,
    max_age_s: 300,
    stale_max_s: 86400,
    target: 'cloud',
    enabled: true,
    default_selection: 'default',
    selections: [
      {
        id: 'default',
        kind: 'option',
        label: 'Default',
        description: 'Recommended, high intelligence',
        send: { model_id: 'opus-5-5-v1', option_id: 'default' },
      },
      {
        id: 'fast',
        kind: 'option',
        label: 'Fast',
        description: '90% cheaper',
        send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' },
      },
      {
        id: 'sonnet-5-5',
        kind: 'model',
        label: 'Claude Sonnet 5.5',
        send: { model_id: 'sonnet-5-5-v1', option_id: 'sonnet-5-5' },
      },
    ],
    ...overrides,
  }
}

describe('resolveTurnModelSelection', () => {
  it('omits model_selection when idle, Default, unavailable, cold error, or switching to another thread', () => {
    expect(resolveTurnModelSelection(INITIAL_MODEL_SELECTION_STATE)).toBe(
      undefined,
    )

    const readyDefault = reduceModelSelection(INITIAL_MODEL_SELECTION_STATE, {
      type: 'load_succeeded',
      threadId: null,
      features: dialFeatures(),
    })
    expect(resolveTurnModelSelection(readyDefault)).toBeUndefined()

    const readyFast = reduceModelSelection(INITIAL_MODEL_SELECTION_STATE, {
      type: 'load_succeeded',
      threadId: null,
      features: dialFeatures({
        selected: { selection: 'fast', source: 'saved_default' },
      }),
    })
    expect(resolveTurnModelSelection(readyFast)).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })

    const loadingOtherThread = reduceModelSelection(readyFast, {
      type: 'load_started',
      threadId: 'thread-1',
    })
    expect(resolveTurnModelSelection(loadingOtherThread)).toBeUndefined()

    const unavailableState = reduceModelSelection(readyFast, {
      type: 'load_unavailable',
      threadId: null,
    })
    expect(resolveTurnModelSelection(unavailableState)).toBeUndefined()

    const coldErrorState = reduceModelSelection(INITIAL_MODEL_SELECTION_STATE, {
      type: 'load_retryable_error',
      threadId: null,
    })
    expect(resolveTurnModelSelection(coldErrorState)).toBeUndefined()

    const warmErrorState = reduceModelSelection(readyFast, {
      type: 'load_retryable_error',
      threadId: null,
    })
    expect(resolveTurnModelSelection(warmErrorState)).toBeUndefined()

    const fallbackState = reduceModelSelection(readyFast, {
      type: 'fallback_to_default',
    })
    expect(fallbackState).toMatchObject({
      phase: 'ready',
      data: { selectedId: 'default', selectionSource: 'default' },
    })
    expect(resolveTurnModelSelection(fallbackState)).toBeUndefined()
  })

  it('returns the opaque send payload verbatim for a non-default selection and omits again when switched back to Default', () => {
    const readyFast = reduceModelSelection(INITIAL_MODEL_SELECTION_STATE, {
      type: 'load_succeeded',
      threadId: 'thread-1',
      features: dialFeatures({
        selected: { selection: 'fast', source: 'thread' },
      }),
    })
    expect(resolveTurnModelSelection(readyFast)).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })

    const backToDefault = reduceModelSelection(readyFast, {
      type: 'selection_saved',
      selectionId: 'default',
    })
    expect(resolveTurnModelSelection(backToDefault)).toBeUndefined()
  })
})

describe('agentModelSelectionStore', () => {
  beforeEach(() => {
    vi.useRealTimers()
    fetchApi.mockReset()
    region.inChina = false
    region.pending = undefined
  })

  it('loads features for a blank chat and defaults to server default_selection with no turn override', async () => {
    fetchApi.mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
    const store = useAgentModelSelectionStore()

    await store.load(null)

    expect(fetchApi).toHaveBeenCalledWith(
      '/agent/features',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(store.phase).toBe('ready')
    expect(store.hasModels).toBe(true)
    expect(store.selectedId).toBe('default')
    expect(store.selectionSource).toBe('default')
    expect(store.turnModelSelection).toBeUndefined()
  })

  it('loads features scoped to a thread and scopes turnModelSelectionForThread to the active thread', async () => {
    fetchApi.mockResolvedValueOnce(
      jsonResponse(
        200,
        dialFeatures({
          selected: { selection: 'sonnet-5-5', source: 'thread' },
        }),
      ),
    )
    const store = useAgentModelSelectionStore()

    await store.load('thread-42')

    expect(fetchApi).toHaveBeenCalledWith(
      '/agent/features?thread_id=thread-42',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(store.phase).toBe('ready')
    expect(store.threadId).toBe('thread-42')
    expect(store.selectedId).toBe('sonnet-5-5')
    expect(store.selectionSource).toBe('thread')
    expect(store.turnModelSelection).toEqual({
      model_id: 'sonnet-5-5-v1',
      option_id: 'sonnet-5-5',
    })
    expect(store.turnModelSelectionForThread('thread-42')).toEqual({
      model_id: 'sonnet-5-5-v1',
      option_id: 'sonnet-5-5',
    })
    expect(store.turnModelSelectionForThread('thread-other')).toBeUndefined()
    expect(store.turnModelSelectionForThread(null)).toBeUndefined()
  })

  it.for([
    ['404 not found', () => jsonResponse(404, { error: 'not found' })],
    [
      'enabled: false without selections',
      () =>
        jsonResponse(200, {
          enabled: false,
        }),
    ],
    [
      'enabled: false with empty selections',
      () =>
        jsonResponse(200, {
          enabled: false,
          selections: [],
        }),
    ],
    [
      'empty selections',
      () =>
        jsonResponse(200, {
          enabled: true,
          selections: [],
        }),
    ],
  ] as const)(
    'falls back to unavailable with no override on %s',
    async ([, buildResponse]) => {
      fetchApi.mockResolvedValueOnce(buildResponse())
      const store = useAgentModelSelectionStore()

      await store.load(null)

      expect(store.phase).toBe('unavailable')
      expect(store.hasModels).toBe(false)
      expect(store.selections).toEqual([])
      expect(store.turnModelSelection).toBeUndefined()
    },
  )

  it('loads minimal OpenAPI features with unknown fields, missing option_id, and unknown selected.source', async () => {
    fetchApi.mockResolvedValueOnce(
      jsonResponse(200, {
        enabled: true,
        selected: { selection: 'fast', source: 'workspace_override' },
        selections: [
          {
            id: 'default',
            label: 'Default',
            send: { model_id: 'opus-5-5-v1' },
          },
          {
            id: 'fast',
            label: 'Fast',
            send: { model_id: 'deepseek-v4.1-flash-v1' },
            future_field: true,
          },
        ],
        future_root: 'ok',
      }),
    )
    const store = useAgentModelSelectionStore()

    await store.load('thread-1')

    expect(store.phase).toBe('ready')
    expect(store.hasModels).toBe(true)
    expect(store.selectedId).toBe('fast')
    expect(store.selectionSource).toBe('workspace_override')
    expect(store.turnModelSelection).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
    })
  })

  it('hides models on schema parse failure without throwing', async () => {
    fetchApi.mockResolvedValueOnce(
      jsonResponse(200, { enabled: 'not-a-boolean' }),
    )
    const store = useAgentModelSelectionStore()

    await store.load(null)

    expect(store.phase).toBe('error')
    expect(store.hasModels).toBe(false)
    expect(store.selections).toEqual([])
    expect(store.turnModelSelection).toBeUndefined()
  })

  it('hides models on invalid or unreadable feature responses while keeping them retryable', async () => {
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response('{not-json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'sonnet-5-5', source: 'thread' },
          }),
        ),
      )
    const store = useAgentModelSelectionStore()

    await store.load('thread-1')
    await store.load('thread-1', { force: true })
    expect(store.phase).toBe('error')
    expect(store.hasModels).toBe(false)
    expect(store.selectedId).toBeNull()
    expect(store.turnModelSelection).toBeUndefined()

    await store.load('thread-1')
    expect(store.phase).toBe('ready')
    expect(store.selectedId).toBe('sonnet-5-5')
    expect(fetchApi).toHaveBeenCalledTimes(3)
  })

  it('hides models on a cold network failure while staying retryable on open', async () => {
    fetchApi
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
    const store = useAgentModelSelectionStore()

    await store.load(null)
    expect(store.phase).toBe('error')
    expect(store.hasModels).toBe(false)
    expect(store.turnModelSelection).toBeUndefined()

    await store.retry()
    expect(store.phase).toBe('ready')
    expect(store.hasModels).toBe(true)
    expect(fetchApi).toHaveBeenCalledTimes(2)
  })

  it('hides models on a warm network refresh failure and recovers on retry', async () => {
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'sonnet-5-5', source: 'thread' },
          }),
        ),
      )
    const store = useAgentModelSelectionStore()

    await store.load('thread-1')
    expect(store.selectedId).toBe('fast')

    await store.load('thread-1', { force: true })
    expect(store.phase).toBe('error')
    expect(store.hasModels).toBe(false)
    expect(store.selectedId).toBeNull()
    expect(store.turnModelSelection).toBeUndefined()

    await store.load('thread-1')
    expect(store.phase).toBe('ready')
    expect(store.selectedId).toBe('sonnet-5-5')
    expect(fetchApi).toHaveBeenCalledTimes(3)
  })

  it('treats 503 as a retryable error instead of unavailable and recovers on retry', async () => {
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(503, { error: 'temporarily unavailable' }),
      )
      .mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
    const store = useAgentModelSelectionStore()

    await store.load('thread-1')
    expect(store.phase).toBe('error')
    expect(store.hasModels).toBe(false)
    expect(store.turnModelSelection).toBeUndefined()

    await store.retry()
    expect(store.phase).toBe('ready')
    expect(store.selectedId).toBe('default')
    expect(fetchApi).toHaveBeenCalledTimes(2)
  })

  it('persists blank-chat picks via PUT /agent/model-preference and thread picks via PUT /agent/threads/:id/model-selection', async () => {
    fetchApi.mockImplementation(async (route, init) => {
      if (init?.method === 'GET') {
        return jsonResponse(200, dialFeatures())
      }
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { option_id: string }
        return jsonResponse(200, { selection: body.option_id })
      }
      if (
        route === '/agent/threads/thread-9/model-selection' &&
        init?.method === 'PUT'
      ) {
        const body = JSON.parse(String(init.body)) as { option_id: string }
        return jsonResponse(200, { selection: body.option_id })
      }
      return jsonResponse(404, { error: 'unexpected route' })
    })

    const store = useAgentModelSelectionStore()
    await store.load(null)

    expect(await store.save('fast')).toEqual({ status: 'saved' })
    expect(store.selectedId).toBe('fast')
    expect(store.selectionSource).toBe('saved_default')
    expect(store.turnModelSelection).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })
    const prefCall = fetchApi.mock.calls.at(-1)
    expect(prefCall?.[0]).toBe('/agent/model-preference')
    expect(JSON.parse(String(prefCall?.[1]?.body))).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })

    store.adoptThread('thread-9')
    expect(store.threadId).toBe('thread-9')
    expect(store.selectedId).toBe('fast')

    expect(await store.save('sonnet-5-5')).toEqual({ status: 'saved' })
    expect(store.selectedId).toBe('sonnet-5-5')
    expect(store.selectionSource).toBe('thread')
    const threadCall = fetchApi.mock.calls.at(-1)
    expect(threadCall?.[0]).toBe('/agent/threads/thread-9/model-selection')
    expect(JSON.parse(String(threadCall?.[1]?.body))).toEqual({
      model_id: 'sonnet-5-5-v1',
      option_id: 'sonnet-5-5',
    })

    expect(await store.save('default')).toEqual({ status: 'saved' })
    expect(store.selectedId).toBe('default')
    expect(store.turnModelSelection).toBeUndefined()
  })

  describe('mainland China default', () => {
    function mockPreferenceRoutes(features: AgentModelFeatures) {
      fetchApi.mockImplementation(async (route, init) => {
        if (init?.method === 'GET') return jsonResponse(200, features)
        if (route === '/agent/model-preference' && init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as { option_id: string }
          return jsonResponse(200, { selection: body.option_id })
        }
        return jsonResponse(404, { error: 'unexpected route' })
      })
    }

    function preferencePuts() {
      return fetchApi.mock.calls.filter(
        ([route, init]) =>
          route === '/agent/model-preference' && init?.method === 'PUT',
      )
    }

    it('saves Fast as the visible preference for a China caller with no saved choice', async () => {
      region.inChina = true
      mockPreferenceRoutes(dialFeatures())
      const store = useAgentModelSelectionStore()

      await store.load(null)
      await vi.waitFor(() => expect(store.selectedId).toBe('fast'))

      expect(store.selectionSource).toBe('saved_default')
      expect(store.turnModelSelection).toEqual({
        model_id: 'deepseek-v4.1-flash-v1',
        option_id: 'fast',
      })
      expect(preferencePuts()).toHaveLength(1)
    })

    it('keeps a pick the user made while the region probe was pending', async () => {
      let resolveProbe!: (inChina: boolean) => void
      region.pending = new Promise<boolean>((resolve) => {
        resolveProbe = resolve
      })
      mockPreferenceRoutes(dialFeatures())
      const store = useAgentModelSelectionStore()

      await store.load(null)
      const userPick = store.save('sonnet-5-5')
      resolveProbe(true)

      expect(await userPick).toEqual({ status: 'saved' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(store.selectedId).toBe('sonnet-5-5')
      expect(
        preferencePuts().map(
          ([, init]) =>
            (JSON.parse(String(init?.body)) as { option_id: string }).option_id,
        ),
      ).toEqual(['sonnet-5-5'])
    })

    it('does not save Fast while a turn is already sending', async () => {
      let resolveProbe!: (inChina: boolean) => void
      region.pending = new Promise<boolean>((resolve) => {
        resolveProbe = resolve
      })
      mockPreferenceRoutes(dialFeatures())
      const store = useAgentModelSelectionStore()

      await store.load(null)
      const releaseSend = useAgentSendGateStore().begin()
      resolveProbe(true)
      await new Promise((resolve) => setTimeout(resolve, 0))
      releaseSend()
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(store.selectedId).toBe('default')
      expect(preferencePuts()).toHaveLength(0)
    })

    it('keeps a saved choice for a China caller', async () => {
      region.inChina = true
      mockPreferenceRoutes(
        dialFeatures({
          selected: { selection: 'default', source: 'saved_default' },
        }),
      )
      const store = useAgentModelSelectionStore()

      await store.load(null)
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(store.selectedId).toBe('default')
      expect(preferencePuts()).toHaveLength(0)
    })

    it('leaves callers outside China on the server default', async () => {
      mockPreferenceRoutes(dialFeatures())
      const store = useAgentModelSelectionStore()

      await store.load(null)
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(store.selectedId).toBe('default')
      expect(preferencePuts()).toHaveLength(0)
    })

    it('does nothing when Fast is not offered or the load is for a thread', async () => {
      region.inChina = true
      const features = dialFeatures()
      mockPreferenceRoutes({
        ...features,
        selections: features.selections?.filter((o) => o.id !== 'fast'),
      })
      const store = useAgentModelSelectionStore()
      await store.load(null)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(store.selectedId).toBe('default')

      store.reset()
      mockPreferenceRoutes(dialFeatures())
      await store.load('thread-1')
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(store.selectedId).toBe('default')
      expect(preferencePuts()).toHaveLength(0)
    })
  })

  it('re-targets a parked blank-chat pick to the adopted thread without resetting threadId to null', async () => {
    fetchApi.mockImplementation(async (route, init) => {
      if (init?.method === 'GET') return jsonResponse(200, dialFeatures())
      if (
        route === '/agent/threads/thread-adopted/model-selection' &&
        init?.method === 'PUT'
      ) {
        const body = JSON.parse(String(init.body)) as { option_id: string }
        return jsonResponse(200, { selection: body.option_id })
      }
      return jsonResponse(404, { error: 'unexpected route' })
    })

    const store = useAgentModelSelectionStore()
    await store.load(null)
    fetchApi.mockClear()

    const releaseSend = useAgentSendGateStore().begin()
    const pendingPick = store.save('fast')
    await Promise.resolve()
    expect(fetchApi).not.toHaveBeenCalled()

    store.adoptThread('thread-adopted')
    releaseSend()

    expect(await pendingPick).toEqual({ status: 'saved' })
    expect(store.threadId).toBe('thread-adopted')
    expect(store.selectedId).toBe('fast')
    expect(store.selectionSource).toBe('thread')
    expect(fetchApi).toHaveBeenCalledWith(
      '/agent/threads/thread-adopted/model-selection',
      expect.objectContaining({ method: 'PUT' }),
    )
  })

  it('re-resolves the selected option after the send gate opens and returns unavailable if a refresh removed it', async () => {
    const withoutFast = dialFeatures({
      selections: [
        {
          id: 'default',
          kind: 'option',
          label: 'Default',
          description: 'Recommended, high intelligence',
          send: { model_id: 'opus-5-5-v1', option_id: 'default' },
        },
      ],
    })
    fetchApi
      .mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
      .mockResolvedValueOnce(jsonResponse(200, withoutFast))

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')

    const releaseSend = useAgentSendGateStore().begin()
    const pendingPick = store.save('fast')
    await store.load('thread-1', { force: true })
    fetchApi.mockClear()

    releaseSend()
    expect(await pendingPick).toEqual({ status: 'unavailable' })
    expect(fetchApi).not.toHaveBeenCalled()
  })

  it.for([
    {
      name: 'late 200 save response',
      buildPutResponse: () => jsonResponse(200, { selection: 'fast' }),
    },
    {
      name: 'late 422 model_unavailable refusal',
      buildPutResponse: () =>
        jsonResponse(422, {
          code: 'model_unavailable',
          error: 'the requested model is not available',
        }),
    },
  ])(
    'ignores a $name from a previous thread after switching threads',
    async ({ buildPutResponse }) => {
      let resolveThreadAPut!: (response: Response) => void
      fetchApi.mockImplementation(async (route, init) => {
        if (route === '/agent/features?thread_id=thread-a') {
          return jsonResponse(
            200,
            dialFeatures({
              selected: { selection: 'default', source: 'thread' },
            }),
          )
        }
        if (route === '/agent/features?thread_id=thread-b') {
          return jsonResponse(
            200,
            dialFeatures({
              selected: { selection: 'sonnet-5-5', source: 'thread' },
            }),
          )
        }
        if (
          route === '/agent/threads/thread-a/model-selection' &&
          init?.method === 'PUT'
        ) {
          return new Promise<Response>((resolve) => {
            resolveThreadAPut = resolve
          })
        }
        return jsonResponse(404, { error: 'unexpected route' })
      })

      const store = useAgentModelSelectionStore()
      await store.load('thread-a')
      const savingA = store.save('fast')
      await store.load('thread-b')
      fetchApi.mockClear()

      resolveThreadAPut(buildPutResponse())
      expect(await savingA).toEqual({ status: 'superseded' })
      expect(fetchApi).not.toHaveBeenCalled()
      expect(store.threadId).toBe('thread-b')
      expect(store.selectedId).toBe('sonnet-5-5')
    },
  )

  it('applies a deferred refresh result (including enabled: false) when an overlapping save fails with HTTP 500', async () => {
    let resolveRefresh!: (response: Response) => void
    let resolvePut!: (response: Response) => void
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveRefresh = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolvePut = resolve
        }),
      )

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')

    const refreshing = store.load('thread-1', { force: true })
    const saving = store.save('sonnet-5-5')

    resolveRefresh(
      jsonResponse(200, { schema: 1, enabled: false, selections: [] }),
    )
    await refreshing

    resolvePut(jsonResponse(500, { error: 'internal error' }))
    expect(await saving).toMatchObject({ status: 'failed' })

    expect(store.phase).toBe('unavailable')
    expect(store.hasModels).toBe(false)
    expect(store.turnModelSelection).toBeUndefined()
  })

  it('invalidates an older in-flight GET when PUT returns 404 not_supported', async () => {
    let resolveRefresh!: (response: Response) => void
    let resolvePut!: (response: Response) => void
    fetchApi
      .mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveRefresh = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolvePut = resolve
        }),
      )

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')

    const refreshing = store.load('thread-1', { force: true })
    const saving = store.save('fast')

    resolvePut(jsonResponse(404, { error: 'not found' }))
    expect(await saving).toEqual({ status: 'not_supported' })
    expect(store.phase).toBe('unavailable')

    resolveRefresh(jsonResponse(200, dialFeatures()))
    await refreshing
    expect(store.phase).toBe('unavailable')
    expect(store.hasModels).toBe(false)
  })

  it('hides models and omits the refused model override when the post-refusal reload fails with 503', async () => {
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(503, { error: 'temporarily unavailable' }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'sonnet-5-5', source: 'thread' },
          }),
        ),
      )

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')
    expect(store.turnModelSelection).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })

    await store.handleTurnModelUnavailable('thread-1', {
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })
    expect(store.phase).toBe('error')
    expect(store.hasModels).toBe(false)
    expect(store.selectedId).toBeNull()
    expect(store.turnModelSelection).toBeUndefined()

    await store.retry()
    expect(store.phase).toBe('ready')
    expect(store.selectedId).toBe('sonnet-5-5')
    expect(store.turnModelSelection).toEqual({
      model_id: 'sonnet-5-5-v1',
      option_id: 'sonnet-5-5',
    })
  })

  it('falls back to Default after turn refusal even if refreshed features still report the refused model as selected', async () => {
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')
    await store.handleTurnModelUnavailable('thread-1', {
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })

    expect(store.phase).toBe('ready')
    expect(store.selectedId).toBe('default')
    expect(store.selectionSource).toBe('default')
    expect(store.turnModelSelection).toBeUndefined()
  })

  it('skips turn model refusal when the active selection already changed to another model', async () => {
    fetchApi.mockResolvedValueOnce(
      jsonResponse(
        200,
        dialFeatures({
          selected: { selection: 'sonnet-5-5', source: 'thread' },
        }),
      ),
    )

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')
    fetchApi.mockClear()

    await store.handleTurnModelUnavailable('thread-1', {
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })
    expect(fetchApi).not.toHaveBeenCalled()
    expect(store.selectedId).toBe('sonnet-5-5')
    expect(store.turnModelSelection).toEqual({
      model_id: 'sonnet-5-5-v1',
      option_id: 'sonnet-5-5',
    })
  })

  it('does not mark a newer saved model refused when an older overlapping save returns 422', async () => {
    let resolveFirstPut!: (response: Response) => void
    let resolveSecondPut!: (response: Response) => void
    let putCall = 0
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/features?thread_id=thread-1' && putCall === 0) {
        return jsonResponse(200, dialFeatures())
      }
      if (
        route === '/agent/threads/thread-1/model-selection' &&
        init?.method === 'PUT'
      ) {
        putCall += 1
        return new Promise<Response>((resolve) => {
          if (putCall === 1) resolveFirstPut = resolve
          else resolveSecondPut = resolve
        })
      }
      return jsonResponse(503, { error: 'temporarily unavailable' })
    })

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')

    const firstSave = store.save('fast')
    const secondSave = store.save('sonnet-5-5')
    await vi.waitFor(() => expect(putCall).toBe(2))

    resolveSecondPut(jsonResponse(200, { selection: 'sonnet-5-5' }))
    expect(await secondSave).toEqual({ status: 'saved' })
    expect(store.selectedId).toBe('sonnet-5-5')

    resolveFirstPut(
      jsonResponse(422, {
        code: 'model_selection_disabled',
        error: 'disabled',
      }),
    )
    expect(await firstSave).toEqual({ status: 'disabled' })
    expect(store.selectedId).toBe('sonnet-5-5')
    expect(store.turnModelSelection).toEqual({
      model_id: 'sonnet-5-5-v1',
      option_id: 'sonnet-5-5',
    })
  })

  it('hides models and omits overrides after 422 model_selection_disabled if the reload fails with 503', async () => {
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(422, {
          code: 'model_selection_disabled',
          error: 'model selection is not enabled for this caller',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(503, { error: 'temporarily unavailable' }),
      )

    const store = useAgentModelSelectionStore()
    await store.load('thread-1')
    expect(await store.save('sonnet-5-5')).toEqual({ status: 'disabled' })
    expect(store.phase).toBe('error')
    expect(store.hasModels).toBe(false)
    expect(store.turnModelSelection).toBeUndefined()
  })

  it('re-fetches features when switching threads and reuses fresh cache on the same thread', async () => {
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'fast', source: 'thread' },
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'sonnet-5-5', source: 'thread' },
          }),
        ),
      )
    const store = useAgentModelSelectionStore()

    await store.load('thread-a')
    expect(store.selectedId).toBe('fast')
    await store.load('thread-a')
    expect(fetchApi).toHaveBeenCalledTimes(1)

    await store.load('thread-b')
    expect(fetchApi).toHaveBeenCalledTimes(2)
    expect(store.selectedId).toBe('sonnet-5-5')
  })

  it('ignores an earlier thread load that resolves after switching to another thread', async () => {
    let resolveThreadA!: (response: Response) => void
    fetchApi
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveThreadA = resolve
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'sonnet-5-5', source: 'thread' },
          }),
        ),
      )
    const store = useAgentModelSelectionStore()

    const loadingA = store.load('thread-a')
    const loadingB = store.load('thread-b')
    await loadingB

    resolveThreadA(
      jsonResponse(
        200,
        dialFeatures({
          selected: { selection: 'fast', source: 'thread' },
        }),
      ),
    )
    await loadingA

    expect(store.threadId).toBe('thread-b')
    expect(store.selectedId).toBe('sonnet-5-5')
  })

  it('parks a model save behind the send gate and lets a newer pick supersede an earlier parked pick', async () => {
    fetchApi.mockImplementation(async (_route, init) => {
      if (init?.method === 'GET') return jsonResponse(200, dialFeatures())
      const body = JSON.parse(String(init?.body)) as { option_id: string }
      return jsonResponse(200, { selection: body.option_id })
    })
    const store = useAgentModelSelectionStore()
    await store.load('thread-1')
    fetchApi.mockClear()

    const releaseSend = useAgentSendGateStore().begin()
    const firstSave = store.save('fast')
    const secondSave = store.save('sonnet-5-5')
    await Promise.resolve()
    expect(fetchApi).not.toHaveBeenCalled()

    releaseSend()
    expect(await firstSave).toEqual({ status: 'superseded' })
    expect(await secondSave).toEqual({ status: 'saved' })
    expect(fetchApi).toHaveBeenCalledTimes(1)
    expect(store.selectedId).toBe('sonnet-5-5')
  })

  it('keeps the prior turn model selection while a save PUT is in flight and exposes the new selection once committed', async () => {
    let resolveSave!: (response: Response) => void
    fetchApi
      .mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveSave = resolve
        }),
      )
    const store = useAgentModelSelectionStore()
    await store.load('thread-1')
    expect(store.selectedId).toBe('default')
    expect(store.turnModelSelectionForThread('thread-1')).toBeUndefined()

    const saving = store.save('fast')
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2))

    expect(store.selectedId).toBe('default')
    expect(store.turnModelSelectionForThread('thread-1')).toBeUndefined()

    resolveSave(jsonResponse(200, { selection: 'fast' }))
    expect(await saving).toEqual({ status: 'saved' })
    expect(store.selectedId).toBe('fast')
    expect(store.turnModelSelectionForThread('thread-1')).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'fast',
    })
  })

  it('falls back to default and refreshes features on 422 model_unavailable during save, and disables on 422 model_selection_disabled', async () => {
    const refreshed = dialFeatures({
      selected: { selection: 'sonnet-5-5', source: 'saved_default' },
      selections: [
        {
          id: 'default',
          kind: 'option',
          label: 'Default',
          description: 'Recommended, high intelligence',
          send: { model_id: 'opus-5-5-v1', option_id: 'default' },
        },
        {
          id: 'sonnet-5-5',
          kind: 'model',
          label: 'Claude Sonnet 5.5',
          send: { model_id: 'sonnet-5-5-v1', option_id: 'sonnet-5-5' },
        },
      ],
    })
    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'sonnet-5-5', source: 'saved_default' },
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(422, {
          code: 'model_unavailable',
          error: 'the requested model is not available',
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, refreshed))
    const store = useAgentModelSelectionStore()
    await store.load(null)

    expect(await store.save('fast')).toEqual({ status: 'unavailable' })
    expect(store.selections.map((option) => option.id)).toEqual([
      'default',
      'sonnet-5-5',
    ])
    expect(store.selectedId).toBe('default')
    expect(store.selectionSource).toBe('default')
    expect(store.turnModelSelection).toBeUndefined()

    fetchApi
      .mockResolvedValueOnce(
        jsonResponse(422, {
          code: 'model_selection_disabled',
          error: 'model selection is not enabled for this caller',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { schema: 1, enabled: false, selections: [] }),
      )

    expect(await store.save('default')).toEqual({ status: 'disabled' })
    expect(store.phase).toBe('unavailable')
    expect(store.hasModels).toBe(false)
  })

  it('transitions to unavailable when the save route returns 404', async () => {
    fetchApi
      .mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
      .mockResolvedValueOnce(jsonResponse(404, { error: 'not found' }))
    const store = useAgentModelSelectionStore()
    await store.load(null)

    expect(await store.save('fast')).toEqual({ status: 'not_supported' })
    expect(store.phase).toBe('unavailable')
    expect(store.hasModels).toBe(false)
  })

  it('exposes the prior thread model for display only while switching threads without leaking into send or save', async () => {
    let resolveFirst!: (r: Response) => void
    let resolveSwitch!: (r: Response) => void
    fetchApi
      .mockReturnValueOnce(new Promise<Response>((r) => (resolveFirst = r)))
      .mockReturnValueOnce(new Promise<Response>((r) => (resolveSwitch = r)))
    const store = useAgentModelSelectionStore()

    const initialLoad = store.load('thread-a')
    expect(store.switchingDisplayModel).toBeNull()
    resolveFirst(
      jsonResponse(
        200,
        dialFeatures({ selected: { selection: 'fast', source: 'thread' } }),
      ),
    )
    await initialLoad

    const switchLoad = store.load('thread-b')
    expect(store.phase).toBe('loading')
    expect(store.hasModels).toBe(false)
    expect(store.selectedModel).toBeNull()
    expect(store.switchingDisplayModel?.id).toBe('fast')
    expect(store.turnModelSelectionForThread('thread-b')).toBeUndefined()
    expect(await store.save('fast')).toEqual({ status: 'unavailable' })

    resolveSwitch(
      jsonResponse(
        200,
        dialFeatures({
          selected: { selection: 'sonnet-5-5', source: 'thread' },
        }),
      ),
    )
    await switchLoad
    expect(store.phase).toBe('ready')
    expect(store.switchingDisplayModel).toBeNull()
    expect(store.selectedId).toBe('sonnet-5-5')
  })

  it.for(['put-first', 'get-first'] as const)(
    'exits loading when PUT returns an unknown selection id while a same-thread load is in flight (%s)',
    async (order) => {
      let resolvePut!: (r: Response) => void
      let resolveReload!: (r: Response) => void
      const refreshed = dialFeatures({
        selected: { selection: 'sonnet-5-5', source: 'thread' },
      })
      fetchApi
        .mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
        .mockReturnValueOnce(new Promise<Response>((r) => (resolvePut = r)))
        .mockReturnValueOnce(new Promise<Response>((r) => (resolveReload = r)))
      const store = useAgentModelSelectionStore()
      await store.load('thread-1')

      const saving = store.save('fast')
      await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2))
      const reloading = store.load('thread-1', { force: true })
      await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(3))

      if (order === 'put-first') {
        resolvePut(jsonResponse(200, { selection: 'unknown-selection-id' }))
        expect(await saving).toEqual({ status: 'saved' })
        resolveReload(jsonResponse(200, refreshed))
        await reloading
      } else {
        resolveReload(jsonResponse(200, refreshed))
        await reloading
        resolvePut(jsonResponse(200, { selection: 'unknown-selection-id' }))
        expect(await saving).toEqual({ status: 'saved' })
      }

      expect(store.phase).toBe('ready')
      expect(store.selectedId).toBe('sonnet-5-5')
    },
  )
})
