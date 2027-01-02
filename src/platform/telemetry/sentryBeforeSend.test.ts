import type { ErrorEvent } from '@sentry/vue'
import { describe, expect, it } from 'vitest'

import { AuthStoreError } from '@/platform/auth/stores/authStore'
import {
  NoWorkspaceAccessError,
  WorkspaceApiError,
} from '@/platform/remote/ingest/ingestApiError'
import { UserFileRequestError } from '@/platform/workflow/management/stores/userFileRequestError'

import { sentryBeforeSend } from './sentryBeforeSend'

function eventFor(error: Error): ErrorEvent {
  return {
    type: undefined,
    tags: { surface: 'billing' },
    exception: { values: [{ type: error.name, value: error.message }] },
  }
}

function authEventFor(
  error: Error,
  overrides: Partial<ErrorEvent> = {},
): ErrorEvent {
  return {
    type: undefined,
    level: 'error',
    tags: { surface: 'workspace', error_type: 'failure_loading_projects' },
    exception: { values: [{ type: error.name, value: error.message }] },
    ...overrides,
  }
}

describe('sentryBeforeSend missing auth header', () => {
  it('groups a signed-in token gap by caller across languages and keeps it an error', () => {
    const english = new AuthStoreError(
      'User not authenticated',
      undefined,
      'auth_header_unavailable',
    )
    const spanish = new AuthStoreError(
      'Usuario no autenticado',
      undefined,
      'auth_header_unavailable',
    )

    const first = sentryBeforeSend(authEventFor(english), {
      originalException: english,
    })
    const second = sentryBeforeSend(authEventFor(spanish), {
      originalException: spanish,
    })

    expect(first?.fingerprint).toEqual([
      'AuthStoreError',
      'auth_header_unavailable',
      'failure_loading_projects',
    ])
    expect(second?.fingerprint).toEqual(first?.fingerprint)
    expect(first?.level).toBe('error')
    expect(first?.tags).toMatchObject({
      auth_store_code: 'auth_header_unavailable',
    })
  })

  it('reports a read with nobody signed in as a warning', () => {
    const error = new AuthStoreError(
      'User not authenticated',
      undefined,
      'not_authenticated',
    )

    const result = sentryBeforeSend(authEventFor(error), {
      originalException: error,
    })

    expect(result?.level).toBe('warning')
    expect(result?.fingerprint).toEqual([
      'AuthStoreError',
      'not_authenticated',
      'failure_loading_projects',
    ])
  })

  it('keeps an explicit caller error level for a signed-out read', () => {
    const error = new AuthStoreError(
      'User not authenticated',
      undefined,
      'not_authenticated',
    )

    const result = sentryBeforeSend(authEventFor(error), {
      originalException: error,
      captureContext: { level: 'error' },
    })

    expect(result?.level).toBe('error')
  })

  it('keeps a grouping the caller already chose', () => {
    const error = new AuthStoreError(
      'User not authenticated',
      undefined,
      'auth_header_unavailable',
    )
    const fingerprint = ['agent-consent-workspace-scope', 'x', 'AuthStoreError']

    const result = sentryBeforeSend(
      authEventFor(error, { level: 'warning', fingerprint }),
      { originalException: error },
    )

    expect(result?.fingerprint).toEqual(fingerprint)
    expect(result?.level).toBe('warning')
  })

  it('leaves other auth store errors alone', () => {
    const error = new AuthStoreError('Bad', 500, 'server_error')
    const event = authEventFor(error)

    expect(sentryBeforeSend(event, { originalException: error })).toEqual(event)
  })
})

describe('sentryBeforeSend', () => {
  it.for([
    {
      name: 'a server rejection',
      error: new WorkspaceApiError(
        'Bad',
        409,
        'ALREADY_SUBSCRIBED',
        undefined,
        'subscribe',
      ),
      fingerprint: [
        'WorkspaceApiError',
        'subscribe',
        '409',
        'ALREADY_SUBSCRIBED',
      ],
      tags: {
        workspace_api_operation: 'subscribe',
        workspace_api_status: '409',
        workspace_api_code: 'ALREADY_SUBSCRIBED',
      },
    },
    {
      name: 'a request that got no response',
      error: new WorkspaceApiError(
        'Network Error',
        undefined,
        undefined,
        undefined,
        'getBillingStatus',
      ),
      fingerprint: ['WorkspaceApiError', 'getBillingStatus', 'none', 'none'],
      tags: {
        workspace_api_operation: 'getBillingStatus',
        workspace_api_status: 'none',
        workspace_api_code: 'none',
      },
    },
    {
      name: 'a no-workspace refusal',
      error: new NoWorkspaceAccessError('No workspace', 403, 'list'),
      fingerprint: [
        'NoWorkspaceAccessError',
        'list',
        '403',
        'no_workspace_access',
      ],
      tags: {
        workspace_api_operation: 'list',
        workspace_api_status: '403',
        workspace_api_code: 'no_workspace_access',
      },
    },
  ])(
    'groups $name by operation, status and code',
    ({ error, fingerprint, tags }) => {
      expect(
        sentryBeforeSend(eventFor(error), { originalException: error }),
      ).toMatchObject({
        fingerprint,
        tags: { surface: 'billing', ...tags },
      })
    },
  )

  it('tags but keeps default grouping when the operation is unknown', () => {
    const error = new WorkspaceApiError('declined', 402, 'card_declined')

    const sent = sentryBeforeSend(eventFor(error), {
      originalException: error,
    })

    expect(sent?.fingerprint).toBeUndefined()
    expect(sent?.tags).toEqual({
      surface: 'billing',
      workspace_api_status: '402',
      workspace_api_code: 'card_declined',
    })
  })

  it('leaves other errors untouched', () => {
    const error = new Error('boom')
    const event = eventFor(error)

    expect(sentryBeforeSend(event, { originalException: error })).toBe(event)
  })

  it('drops a rethrown workflow load still rate-limited after retries', () => {
    const error = new UserFileRequestError('load', 429, 'Too Many Requests')

    expect(
      sentryBeforeSend(eventFor(error), { originalException: error }),
    ).toBeNull()
  })

  it('keeps other workflow load failures', () => {
    const error = new UserFileRequestError('load', 500, 'Internal Server Error')
    const event = eventFor(error)

    expect(sentryBeforeSend(event, { originalException: error })).toBe(event)
  })

  it('still drops third-party noise', () => {
    const error = new DOMException('aborted', 'AbortError')

    expect(
      sentryBeforeSend(eventFor(error), { originalException: error }),
    ).toBeNull()
  })

  it('adds Vue directive diagnostics to retained events', () => {
    const event = {
      type: undefined,
      exception: {
        values: [
          {
            value: 'undefined is not a function',
            stacktrace: { frames: [{ function: 'withDirectives' }] },
          },
        ],
      },
    } satisfies ErrorEvent

    expect(sentryBeforeSend(event, {})?.tags?.diagnostic).toBe(
      'vue_directive_runtime',
    )
  })

  it('tags a custom extension when it owns the top stack frame', () => {
    const event = {
      type: undefined,
      tags: { surface: 'platform' },
      exception: {
        values: [
          {
            value: "Cannot read properties of null (reading 'readPixels')",
            stacktrace: {
              frames: [
                {
                  abs_path:
                    'https://cloud.comfy.org/extensions/radiance/radiance_viewer.js',
                },
                {
                  filename: '/extensions/radiance/radiance_webgl.js',
                },
              ],
            },
          },
        ],
      },
    } satisfies ErrorEvent

    expect(sentryBeforeSend(event, {})).toMatchObject({
      tags: {
        surface: 'platform',
        error_origin: 'extension',
        extension: 'radiance',
      },
    })
  })

  it('tags a third-party script when it owns the top stack frame', () => {
    const event = {
      type: undefined,
      exception: {
        values: [
          {
            value: 'Unexpected end of script',
            stacktrace: {
              frames: [
                {
                  abs_path:
                    'https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js',
                },
              ],
            },
          },
        ],
      },
    } satisfies ErrorEvent

    expect(sentryBeforeSend(event, {})).toMatchObject({
      tags: { error_origin: 'third_party' },
    })
  })

  it('tags a third-party script below an unidentifiable top frame', () => {
    const event = {
      type: undefined,
      exception: {
        values: [
          {
            value: '_etmc is not defined',
            stacktrace: {
              frames: [
                { abs_path: 'https://www.googletagmanager.com/gtm.js' },
                { filename: '<anonymous>' },
              ],
            },
          },
        ],
      },
    } satisfies ErrorEvent

    expect(sentryBeforeSend(event, {})).toMatchObject({
      tags: { error_origin: 'third_party' },
    })
  })

  function eventWithFrames(
    value: string,
    frames: {
      abs_path?: string
      filename?: string
      function?: string
      lineno?: number
      colno?: number
    }[],
  ): ErrorEvent {
    return {
      type: undefined,
      exception: { values: [{ value, stacktrace: { frames } }] },
    }
  }

  const APP_CHUNK = 'https://cloud.comfy.org/assets/main-BoyDzBo-.js'
  const GTM = 'https://www.googletagmanager.com/gtm.js'

  it('tags a vendor tag script inserted through the insertBefore patch', () => {
    const event = eventWithFrames('ym is not defined', [
      { abs_path: GTM, function: 'TS' },
      { abs_path: APP_CHUNK, function: 'e.insertBefore' },
      { abs_path: '<anonymous>' },
    ])

    expect(sentryBeforeSend(event, {})).toMatchObject({
      tags: { error_origin: 'third_party' },
    })
  })

  it.for([
    {
      case: 'the app inserts through the patch',
      frames: [
        { abs_path: APP_CHUNK, function: 'mountWidget' },
        { abs_path: APP_CHUNK, function: 'e.insertBefore' },
      ],
    },
    {
      case: 'the patch is the only located frame',
      frames: [
        { abs_path: APP_CHUNK, function: 'e.insertBefore' },
        { abs_path: '<anonymous>' },
      ],
    },
    {
      case: 'a vendor script calls a non-insert app frame',
      frames: [
        { abs_path: GTM, function: 'TS' },
        { abs_path: APP_CHUNK, function: 'handleTagEvent' },
      ],
    },
  ])('keeps the error first-party when $case', ({ frames }) => {
    const result = sentryBeforeSend(
      eventWithFrames('x is undefined', frames),
      {},
    )
    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
  })

  it('keeps a first-party top frame actionable when an extension appears below it', () => {
    const event = {
      type: undefined,
      exception: {
        values: [
          {
            value: 'Application failed',
            stacktrace: {
              frames: [
                { filename: '/extensions/comfyui-foo/main.js' },
                { filename: 'https://cloud.comfy.org/assets/app.js' },
                { filename: 'native' },
                { filename: '<anonymous>' },
              ],
            },
          },
        ],
      },
    } satisfies ErrorEvent

    const result = sentryBeforeSend(event, {})
    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
    expect(result?.tags?.extension).toBeUndefined()
  })

  it.for([
    '/extensions/core/slotDefaults.js',
    '/extensions/cloud/agentPanel.js',
    '../../src/extensions/core/slotDefaults.ts',
  ])('keeps the first-party extension path %s actionable', (filename) => {
    const event = {
      type: undefined,
      exception: {
        values: [
          {
            value: 'Application failed',
            stacktrace: { frames: [{ filename }] },
          },
        ],
      },
    } satisfies ErrorEvent

    const result = sentryBeforeSend(event, {})
    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
    expect(result?.tags?.extension).toBeUndefined()
  })

  it.for([
    {
      case: 'a single anonymous frame',
      frames: [
        {
          filename: '<anonymous>',
          abs_path: '<anonymous>',
          lineno: 1,
          colno: 1,
        },
      ],
    },
    {
      case: 'anonymous and native frames only',
      frames: [
        { abs_path: '<anonymous>', function: 'Ze', lineno: 1, colno: 444 },
        { filename: '[native code]' },
        { abs_path: '<anonymous>', lineno: 1, colno: 1 },
      ],
    },
    {
      case: 'a top-level eval frame with no file',
      frames: [{ function: 'eval', lineno: 1, colno: 206 }],
    },
    {
      case: 'a handler frame from a script with no URL',
      frames: [{ function: 'i.onchange', lineno: 24, colno: 23 }],
    },
  ])('tags an error thrown only from evaluated code: $case', ({ frames }) => {
    expect(
      sentryBeforeSend(eventWithFrames('fetchApi is not defined', frames), {}),
    ).toMatchObject({ tags: { error_origin: 'third_party' } })
  })

  it('leaves an engine builtin frame without a line number untagged', () => {
    const result = sentryBeforeSend(
      eventWithFrames('Cannot convert undefined or null to object', [
        { filename: '<anonymous>', function: 'entries' },
      ]),
      {},
    )
    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
  })

  it('leaves a fileless frame without a line number untagged', () => {
    const result = sentryBeforeSend(
      eventWithFrames("Cannot read properties of undefined (reading 'up')", [
        { function: 'eval' },
      ]),
      {},
    )
    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
  })

  it('keeps an app frame above an eval frame first-party', () => {
    const result = sentryBeforeSend(
      eventWithFrames('x is undefined', [
        { function: 'eval', lineno: 1, colno: 206 },
        { abs_path: APP_CHUNK, function: 'loadWorkflow' },
      ]),
      {},
    )
    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
  })

  it('keeps an app frame above anonymous frames first-party', () => {
    const result = sentryBeforeSend(
      eventWithFrames('x is undefined', [
        { abs_path: '<anonymous>', lineno: 1, colno: 1 },
        { abs_path: APP_CHUNK, function: 'loadWorkflow' },
      ]),
      {},
    )
    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
  })

  it.for(['[native code]', 'native', '   '])(
    'leaves origin untagged for an unidentifiable top frame %s',
    (path) => {
      const event = {
        type: undefined,
        exception: {
          values: [
            {
              value: 'Application failed',
              stacktrace: { frames: [{ filename: path }] },
            },
          ],
        },
      } satisfies ErrorEvent

      const result = sentryBeforeSend(event, {})
      expect(result).not.toBeNull()
      expect(result?.tags?.error_origin).toBeUndefined()
      expect(result?.tags?.extension).toBeUndefined()
    },
  )

  it.for([
    "Cannot destructure property 'useSessionCookie' of '(intermediate value)' as it is undefined.",
    "Cannot read properties of undefined (reading 'useWorkspaceAuthStore')",
    "undefined is not an object (evaluating 'workspaceAuthStore.user')",
    'undefined has no properties',
  ])(
    'tags an immediate undefined follow-on from a stale chunk: %s',
    (value) => {
      const event = {
        type: undefined,
        timestamp: 100,
        tags: { error_type: 'workspace_auth_gate_initialization_failure' },
        breadcrumbs: [
          {
            timestamp: 99.998,
            category: 'console',
            message:
              '[Reported error]: vite_preload_error TypeError: Failed to fetch dynamically imported module',
          },
          {
            timestamp: 99.999,
            category: 'sentry.event',
            message: 'TypeError: Failed to fetch dynamically imported module',
          },
        ],
        exception: {
          values: [{ value }],
        },
      } satisfies ErrorEvent

      expect(sentryBeforeSend(event, {})).toMatchObject({
        tags: {
          error_type: 'workspace_auth_gate_initialization_failure',
          error_cause: 'vite_preload_error',
        },
      })
    },
  )

  it('does not attribute an unrelated error inside the follow-on window', () => {
    const event = {
      type: undefined,
      timestamp: 100,
      breadcrumbs: [
        {
          timestamp: 99.998,
          message:
            '[Reported error]: vite_preload_error TypeError: Failed to fetch dynamically imported module',
        },
      ],
      exception: {
        values: [{ value: 'Billing request failed with status 500' }],
      },
    } satisfies ErrorEvent

    expect(sentryBeforeSend(event, {})?.tags?.error_cause).toBeUndefined()
  })

  it.for([
    {
      name: 'the preload error itself',
      event: {
        type: undefined,
        timestamp: 100,
        tags: { error_type: 'vite_preload_error' },
        breadcrumbs: [
          {
            timestamp: 99.999,
            message: '[Reported error]: vite_preload_error TypeError: import',
          },
        ],
      },
    },
    {
      name: 'an error more than five seconds later',
      event: {
        type: undefined,
        timestamp: 106,
        breadcrumbs: [
          {
            timestamp: 100,
            message: '[Reported error]: vite_preload_error TypeError: import',
          },
        ],
      },
    },
    {
      name: 'an event without a client timestamp',
      event: {
        type: undefined,
        breadcrumbs: [
          {
            timestamp: 100,
            message: '[Reported error]: vite_preload_error TypeError: import',
          },
        ],
      },
    },
  ] satisfies Array<{ name: string; event: ErrorEvent }>)(
    'does not attribute $name to a stale chunk',
    ({ event }) => {
      expect(sentryBeforeSend(event, {})).toBe(event)
      expect(sentryBeforeSend(event, {})?.tags?.error_cause).toBeUndefined()
    },
  )
})

describe('sentryBeforeSend foreign thrown values', () => {
  function reported(value: string): ErrorEvent {
    return {
      type: undefined,
      tags: { surface: 'billing' },
      exception: {
        values: [
          {
            type: 'Error',
            value,
            stacktrace: {
              frames: [
                {
                  function: 'reportBillingRefreshError',
                  abs_path: 'https://cloud.comfy.org/assets/index-abc.js',
                },
              ],
            },
          },
        ],
      },
    }
  }

  it('tags a fetch wrapper illegal access value as third-party', () => {
    expect(sentryBeforeSend(reported('illegal access'), {})).toMatchObject({
      tags: { surface: 'billing', error_origin: 'third_party' },
    })
  })

  it('leaves another first-party message untagged', () => {
    const result = sentryBeforeSend(reported('illegal access to billing'), {})

    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
  })

  it('leaves a first-party error with an illegal access cause untagged', () => {
    const event = reported('illegal access')
    event.exception?.values?.push({
      type: 'WorkspaceApiError',
      value: 'Failed to refresh billing',
    })

    const result = sentryBeforeSend(event, {})

    expect(result).not.toBeNull()
    expect(result?.tags?.error_origin).toBeUndefined()
  })
})
