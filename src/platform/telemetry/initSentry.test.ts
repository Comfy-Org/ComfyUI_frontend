import type { Event } from '@sentry/vue'
import {
  BrowserClient,
  defaultStackParser,
  init as sentryInit,
  makeFetchTransport,
} from '@sentry/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock(import('@sentry/vue'), { spy: true })

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

import { initSentry, resolveSentryEnvironment } from './initSentry'
import { resetSentryRepeatCapForTests } from './sentryRepeatCap'

beforeEach(() => {
  vi.mocked(sentryInit).mockReturnValue(undefined)
  resetSentryRepeatCapForTests()
})

function initOptions(isCloud: boolean) {
  initSentry({
    app: createApp({}),
    dsn: 'https://public@example.invalid/1',
    enabled: true,
    isCloud,
  })
  return vi.mocked(sentryInit).mock.lastCall![0]!
}

function nonCloudFilter(event: Event) {
  const options = initOptions(false)
  const client = new BrowserClient({
    stackParser: defaultStackParser,
    transport: makeFetchTransport,
    integrations: [],
    denyUrls: options.denyUrls,
  })
  const integrations = Array.isArray(options.integrations)
    ? options.integrations
    : []
  return integrations.reduce<Event | null | PromiseLike<Event | null>>(
    (current, integration) =>
      current && integration.processEvent
        ? integration.processEvent(current as Event, {}, client)
        : current,
    event,
  )
}

function eventFrom(filename: string) {
  return {
    exception: {
      values: [
        {
          type: 'Error',
          value: 'boom',
          stacktrace: { frames: [{ filename }] },
        },
      ],
    },
  }
}

it('sizes the resource timing buffer during Sentry init, not at diagnostics import', async () => {
  const setBufferSize = vi.spyOn(performance, 'setResourceTimingBufferSize')
  vi.resetModules()
  await import('./vueDirectiveErrorDiagnostics')
  expect(setBufferSize).not.toHaveBeenCalled()

  initOptions(true)

  expect(setBufferSize).toHaveBeenCalledExactlyOnceWith(1000)

  vi.stubGlobal('performance', fromPartial<Performance>({}))
  initOptions(true)

  expect(sentryInit).toHaveBeenCalledTimes(2)
})

it('keeps Sentry default integrations enabled on cloud', () => {
  expect(initOptions(true).defaultIntegrations).not.toBe(false)
})

it('disables default integrations on non-cloud builds', () => {
  expect(initOptions(false).defaultIntegrations).toBe(false)
})

it.for([
  'chrome-extension://abcdef/content.js',
  'moz-extension://abcdef/content.js',
  'safari-extension://abcdef/content.js',
  'safari-web-extension://abcdef/content.js',
  'ms-browser-extension://abcdef/content.js',
])('drops non-cloud errors whose stack originates in %s', (filename) => {
  expect(nonCloudFilter(eventFrom(filename))).toBeNull()
})

it('keeps non-cloud errors from first-party scripts', () => {
  const event = eventFrom('https://example.com/assets/index.js')
  expect(nonCloudFilter(event)).toBe(event)
})

it('installs the third-party error filter in the send sanitizer', () => {
  initSentry({
    app: createApp({}),
    dsn: 'https://public@example.invalid/1',
    enabled: true,
    isCloud: false,
  })

  const options = vi.mocked(sentryInit).mock.calls.at(-1)?.[0]
  const beforeSend = options?.beforeSend
  expect(
    beforeSend?.(
      fromPartial({
        message: 'Invalid call to runtime.sendMessage(). Tab not found.',
      }),
      {},
    ),
  ).toBeNull()
})

it('groups WorkspaceApiError events in the send sanitizer', () => {
  const error = new WorkspaceApiError(
    'Request failed',
    503,
    'unavailable',
    undefined,
    'listWorkspaces',
  )

  expect(
    initOptions(true).beforeSend?.(fromPartial({}), {
      originalException: error,
    }),
  ).toMatchObject({
    fingerprint: ['WorkspaceApiError', 'listWorkspaces', '503', 'unavailable'],
  })
})

it('caps outgoing redacted fingerprints as one signature', () => {
  const beforeSend = initOptions(true).beforeSend
  assert.exists(beforeSend)
  const kept = Array.from({ length: 4 }, (_, token) =>
    Boolean(
      beforeSend(
        fromPartial({
          fingerprint: [
            'asset',
            `https://files.example/image.png?token=${token}`,
          ],
        }),
        {},
      ),
    ),
  )

  expect(kept).toEqual([true, true, true, false])
})

it('redacts URL secrets from events, breadcrumbs, and spans', () => {
  initSentry({
    app: createApp({}),
    dsn: 'https://public@example.invalid/1',
    enabled: true,
    isCloud: true,
  })

  const options = vi.mocked(sentryInit).mock.calls.at(-1)?.[0]
  const secretUrl = 'https://user:secret@example.com/model.glb?token=private'
  expect(
    options?.beforeBreadcrumb?.({
      message: `fetch ${secretUrl}`,
      data: { url: secretUrl },
    }),
  ).toMatchObject({
    message: 'fetch https://example.com/model.glb',
    data: { url: 'https://example.com/model.glb' },
  })
  expect(
    options?.beforeSend?.(
      fromPartial({
        tags: { source: secretUrl },
        extra: { source: secretUrl },
        contexts: { model: { source: secretUrl } },
        request: {
          url: secretUrl,
          query_string: 'token=private',
          data: { source: secretUrl },
          headers: { referer: secretUrl },
        },
        exception: {
          values: [
            {
              type: `AssetError ${secretUrl}`,
              value: `failed ${secretUrl}`,
              stacktrace: {
                frames: [{ filename: secretUrl, abs_path: secretUrl }],
              },
            },
          ],
        },
      }),
      {},
    ),
  ).toMatchObject({
    tags: { source: 'https://example.com/model.glb' },
    extra: { source: 'https://example.com/model.glb' },
    contexts: { model: { source: 'https://example.com/model.glb' } },
    request: {
      url: 'https://example.com/model.glb',
      query_string: '[Redacted]',
      data: { source: 'https://example.com/model.glb' },
      headers: { referer: 'https://example.com/model.glb' },
    },
    exception: {
      values: [
        {
          type: 'AssetError https://example.com/model.glb',
          value: 'failed https://example.com/model.glb',
          stacktrace: {
            frames: [
              {
                filename: 'https://example.com/model.glb',
                abs_path: 'https://example.com/model.glb',
              },
            ],
          },
        },
      ],
    },
  })
  expect(
    options?.beforeSendSpan?.(
      fromPartial({
        data: {
          source: secretUrl,
          sources: [secretUrl, null, 'safe'],
        },
        description: `GET ${secretUrl}`,
        span_id: '1234567890abcdef',
        start_timestamp: 1,
        trace_id: '1234567890abcdef1234567890abcdef',
        links: [
          {
            trace_id: '1234567890abcdef1234567890abcdef',
            span_id: '1234567890abcdef',
            sampled: true,
            attributes: { source: secretUrl },
          },
        ],
      }),
    ),
  ).toMatchObject({
    description: 'GET https://example.com/model.glb',
    data: {
      source: 'https://example.com/model.glb',
      sources: ['https://example.com/model.glb', null, 'safe'],
    },
    links: [{ attributes: { source: 'https://example.com/model.glb' } }],
  })
})

it('redacts URL secrets from error fingerprints', () => {
  const failure = new Error(
    'Widget serializer failed for https://alice:password@files.example/image.png?token=privateAlpha#secretFragment',
  )
  const beforeSend = initOptions(true).beforeSend
  assert.exists(beforeSend)

  const event = beforeSend(
    fromPartial({
      fingerprint: [
        'widget_serialization_failed',
        failure.name,
        failure.message,
      ],
      exception: { values: [{ type: failure.name, value: failure.message }] },
    }),
    { originalException: failure },
  )

  expect(event).toMatchObject({
    fingerprint: [
      'widget_serialization_failed',
      'Error',
      'Widget serializer failed for https://files.example/image.png',
    ],
    exception: {
      values: [
        {
          value: 'Widget serializer failed for https://files.example/image.png',
        },
      ],
    },
  })
  expect(JSON.stringify(event)).not.toMatch(
    /alice|password|privateAlpha|secretFragment/,
  )
})

it.for([
  {
    kind: 'tuple',
    queryString: [['token', 'private']] satisfies [string, string][],
    expected: [['token', '[Redacted]']],
  },
  {
    kind: 'record',
    queryString: { token: 'private' },
    expected: { token: '[Redacted]' },
  },
])('redacts $kind Sentry query strings', ({ queryString, expected }) => {
  const beforeSend = initOptions(true).beforeSend
  assert.exists(beforeSend)

  expect(
    beforeSend(fromPartial({ request: { query_string: queryString } }), {}),
  ).toMatchObject({ request: { query_string: expected } })
})

it('redacts URL secrets from sampled transactions', () => {
  initSentry({
    app: createApp({}),
    dsn: 'https://public@example.invalid/1',
    enabled: true,
    isCloud: true,
  })

  const options = vi.mocked(sentryInit).mock.calls.at(-1)?.[0]
  const secretUrl = 'https://user:secret@example.com/model.glb?token=private'
  assert.exists(options?.beforeSendTransaction)

  expect(
    options.beforeSendTransaction(
      fromPartial({
        type: 'transaction',
        transaction: '/callback?code=private',
        tags: { source: secretUrl },
        extra: { source: secretUrl },
        contexts: {
          trace: { trace_id: 'abc', span_id: 'def', source: secretUrl },
        },
        request: { url: secretUrl, headers: { Referer: secretUrl } },
      }),
      {},
    ),
  ).toMatchObject({
    transaction: '/callback',
    tags: { source: 'https://example.com/model.glb' },
    extra: { source: 'https://example.com/model.glb' },
    contexts: {
      trace: {
        trace_id: 'abc',
        span_id: 'def',
        source: 'https://example.com/model.glb',
      },
    },
    request: {
      url: 'https://example.com/model.glb',
      headers: { Referer: 'https://example.com/model.glb' },
    },
  })
})

it.for([
  ['cloud.comfy.org', 'production'],
  ['stagingcloud.comfy.org', 'staging'],
  ['testcloud.comfy.org', 'test'],
  ['pr-123.testenvs.comfy.org', 'preview'],
  ['example.com', undefined],
] as const)('maps cloud host %s to Sentry environment %s', ([host, env]) => {
  expect(resolveSentryEnvironment(host)).toBe(env)
})

it('sets the Sentry environment from the hostname on cloud only', () => {
  vi.stubGlobal('location', { hostname: 'stagingcloud.comfy.org' })
  try {
    expect(initOptions(true).environment).toBe('staging')
    expect(initOptions(false).environment).toBeUndefined()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('names the cloud Sentry release after the deployed commit', () => {
  // The cloud build uploads source maps and creates its Sentry release under
  // the commit SHA, so `resolve inRelease <sha>` only sees regressions when
  // cloud events carry that same release name.
  expect(initOptions(true).release).toBe(__COMFYUI_FRONTEND_COMMIT__)
  expect(initOptions(false).release).toBe(__COMFYUI_FRONTEND_VERSION__)
})

it('tags every Sentry event with the frontend commit', () => {
  expect(initOptions(true).initialScope).toEqual({
    tags: {
      frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
      frontend_version: __COMFYUI_FRONTEND_VERSION__,
    },
  })
  expect(initOptions(false).initialScope).toEqual({
    tags: expect.objectContaining({
      frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
    }),
  })
})

it.for(['electronAPI', '__comfyDesktop2'])(
  'identifies Desktop from the %s bridge on local Sentry events',
  (bridge) => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
    vi.stubGlobal(bridge, {})
    expect(initOptions(false).initialScope).toEqual({
      tags: {
        frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
        distribution: __DISTRIBUTION__,
        desktop_host: 'true',
        os_platform: 'Win32',
      },
    })
  },
)

it('reports a browser host and unknown platform when neither is exposed', () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('')
  expect(initOptions(false).initialScope).toEqual({
    tags: {
      frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
      distribution: __DISTRIBUTION__,
      desktop_host: 'false',
      os_platform: 'unknown',
    },
  })
})

it('tags cloud Sentry events with the RUM session, not local ones', () => {
  const cloudEvent = initOptions(true).beforeSend!(
    fromPartial({ exception: { values: [] } }),
    {},
  ) as Event
  expect(cloudEvent.tags).toHaveProperty('rum_session_id')

  const localEvent = initOptions(false).beforeSend!(
    fromPartial({ exception: { values: [] } }),
    {},
  ) as Event | null
  expect(localEvent?.tags?.rum_session_id).toBeUndefined()
})
