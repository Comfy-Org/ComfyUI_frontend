import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { CUSTOM_NODE_FAILURES_TRUNCATED_FIELD } from '@/platform/telemetry/customNodeLoadTelemetry'
import { api } from '@/scripts/api'

import type { CustomNodeLoadFailure } from './customNodeScripts'
import {
  loadCustomNodeScripts,
  reportCustomNodeLoadFailures,
  shouldLoadCustomNodeScript,
} from './customNodeScripts'

describe('shouldLoadCustomNodeScript', () => {
  it.for(['/extensions/cloud/rum.js', '/extensions/cloud/sentry.js'])(
    'skips the inlined Cloud extension %s in cloud builds',
    (extension) => {
      expect(
        shouldLoadCustomNodeScript(extension, { isCloudBuild: true }),
      ).toBe(false)
    },
  )

  it.for(['/extensions/cloud/rum.js', '/extensions/cloud/sentry.js'])(
    'keeps the legacy path %s available outside cloud builds',
    (extension) => {
      expect(
        shouldLoadCustomNodeScript(extension, { isCloudBuild: false }),
      ).toBe(true)
    },
  )

  it('skips core extensions that load through the core entry point', () => {
    expect(
      shouldLoadCustomNodeScript('/extensions/core/foo.js', {
        isCloudBuild: false,
      }),
    ).toBe(false)
  })

  it('loads other extensions', () => {
    expect(
      shouldLoadCustomNodeScript('/extensions/comfyui-foo/main.js', {
        isCloudBuild: true,
      }),
    ).toBe(true)
  })

  it('leaves malformed extension entries to the isolated import failure path', () => {
    expect(
      shouldLoadCustomNodeScript('http://', {
        isCloudBuild: false,
        disabledExtensionPaths: ['/extensions/agent-cushions/'],
      }),
    ).toBe(true)
  })

  it.for([
    { extension: '/extensions/agent-cushions/main.js', expected: false },
    {
      extension: '/extensions/agent-cushions/nested/panel.js',
      expected: false,
    },
    { extension: '/extensions/agent-cushions-extra/main.js', expected: true },
  ])(
    'admits $extension as $expected with a disabled extension path',
    ({ extension, expected }) => {
      expect(
        shouldLoadCustomNodeScript(extension, {
          isCloudBuild: false,
          disabledExtensionPaths: ['/extensions/agent-cushions/'],
        }),
      ).toBe(expected)
    },
  )

  it('skips every custom extension during a safe boot', () => {
    expect(
      shouldLoadCustomNodeScript('/extensions/comfyui-foo/main.js', {
        isCloudBuild: false,
        disableAllCustomExtensions: true,
      }),
    ).toBe(false)
  })
})

describe('loadCustomNodeScripts', () => {
  it('keeps disabled scripts inert on the CPU-reading import path', async () => {
    const executed: string[] = []
    vi.stubGlobal('recordGateScript', (script: string) => executed.push(script))
    const attempt = crypto.randomUUID()
    vi.spyOn(api, 'fileURL').mockImplementation(
      (script) =>
        `data:text/javascript,globalThis.recordGateScript(${JSON.stringify(script)})#${attempt}`,
    )

    await loadCustomNodeScripts(
      ['/extensions/blocked/main.js', '/extensions/enabled/main.js'],
      new AbortController().signal,
      Promise.resolve({ answer: 'none' }),
      { disabledExtensionPaths: ['/extensions/blocked/'] },
    )

    expect(executed).toEqual(['/extensions/enabled/main.js'])
  })

  it('reports a semantic error before another script finishes loading', async () => {
    const failed = '/extensions/comfyui-failed/main.js'
    const pending = '/extensions/comfyui-pending/main.js'
    let releasePending = () => {}
    const pendingImport = new Promise<void>((resolve) => {
      releasePending = resolve
    })
    onTestFinished(releasePending)
    vi.stubGlobal('waitForCustomNodeTest', pendingImport)
    const attempt = crypto.randomUUID()
    vi.spyOn(api, 'fileURL').mockImplementation((script) => {
      const source =
        script === failed
          ? 'async (event) => { let event = [] }'
          : 'await globalThis.waitForCustomNodeTest'
      return `data:text/javascript,${encodeURIComponent(source)}#${attempt}`
    })

    const loading = loadCustomNodeScripts(
      [failed, pending],
      new AbortController().signal,
      undefined,
    )
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalledOnce())

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `Failed extension: ${failed}: SyntaxError: Identifier 'event' has already been declared`,
      ),
    )
    expect(reportError).not.toHaveBeenCalled()

    releasePending()
    await loading

    expect(reportError).toHaveBeenCalledOnce()
    const [cause, options] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(cause.errors[0].name).toBe('SyntaxError')
    expect(options).toMatchObject({ logToConsole: false })
  })

  it('isolates a script whose URL cannot be resolved', async () => {
    const failed = '/extensions/comfyui-broken-url/main.js'
    const loaded = '/extensions/comfyui-healthy/main.js'
    const executed: string[] = []
    vi.stubGlobal('recordLoadedExtension', (script: string) =>
      executed.push(script),
    )
    vi.spyOn(api, 'fileURL').mockImplementation((script) => {
      if (script === failed)
        throw new Error(`Cannot resolve ${script}?token=secret`)
      return `data:text/javascript,globalThis.recordLoadedExtension(${JSON.stringify(script)})#${crypto.randomUUID()}`
    })

    await loadCustomNodeScripts(
      [failed, loaded],
      new AbortController().signal,
      undefined,
    )

    expect(executed).toEqual([loaded])
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        `Failed extension: ${failed}: Error: Cannot resolve ${failed}`,
      ),
    )
    expect(vi.mocked(console.warn).mock.calls[0][0]).not.toContain('secret')
    expect(reportError).toHaveBeenCalledOnce()
    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      expect.objectContaining({
        ext: failed,
        name: 'Error',
        message: `Cannot resolve ${failed}`,
      }),
    ])
  })
})

const BROKEN = '/extensions/comfyui-broken/main.js'

const failureFor = (ext: string): CustomNodeLoadFailure => ({
  ext,
  error: new Error(`Cannot find module '${ext}'`),
})

describe('reportCustomNodeLoadFailures', () => {
  it('stays silent when nothing failed', () => {
    reportCustomNodeLoadFailures([])

    expect(console.warn).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('warns immediately for a SyntaxError and reports it once with its original type', () => {
    const message = "Identifier 'event' has already been declared"
    const error = new SyntaxError(message)

    reportCustomNodeLoadFailures([{ ext: BROKEN, error }])

    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      `Failed extension: ${BROKEN}: SyntaxError: ${message}\n${error.stack}`,
    )
    expect(console.error).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledOnce()
    const [cause, options] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(cause.errors).toHaveLength(1)
    expect(cause.errors[0]).toMatchObject({
      name: 'SyntaxError',
      message,
      stack: error.stack,
    })
    expect(cause.stack).toContain(
      `Failed extension: ${BROKEN}: SyntaxError: ${message}`,
    )
    expect(options).toMatchObject({
      errorType: 'error_loading_extension',
      surface: 'platform',
      level: 'warning',
      sentryMode: 'never',
      logToConsole: false,
      tags: { failed_extension_count: 1 },
      context: {
        failures: [
          {
            ext: BROKEN,
            name: 'SyntaxError',
            message,
            stack: error.stack,
          },
        ],
      },
    })
  })

  it('warns for each failure and reports the whole load as one aggregate', () => {
    const firstError = new Error(`Cannot find module '${BROKEN}'`)
    const secondError = new Error("Cannot find module '/extensions/b/b.js'")
    const failures = [
      { ext: BROKEN, error: firstError },
      { ext: '/extensions/b/b.js', error: secondError },
    ]

    reportCustomNodeLoadFailures(failures)

    expect(console.warn).toHaveBeenCalledTimes(2)
    expect(console.warn).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(
        `Failed extension: ${BROKEN}: Error: Cannot find module '${BROKEN}'`,
      ),
    )
    expect(console.warn).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(
        "Failed extension: /extensions/b/b.js: Error: Cannot find module '/extensions/b/b.js'",
      ),
    )
    expect(reportError).toHaveBeenCalledOnce()
    const [cause, options] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(cause.message).toBe('Error loading extensions')
    expect(cause.stack).toContain(
      `Failed extensions: ${BROKEN}, /extensions/b/b.js\nFailed extension: ${BROKEN}: Error: Cannot find module '${BROKEN}'\nFailed extension: /extensions/b/b.js: Error: Cannot find module '/extensions/b/b.js'`,
    )
    expect(options).toMatchObject({
      errorType: 'error_loading_extension',
      surface: 'platform',
      level: 'warning',
      sentryMode: 'never',
      logToConsole: false,
    })
    expect(options.tags).toEqual({ failed_extension_count: 2 })
    expect(options.context).toEqual({
      failures: [
        {
          ext: BROKEN,
          name: 'Error',
          message: `Cannot find module '${BROKEN}'`,
          stack: expect.stringContaining(`Cannot find module '${BROKEN}'`),
        },
        {
          ext: '/extensions/b/b.js',
          name: 'Error',
          message: "Cannot find module '/extensions/b/b.js'",
          stack: expect.stringContaining(
            "Cannot find module '/extensions/b/b.js'",
          ),
        },
      ],
    })
  })

  it.for([
    "Unexpected token '}'",
    'Unexpected end of input',
    'Unexpected end of script',
    'unexpected garbage after module',
  ])(
    'attributes a module that does not parse (%s) to its extension path',
    (message) => {
      const ext = '/extensions/comfyui-pack/js/guide.js'

      reportCustomNodeLoadFailures([{ ext, error: new SyntaxError(message) }])

      expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual(
        [{ ext, name: 'SyntaxError', message, stack: expect.any(String) }],
      )
    },
  )

  it('redacts URLs from the warning, diagnostics, and aggregate stack', () => {
    const ext = '/extensions/comfyui-pack/js/guide.js'
    const error = new SyntaxError(
      'Failed to load https://cdn.example.com/guide.js?token=secret',
    )
    error.name = 'SyntaxError https://cdn.example.com/name.js?token=secret'
    error.stack = 'at load (https://cdn.example.com/stack.js:1:1?token=secret)'

    reportCustomNodeLoadFailures([{ ext, error }])

    const [cause] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        `Failed extension: ${ext}: SyntaxError https://cdn.example.com/name.js: Failed to load https://cdn.example.com/guide.js\nat load (https://cdn.example.com/stack.js:1:1)`,
      ),
    )
    expect(cause.stack).toContain(
      `Failed extension: ${ext}: SyntaxError https://cdn.example.com/name.js: Failed to load https://cdn.example.com/guide.js`,
    )
    expect(vi.mocked(console.warn).mock.calls[0][0]).not.toContain('secret')
    expect(cause.stack).not.toContain('secret')
    expect(cause.errors[0].stack).not.toContain('secret')
    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      {
        ext,
        name: 'SyntaxError https://cdn.example.com/name.js',
        message: 'Failed to load https://cdn.example.com/guide.js',
        stack: 'at load (https://cdn.example.com/stack.js:1:1)',
      },
    ])
  })

  it('keeps a batch at the cap untruncated', () => {
    reportCustomNodeLoadFailures(
      Array.from({ length: 10 }, (_, i) =>
        failureFor(`/extensions/pack-${i}/main.js`),
      ),
    )

    expect(console.warn).toHaveBeenCalledTimes(10)
    expect(vi.mocked(reportError).mock.calls[0][1].context).not.toHaveProperty(
      CUSTOM_NODE_FAILURES_TRUNCATED_FIELD,
    )
  })

  it('elides the tail once past the naming cap', () => {
    const failures = Array.from({ length: 13 }, (_, i) =>
      failureFor(`/extensions/pack-${i}/main.js`),
    )

    reportCustomNodeLoadFailures(failures)

    expect(console.warn).toHaveBeenCalledTimes(11)
    expect(console.warn).toHaveBeenNthCalledWith(
      11,
      'Additional custom node extension failures are omitted after the first 10.',
    )
    const [cause, options] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(cause.message).toBe('Error loading extensions')
    expect(cause.errors).toHaveLength(10)
    expect(cause.stack).not.toContain('/extensions/pack-10/main.js')
    expect(options.tags).toMatchObject({ failed_extension_count: 13 })
    expect(options.context?.failures).toHaveLength(10)
    expect(options.context?.[CUSTOM_NODE_FAILURES_TRUNCATED_FIELD]).toBe(true)
  })

  it('caps each failure path, name, message, and stack', () => {
    const error = new Error('m'.repeat(20_000))
    error.name = 'n'.repeat(20_000)
    error.stack = 's'.repeat(20_000)

    reportCustomNodeLoadFailures([
      { ext: `/extensions/comfyui-foo/${'a'.repeat(20_000)}.js`, error },
    ])

    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      {
        ext: `/extensions/comfyui-foo/${'a'.repeat(488)}`,
        name: 'n'.repeat(256),
        message: 'm'.repeat(2048),
        stack: 's'.repeat(2048),
      },
    ])
  })

  it.for([
    {
      name: 'an unserializable non-Error value',
      error: Object.create(null, {
        toJSON: {
          value: () => {
            throw new Error('serialization failed')
          },
        },
      }),
    },
    {
      name: 'an Error whose message and stack getters throw',
      error: Object.defineProperties(new Error('unused'), {
        message: {
          get: () => {
            throw new Error('message getter failed')
          },
        },
        stack: {
          get: () => {
            throw new Error('stack getter failed')
          },
        },
      }),
    },
    {
      name: 'a revoked proxy',
      error: (() => {
        const { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        return proxy
      })(),
    },
  ])('reports $name as an unknown load failure', ({ error }) => {
    reportCustomNodeLoadFailures([{ ext: BROKEN, error }])

    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      `Failed extension: ${BROKEN}: Error: Unknown extension load failure`,
    )
    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      {
        ext: BROKEN,
        name: 'Error',
        message: 'Unknown extension load failure',
      },
    ])
  })

  it('records a stack only when the rejection is an Error', () => {
    reportCustomNodeLoadFailures([
      {
        ext: BROKEN,
        error: {
          message: 'thrown object',
          stack: 'at run (/extensions/comfyui-other/main.js:1:1)',
        },
      },
    ])

    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      `Failed extension: ${BROKEN}: Error: thrown object`,
    )
    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      { ext: BROKEN, name: 'Error', message: 'thrown object' },
    ])
  })
})
