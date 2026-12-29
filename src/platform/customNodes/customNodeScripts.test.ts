import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, vi } from 'vitest'

import { CUSTOM_NODE_FAILURES_TRUNCATED_FIELD } from '@/platform/telemetry/customNodeLoadTelemetry'
import { api } from '@/scripts/api'

import type { CustomNodeLoadFailure } from './customNodeScripts'
import {
  getExtensionPath,
  getExtensionSourcePath,
  loadCustomNodeScripts,
  reportCustomNodeLoadFailures,
  shouldLoadCustomNodeScript,
  toNormalizedDisabledExtensionPathSet,
} from './customNodeScripts'

describe('getExtensionPath', () => {
  it.for([
    {
      label: 'legacy path',
      script: '/extensions/agent-cushions/main.js',
      expected: '/extensions/agent-cushions/',
    },
    {
      label: 'content revision',
      script:
        '/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef/main.js',
      expected: '/extensions/agent-cushions/',
    },
    {
      label: 'release revision',
      script:
        '/extensions/agent-cushions@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/main.js',
      expected: '/extensions/agent-cushions/',
    },
    {
      label: 'encoded at sign',
      script:
        '/extensions/a%40pack@v1-0123456789abcdef0123456789abcdef/nested/main.js',
      expected: '/extensions/a%40pack/',
    },
    {
      label: 'uppercase content revision',
      script:
        '/extensions/agent-cushions@V1-0123456789ABCDEF0123456789ABCDEF/main.js',
      expected: '/extensions/agent-cushions/',
    },
    {
      label: 'stacked revisions',
      script:
        '/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/main.js',
      expected: '/extensions/agent-cushions/',
    },
  ])('canonicalizes $label', ({ script, expected }) => {
    expect(getExtensionPath(script)).toBe(expected)
  })

  it.for([
    '/extensions/pack@v1-not-a-digest/main.js',
    '/extensions/pack@v1-0123456789abcdef/main.js',
    '/extensions/pack@w-not-a-workspace@not-a-release/main.js',
  ])('does not strip an unrecognized pack suffix from %s', (script) => {
    expect(getExtensionPath(script)).toBe(
      `/extensions/${script.split('/')[2]}/`,
    )
  })

  it('rejects a pack segment made only from a revision', () => {
    expect(
      getExtensionPath(
        '/extensions/@v1-0123456789abcdef0123456789abcdef/main.js',
      ),
    ).toBeUndefined()
  })

  it('still filters a revision-only raw pack root when it is disabled', () => {
    const path = '/extensions/@v1-0123456789abcdef0123456789abcdef/main.js'

    expect(
      shouldLoadCustomNodeScript(path, {
        isCloudBuild: false,
        disabledExtensionPaths: [
          '/extensions/@v1-0123456789abcdef0123456789abcdef/',
        ],
      }),
    ).toBe(false)
  })
})

describe('getExtensionSourcePath', () => {
  it('preserves the advertised revision scope for rollback compatibility', () => {
    expect(
      getExtensionSourcePath(
        '/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef/nested/main.js',
      ),
    ).toBe('/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef/')
  })

  it('rejects paths outside the extension namespace', () => {
    expect(getExtensionSourcePath('/assets/main.js')).toBeUndefined()
  })
})

describe('shouldLoadCustomNodeScript', () => {
  it.for([
    '/extensions/cloud/rum.js',
    '/extensions/cloud/sentry.js',
    '/extensions/cloud@v1-0123456789abcdef0123456789abcdef/rum.js',
    '/extensions/cloud@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/sentry.js',
  ])('skips the inlined Cloud extension %s in cloud builds', (extension) => {
    expect(shouldLoadCustomNodeScript(extension, { isCloudBuild: true })).toBe(
      false,
    )
  })

  it.for([
    '/extensions/cloud/rum.js',
    '/extensions/cloud/sentry.js',
    '/extensions/cloud@v1-0123456789abcdef0123456789abcdef/rum.js',
  ])('keeps the legacy path %s available outside cloud builds', (extension) => {
    expect(shouldLoadCustomNodeScript(extension, { isCloudBuild: false })).toBe(
      true,
    )
  })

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

  it.for([
    '/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef/',
    '/extensions/agent-cushions@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/',
  ])('honors a saved revision-scoped disabled path %s', (disabledPath) => {
    expect(
      shouldLoadCustomNodeScript('/extensions/agent-cushions/main.js', {
        isCloudBuild: false,
        disabledExtensionPaths: [disabledPath],
      }),
    ).toBe(false)
  })

  it('leaves malformed extension entries to the isolated import failure path', () => {
    expect(
      shouldLoadCustomNodeScript('http://', {
        isCloudBuild: false,
        disabledExtensionPaths: ['/extensions/agent-cushions/'],
      }),
    ).toBe(true)
  })

  it('accepts a precomputed disabled path set', () => {
    expect(
      shouldLoadCustomNodeScript('/extensions/agent-cushions/main.js', {
        isCloudBuild: false,
        disabledExtensionPaths: toNormalizedDisabledExtensionPathSet([
          '/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef/',
        ]),
      }),
    ).toBe(false)
  })

  it.for([
    { extension: '/extensions/agent-cushions/main.js', expected: false },
    {
      extension: '/extensions/agent-cushions/nested/panel.js',
      expected: false,
    },
    { extension: '/extensions/agent-cushions-extra/main.js', expected: true },
    {
      extension:
        '/extensions/agent-cushions@v1-0123456789abcdef0123456789abcdef/main.js',
      expected: false,
    },
    {
      extension:
        '/extensions/agent-cushions@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/main.js',
      expected: false,
    },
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
})

const BROKEN = '/extensions/comfyui-broken/main.js'

const failureFor = (ext: string): CustomNodeLoadFailure => ({
  ext,
  error: new Error(`Cannot find module '${ext}'`),
})

describe('reportCustomNodeLoadFailures', () => {
  it('stays silent when nothing failed', () => {
    reportCustomNodeLoadFailures([])

    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports a whole load as one typed error naming the failing packs', () => {
    const firstError = new Error(`Cannot find module '${BROKEN}'`)
    const secondError = new Error("Cannot find module '/extensions/b/b.js'")
    const failures = [
      { ext: BROKEN, error: firstError },
      { ext: '/extensions/b/b.js', error: secondError },
    ]

    reportCustomNodeLoadFailures(failures)

    expect(reportError).toHaveBeenCalledOnce()
    const [cause, options] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(cause.message).toBe('Error loading extensions')
    expect(cause.stack).toContain(
      `Failed extensions: ${BROKEN}, /extensions/b/b.js\nFailed extension: ${BROKEN}: Cannot find module '${BROKEN}'\nFailed extension: /extensions/b/b.js: Cannot find module '/extensions/b/b.js'`,
    )
    expect(options).toMatchObject({
      errorType: 'error_loading_extension',
      surface: 'platform',
      level: 'warning',
      sentryMode: 'never',
    })
    expect(options.tags).toEqual({ failed_extension_count: 2 })
    expect(options.context).toEqual({
      failures: [
        {
          ext: BROKEN,
          message: `Cannot find module '${BROKEN}'`,
          stack: expect.stringContaining(`Cannot find module '${BROKEN}'`),
        },
        {
          ext: '/extensions/b/b.js',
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
        [{ ext, message, stack: expect.any(String) }],
      )
    },
  )

  it('strips query strings from a failure message before naming it in the stack', () => {
    const ext = '/extensions/comfyui-pack/js/guide.js'

    reportCustomNodeLoadFailures([
      {
        ext,
        error: new Error(
          'Failed to load https://cdn.example.com/guide.js?token=secret',
        ),
      },
    ])

    const [cause] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(cause.stack).toContain(
      `Failed extension: ${ext}: Failed to load https://cdn.example.com/guide.js`,
    )
    expect(cause.stack).not.toContain('secret')
  })

  it('keeps a batch at the cap untruncated', () => {
    reportCustomNodeLoadFailures(
      Array.from({ length: 10 }, (_, i) =>
        failureFor(`/extensions/pack-${i}/main.js`),
      ),
    )

    expect(vi.mocked(reportError).mock.calls[0][1].context).not.toHaveProperty(
      CUSTOM_NODE_FAILURES_TRUNCATED_FIELD,
    )
  })

  it('elides the tail once past the naming cap', () => {
    const failures = Array.from({ length: 13 }, (_, i) =>
      failureFor(`/extensions/pack-${i}/main.js`),
    )

    reportCustomNodeLoadFailures(failures)

    const [cause, options] = vi.mocked(reportError).mock.calls[0]
    assert(cause instanceof AggregateError)
    expect(cause.message).toBe('Error loading extensions')
    expect(cause.errors).toHaveLength(10)
    expect(cause.stack).not.toContain('/extensions/pack-10/main.js')
    expect(options.tags).toMatchObject({ failed_extension_count: 13 })
    expect(options.context?.failures).toHaveLength(10)
    expect(options.context?.[CUSTOM_NODE_FAILURES_TRUNCATED_FIELD]).toBe(true)
  })

  it('caps each failure path, message, and stack', () => {
    const error = new Error('m'.repeat(5000))
    error.stack = 's'.repeat(5000)

    reportCustomNodeLoadFailures([
      { ext: `/extensions/comfyui-foo/${'a'.repeat(600)}.js`, error },
    ])

    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      {
        ext: `/extensions/comfyui-foo/${'a'.repeat(488)}`,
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

    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      {
        ext: BROKEN,
        message: 'Unknown extension load failure',
        stack: undefined,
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

    expect(vi.mocked(reportError).mock.calls[0][1].context?.failures).toEqual([
      { ext: BROKEN, message: 'thrown object', stack: undefined },
    ])
  })

  it('does not pair its own console line with the report', () => {
    reportCustomNodeLoadFailures([failureFor(BROKEN)])

    expect(console.error).not.toHaveBeenCalled()
    expect(console.warn).not.toHaveBeenCalled()
  })
})
