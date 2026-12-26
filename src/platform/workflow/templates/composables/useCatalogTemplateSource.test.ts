import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

type FlagCallback = (
  flags: string[],
  variants: Record<string, unknown>,
  context?: { errorsLoading?: boolean },
) => void

const mocks = vi.hoisted(() => ({
  isCloud: true,
  serverFeatures: {} as Record<string, unknown>,
  isFeatureEnabled:
    vi.fn<
      (key: string, options?: { fresh?: boolean }) => boolean | undefined
    >(),
  onFeatureFlags: vi.fn<(callback: FlagCallback) => void>(),
  reportError: vi.fn(),
  trackCatalogTemplatesSessionStarted: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mocks.reportError,
}))

vi.mock<unknown>(import('@comfyorg/telemetry'), () => ({
  useTelemetry: () => ({
    trackCatalogTemplatesSessionStarted:
      mocks.trackCatalogTemplatesSessionStarted,
  }),
}))

vi.mock<unknown>(import('posthog-js'), () => ({
  default: {
    isFeatureEnabled: mocks.isFeatureEnabled,
    onFeatureFlags: mocks.onFeatureFlags,
  },
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mocks.isCloud
  },
  isDesktop: false,
}))

vi.mock<unknown>(import('@/scripts/api'), () => ({
  api: {
    fileURL: (path: string) => path,
    getServerFeature: (name: string, fallback?: unknown) =>
      mocks.serverFeatures[name] ?? fallback,
  },
}))

function mockServerCatalog() {
  mocks.isCloud = false
  mocks.serverFeatures = { template_catalog: true }
}

async function loadSource() {
  vi.resetModules()
  return import('./useCatalogTemplateSource')
}

function deliverFlag(enabled: boolean, context = { errorsLoading: false }) {
  mocks.isFeatureEnabled.mockImplementation(
    (key, options) =>
      options?.fresh === true && key === 'catalog_templates_enabled' && enabled,
  )
  for (const [callback] of mocks.onFeatureFlags.mock.calls) {
    callback([], {}, context)
  }
}

describe('useCatalogTemplateSource', () => {
  beforeEach(() => {
    vi.stubGlobal('__DISTRIBUTION__', 'cloud')
    mocks.isCloud = true
    mocks.serverFeatures = {}
    mocks.isFeatureEnabled.mockReturnValue(undefined)
  })

  it.for([
    { name: 'no flag delivery yet', deliveries: [], expected: 'static' },
    {
      name: 'a failed delivery that says on',
      deliveries: [{ enabled: true, errorsLoading: true }],
      expected: 'static',
    },
    {
      name: 'a delivery that says off',
      deliveries: [{ enabled: false, errorsLoading: false }],
      expected: 'static',
    },
    {
      name: 'a delivery that says on',
      deliveries: [{ enabled: true, errorsLoading: false }],
      expected: 'catalog',
    },
    {
      name: 'a good delivery that says on, then a failed one that says off',
      deliveries: [
        { enabled: true, errorsLoading: false },
        { enabled: false, errorsLoading: true },
      ],
      expected: 'catalog',
    },
  ])('uses $expected after $name', async ({ deliveries, expected }) => {
    const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
      await loadSource()
    await watchCatalogTemplatesFlag()
    for (const { enabled, errorsLoading } of deliveries) {
      deliverFlag(enabled, { errorsLoading })
    }

    expect(useCatalogTemplateSource().source()).toBe(expected)
  })

  it.for([
    { flag: true, starts: 1 },
    { flag: false, starts: 0 },
  ])(
    'marks the session start on the catalog $starts time(s) when the flag is $flag',
    async ({ flag, starts }) => {
      const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
        await loadSource()
      await watchCatalogTemplatesFlag()
      deliverFlag(flag)

      useCatalogTemplateSource().source()
      useCatalogTemplateSource().source()

      expect(mocks.trackCatalogTemplatesSessionStarted).toHaveBeenCalledTimes(
        starts,
      )
    },
  )

  it('uses the static list when PostHog replays a flag saved in an earlier session', async () => {
    const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
      await loadSource()
    await watchCatalogTemplatesFlag()
    mocks.isFeatureEnabled.mockImplementation((_key, options) =>
      options?.fresh ? undefined : true,
    )
    for (const [callback] of mocks.onFeatureFlags.mock.calls) {
      callback([], {})
    }

    expect(useCatalogTemplateSource().source()).toBe('static')
  })

  it('uses the static list outside Cloud, even when the flag is on', async () => {
    mocks.isCloud = false
    const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
      await loadSource()
    await watchCatalogTemplatesFlag()
    deliverFlag(true)

    expect(mocks.onFeatureFlags).not.toHaveBeenCalled()
    expect(useCatalogTemplateSource().source()).toBe('static')
  })

  it('uses the catalog outside Cloud when the server serves it', async () => {
    mocks.isCloud = false
    mocks.serverFeatures = { template_catalog: true }
    const { useCatalogTemplateSource } = await loadSource()

    expect(useCatalogTemplateSource().source()).toBe('catalog')
  })

  it('uses the static list on Cloud when only the server serves the catalog', async () => {
    mocks.serverFeatures = { template_catalog: true }
    const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
      await loadSource()
    await watchCatalogTemplatesFlag()
    deliverFlag(false)

    expect(useCatalogTemplateSource().source()).toBe('static')
  })

  it('waits for the server to report its catalog outside Cloud before fixing the source', async () => {
    mocks.isCloud = false
    const { useCatalogTemplateSource } = await loadSource()
    const { source } = useCatalogTemplateSource()

    expect(source()).toBe('static')
    mocks.serverFeatures = { template_catalog: true }
    expect(source()).toBe('catalog')
  })

  it('uses the catalog again after a retry when the server serves it', async () => {
    mockServerCatalog()
    const { useCatalogTemplateSource } = await loadSource()
    const { source, fallBackToStatic, retryCatalog, attempt } =
      useCatalogTemplateSource()
    expect(source()).toBe('catalog')
    const before = attempt()

    fallBackToStatic({ reason: 'timeout' })
    expect(source()).toBe('static')
    retryCatalog()
    expect(source()).toBe('catalog')
    expect(attempt()).not.toBe(before)
  })

  it('keeps the first source for the session when the flag changes later', async () => {
    const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
      await loadSource()
    await watchCatalogTemplatesFlag()
    const { source } = useCatalogTemplateSource()

    expect(source()).toBe('static')
    deliverFlag(true)
    expect(source()).toBe('static')
  })

  it('stays on the static list after a fallback until a retry succeeds', async () => {
    const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
      await loadSource()
    await watchCatalogTemplatesFlag()
    deliverFlag(true)
    const { source, fallBackToStatic } = useCatalogTemplateSource()

    expect(source()).toBe('catalog')
    fallBackToStatic({ reason: 'http', status: 503 })
    fallBackToStatic({ reason: 'timeout' })
    deliverFlag(true)
    expect(source()).toBe('static')
    expect(mocks.reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({ tags: { reason: 'http', http_status: 503 } }),
    )
  })

  it('updates a computed that read the source when the session falls back', async () => {
    const { watchCatalogTemplatesFlag, useCatalogTemplateSource } =
      await loadSource()
    await watchCatalogTemplatesFlag()
    deliverFlag(true)
    const { source, fallBackToStatic } = useCatalogTemplateSource()
    const shown = computed(() => source())

    expect(shown.value).toBe('catalog')
    fallBackToStatic({ reason: 'timeout' })
    expect(shown.value).toBe('static')
  })
})
