import type { ErrorEvent, EventHint } from '@sentry/vue'
import { describe, expect, it } from 'vitest'

import { sentryThirdPartyErrorFilter } from './thirdPartyErrorNoise'

const EXTENSION_ERROR = 'Invalid call to runtime.sendMessage(). Tab not found.'
const MESSAGING_ERROR =
  '[messaging] In this JS context, only one listener can be setup for queryMediaBinding'

describe('third-party error noise', () => {
  it.for([
    {
      case: 'in the original exception',
      event: { type: undefined },
      hint: { originalException: new Error(EXTENSION_ERROR) },
    },
    {
      case: 'in the event message',
      event: { type: undefined, message: `Error: ${EXTENSION_ERROR}` },
      hint: {},
    },
    {
      case: 'in the exception value',
      event: {
        type: undefined,
        exception: { values: [{ value: EXTENSION_ERROR }] },
      },
      hint: {},
    },
    {
      case: 'for a duplicate messaging listener',
      event: {
        type: undefined,
        exception: { values: [{ value: `Error: ${MESSAGING_ERROR}` }] },
      },
      hint: {},
    },
  ] satisfies Array<{ case: string; event: ErrorEvent; hint: EventHint }>)(
    'drops the extension error $case from Sentry',
    ({ event, hint }) => {
      expect(sentryThirdPartyErrorFilter(event, hint)).toBeNull()
    },
  )

  it.for([
    {
      case: 'in the original exception',
      event: { type: undefined },
      hint: {
        originalException: new DOMException(
          'The user aborted a request.',
          'AbortError',
        ),
      },
    },
    {
      case: 'in the exception values',
      event: {
        type: undefined,
        exception: {
          values: [
            { type: 'AbortError', value: 'The user aborted a request.' },
          ],
        },
      },
      hint: {},
    },
    {
      case: 'behind a TypeError cause',
      event: {
        type: undefined,
        exception: {
          values: [
            { type: 'TypeError', value: 'cause' },
            { type: 'AbortError', value: 'The user aborted a request.' },
          ],
        },
      },
      hint: {},
    },
  ] satisfies Array<{ case: string; event: ErrorEvent; hint: EventHint }>)(
    'drops intentional AbortErrors $case from Sentry',
    ({ event, hint }) => {
      expect(sentryThirdPartyErrorFilter(event, hint)).toBeNull()
    },
  )

  const GIST_CHUNK = 'https://cloud.comfy.org/assets/in-app-plugin-B56kOVqM.js'
  const GTM = 'https://www.googletagmanager.com/gtm.js'
  const APP_CHUNK = 'https://cloud.comfy.org/assets/main-Bsi-2sT8.js'
  const STORAGE_DENIED =
    "Failed to read the 'localStorage' property from 'Window': Access is denied for this document."

  function eventWith(type: string, value: string, paths: string[]): ErrorEvent {
    return {
      type: undefined,
      exception: {
        values: [
          {
            type,
            value,
            stacktrace: { frames: paths.map((filename) => ({ filename })) },
          },
        ],
      },
    }
  }

  it.for([
    {
      case: 'a Customer.io in-app SDK quota error',
      event: eventWith('QuotaExceededError', 'The quota has been exceeded.', [
        GIST_CHUNK,
        '<anonymous>',
        GIST_CHUNK,
      ]),
    },
    {
      case: 'a Tag Manager storage error forwarded by the insertBefore patch',
      event: eventWith('SecurityError', STORAGE_DENIED, [GTM, GTM, APP_CHUNK]),
    },
  ])('drops $case from Sentry', ({ event }) => {
    expect(sentryThirdPartyErrorFilter(event, {})).toBeNull()
  })

  it.for([
    {
      case: 'a first-party storage error',
      event: eventWith('SecurityError', STORAGE_DENIED, [APP_CHUNK]),
    },
    {
      case: 'a first-party quota error that calls into a vendor script',
      event: eventWith('QuotaExceededError', 'The quota has been exceeded.', [
        APP_CHUNK,
        GIST_CHUNK,
      ]),
    },
    {
      case: 'a non-storage error thrown only by Tag Manager',
      event: eventWith('TypeError', '_etmc is not defined', [GTM]),
    },
    {
      case: 'a non-storage error thrown through Tag Manager',
      event: eventWith('TypeError', 'x is undefined', [GTM, APP_CHUNK]),
    },
    {
      case: 'an error with only anonymous frames',
      event: eventWith('TypeError', 'x is undefined', ['<anonymous>']),
    },
  ])('keeps $case', ({ event }) => {
    expect(sentryThirdPartyErrorFilter(event, {})).toBe(event)
  })

  it('keeps a first-party error that wraps an AbortError cause', () => {
    const event = {
      type: undefined,
      exception: {
        values: [
          { type: 'AbortError', value: 'The user aborted a request.' },
          { type: 'Error', value: 'Failed to load model list' },
        ],
      },
    } satisfies ErrorEvent

    expect(
      sentryThirdPartyErrorFilter(event, {
        originalException: new Error('Failed to load model list', {
          cause: new DOMException('The user aborted a request.', 'AbortError'),
        }),
      }),
    ).toBe(event)
  })

  it('keeps other error types', () => {
    const event = {
      type: undefined,
      exception: { values: [{ type: 'TypeError', value: 'Failed to fetch' }] },
    } satisfies ErrorEvent

    expect(
      sentryThirdPartyErrorFilter(event, {
        originalException: new TypeError('Failed to fetch'),
      }),
    ).toBe(event)
  })

  it('keeps ordinary Sentry events unchanged', () => {
    const event = {
      type: undefined,
      exception: { values: [{ value: 'Application failed' }] },
    } satisfies ErrorEvent

    expect(sentryThirdPartyErrorFilter(event, {})).toBe(event)
  })

  it('keeps a first-party exception that wraps extension noise', () => {
    const event = {
      type: undefined,
      exception: {
        values: [
          { value: EXTENSION_ERROR },
          { value: 'Application failed while sending a message' },
        ],
      },
    } satisfies ErrorEvent

    expect(sentryThirdPartyErrorFilter(event, {})).toBe(event)
  })

  it('ignores malformed linked entries while dropping extension noise', () => {
    const event = {
      type: undefined,
      exception: { values: [] },
    } satisfies ErrorEvent
    const throwingException = Object.defineProperty({}, 'value', {
      get: () => {
        throw new Error('blocked value access')
      },
    })
    Reflect.set(event.exception, 'values', [
      null,
      throwingException,
      { value: EXTENSION_ERROR },
    ])

    expect(sentryThirdPartyErrorFilter(event, {})).toBeNull()
  })

  it('keeps the event when inspecting an exception throws', () => {
    const event = { type: undefined } satisfies ErrorEvent
    const originalException = new Proxy(
      {},
      {
        has: () => {
          throw new Error('blocked property access')
        },
      },
    )

    expect(sentryThirdPartyErrorFilter(event, { originalException })).toBe(
      event,
    )
  })
})

describe('wallet extension request rejections', () => {
  const rejectionEvent = (value: string) =>
    ({
      type: undefined,
      exception: {
        values: [
          {
            type: 'UnhandledRejection',
            value: `Non-Error promise rejection captured with value: ${value}`,
            mechanism: {
              type: 'auto.browser.global_handlers.onunhandledrejection',
              handled: false,
            },
          },
        ],
      },
    }) satisfies ErrorEvent

  it.for([
    { case: 'the bare wallet string', reason: 'user rejected the request' },
    {
      case: 'an EIP-1193 4001 error object',
      reason: { code: 4001, message: 'User rejected the request.' },
    },
  ])('drops a frameless rejection with $case', ({ reason }) => {
    expect(
      sentryThirdPartyErrorFilter(rejectionEvent('user rejected the request'), {
        originalException: reason,
      }),
    ).toBeNull()
  })

  it('keeps the rejection when an app frame is on the stack', () => {
    const event = rejectionEvent('user rejected the request')
    Reflect.set(event.exception.values[0], 'stacktrace', {
      frames: [{ abs_path: 'https://cloud.comfy.org/assets/index-abc123.js' }],
    })

    expect(
      sentryThirdPartyErrorFilter(event, {
        originalException: 'user rejected the request',
      }),
    ).toBe(event)
  })

  it.for([
    {
      case: 'an Error instance with the same message',
      reason: new Error('user rejected the request'),
    },
    {
      case: 'an Error instance carrying the wallet code',
      reason: Object.assign(new Error('user rejected the request'), {
        code: 4001,
      }),
    },
    { case: 'another string reason', reason: 'request failed' },
    { case: 'another error code', reason: { code: 4100, message: 'nope' } },
  ])('keeps $case', ({ reason }) => {
    const event = rejectionEvent(String(reason))

    expect(
      sentryThirdPartyErrorFilter(event, { originalException: reason }),
    ).toBe(event)
  })
})

describe('browser and extension rejections with no app frame', () => {
  function unhandled(
    type: string,
    value: string,
    frames?: Array<Record<string, unknown>>,
  ): ErrorEvent {
    return {
      type: undefined,
      exception: {
        values: [
          {
            type,
            value,
            mechanism: {
              type: 'auto.browser.global_handlers.onunhandledrejection',
              handled: false,
            },
            ...(frames && { stacktrace: { frames } }),
          },
        ],
      },
    }
  }

  const APP_FRAME = { abs_path: 'https://cloud.comfy.org/assets/index-abc.js' }
  const FAKE_XHR = {
    DONE: 4,
    HEADERS_RECEIVED: 2,
    LOADING: 3,
    OPENED: 1,
    RESPONSE_TYPE_STREAM: 'stream',
    UNSENT: 0,
    readyState: 4,
    responseHeaders: '',
    status: 408,
    statusText: 'Failed to fetch',
  }
  const FAKE_XHR_VALUE =
    'Object captured as promise rejection with keys: DONE, HEADERS_RECEIVED, LOADING, OPENED, RESPONSE_TYPE_STREAM, UNSENT, readyState, responseHeaders, status, statusText'
  const DOUBAO_WRITE = 'Failed to insert value "false" for key enableNewChat'
  const DOUBAO_JSON_WRITE =
    'Failed to insert value "{\\"actionList\\":[{\\"id\\":\\"grammar\\"}]}" for key editingPopupActions'

  it.for([
    {
      case: 'an extension fetch shim that rejects with a fake XHR',
      event: unhandled('UnhandledRejection', FAKE_XHR_VALUE),
      reason: FAKE_XHR,
    },
    {
      case: 'a wallet provider that disconnected',
      event: unhandled(
        'UnhandledRejection',
        'Object captured as promise rejection with keys: code, data, message, stack',
      ),
      reason: {
        code: 4900,
        message: 'The provider is disconnected from all chains.',
      },
    },
    {
      case: 'an extension storage write',
      event: unhandled('Error', DOUBAO_WRITE),
      reason: new Error(DOUBAO_WRITE),
    },
    {
      case: 'an extension storage write of a JSON value',
      event: unhandled('Error', DOUBAO_JSON_WRITE),
      reason: new Error(DOUBAO_JSON_WRITE),
    },
  ])('drops $case', ({ event, reason }) => {
    expect(
      sentryThirdPartyErrorFilter(event, { originalException: reason }),
    ).toBeNull()
  })

  it.for([
    {
      case: 'a fake XHR rejection raised through an app frame',
      event: unhandled('UnhandledRejection', FAKE_XHR_VALUE, [APP_FRAME]),
      reason: FAKE_XHR,
    },
    {
      case: 'a rejection with an ordinary response-like object',
      event: unhandled('UnhandledRejection', 'keys: readyState, status'),
      reason: { readyState: 4, status: 500 },
    },
    {
      case: 'a storage write error raised through an app frame',
      event: unhandled('Error', DOUBAO_WRITE, [APP_FRAME]),
      reason: new Error(DOUBAO_WRITE),
    },
    {
      case: 'another frameless insert failure',
      event: unhandled('Error', 'Failed to insert value'),
      reason: new Error('Failed to insert value'),
    },
  ])('keeps $case', ({ event, reason }) => {
    expect(
      sentryThirdPartyErrorFilter(event, { originalException: reason }),
    ).toBe(event)
  })
})

describe('native media controls errors', () => {
  function thrownBy(
    type: string,
    value: string,
    frames: Array<Record<string, unknown>>,
  ): ErrorEvent {
    return {
      type: undefined,
      exception: { values: [{ type, value, stacktrace: { frames } }] },
    }
  }

  it.for([
    {
      case: 'the iOS fullscreen button',
      event: thrownBy(
        'InvalidStateError',
        'The object is in an invalid state.',
        [{ function: 'webkitEnterFullscreen', filename: '[native code]' }],
      ),
    },
    {
      case: 'the picture-in-picture button',
      event: thrownBy(
        'NotAllowedError',
        'The request is not triggered by a user activation.',
        [{ function: 'requestPictureInPicture', abs_path: '[native code]' }],
      ),
    },
  ])('drops an error thrown only by $case', ({ event }) => {
    expect(sentryThirdPartyErrorFilter(event, {})).toBeNull()
  })

  it.for([
    {
      case: 'an app frame calls the native fullscreen',
      event: thrownBy(
        'InvalidStateError',
        'The object is in an invalid state.',
        [
          {
            function: 'openFullscreen',
            abs_path: 'https://cloud.comfy.org/assets/app.js',
          },
          { function: 'webkitEnterFullscreen', filename: '[native code]' },
        ],
      ),
    },
    {
      case: 'another native function throws',
      event: thrownBy(
        'InvalidStateError',
        'The object is in an invalid state.',
        [{ function: 'set', filename: '[native code]' }],
      ),
    },
  ])('keeps the error when $case', ({ event }) => {
    expect(sentryThirdPartyErrorFilter(event, {})).toBe(event)
  })
})

describe('foreign focus listener errors', () => {
  const MESSAGE =
    "undefined is not an object (evaluating 'e[t].asLatin1String')"
  const dialogFrame = {
    function: 'focusAutofocusTarget',
    abs_path:
      'https://cloud.comfy.org/packages/design-system/src/components/dialog/DialogContent.vue',
  }

  function thrown(
    type: string,
    value: string,
    frames: Array<Record<string, unknown>>,
  ): ErrorEvent {
    return {
      type: undefined,
      exception: { values: [{ type, value, stacktrace: { frames } }] },
    }
  }

  it('drops the lookup thrown inside native focus() from the dialog', () => {
    const event = thrown('TypeError', MESSAGE, [
      dialogFrame,
      { function: 'focus', filename: '[native code]' },
    ])
    expect(sentryThirdPartyErrorFilter(event, {})).toBeNull()
  })

  it.for([
    {
      case: 'a located frame throws it',
      event: thrown('TypeError', MESSAGE, [
        dialogFrame,
        {
          function: 'encode',
          abs_path: 'https://cloud.comfy.org/assets/vendor.js',
        },
      ]),
    },
    {
      case: 'another property is read',
      event: thrown(
        'TypeError',
        "undefined is not an object (evaluating 'e[t].value')",
        [dialogFrame, { function: 'focus', filename: '[native code]' }],
      ),
    },
    {
      case: 'it is not a TypeError',
      event: thrown('Error', MESSAGE, [
        dialogFrame,
        { function: 'focus', filename: '[native code]' },
      ]),
    },
    {
      case: 'it has no stack',
      event: {
        type: undefined,
        exception: { values: [{ type: 'TypeError', value: MESSAGE }] },
      },
    },
  ] satisfies Array<{ case: string; event: ErrorEvent }>)(
    'keeps the error when $case',
    ({ event }) => {
      expect(sentryThirdPartyErrorFilter(event, {})).toBe(event)
    },
  )
})
