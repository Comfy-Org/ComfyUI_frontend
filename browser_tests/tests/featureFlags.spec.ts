import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.use({
  initialSettings: { 'Comfy.UseNewMenu': 'Disabled' },
  billingNewUx: false,
})

test.describe('Feature Flags', { tag: ['@slow', '@settings'] }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.page
      .context()
      .route('https://{api,stagingapi}.comfy.org/releases**', (route) =>
        route.fulfill({ json: [] }),
      )
  })

  test('Client and server exchange feature flags on connection', async ({
    comfyPage,
  }) => {
    const freshPageCapturingInitialConnection = await comfyPage.page
      .context()
      .newPage()

    await freshPageCapturingInitialConnection.addInitScript(() => {
      window.__capturedMessages = {
        clientFeatureFlags: null,
        serverFeatureFlags: null,
      }

      const originalSend = WebSocket.prototype.send
      WebSocket.prototype.send = function (data) {
        try {
          const parsed = JSON.parse(data as string)
          if (parsed.type === 'feature_flags') {
            window.__capturedMessages!.clientFeatureFlags = parsed
          }
        } catch {}
        return originalSend.call(this, data)
      }

      const checkInterval = setInterval(() => {
        const flags = window.app?.api.serverFeatureFlags.value
        if (flags && Object.keys(flags).length > 0) {
          window.__capturedMessages!.serverFeatureFlags = flags
          clearInterval(checkInterval)
        }
      }, 100)

      setTimeout(() => clearInterval(checkInterval), 10000)
    })

    await freshPageCapturingInitialConnection.goto(comfyPage.url)

    await freshPageCapturingInitialConnection.waitForFunction(
      () =>
        window.__capturedMessages!.clientFeatureFlags !== null &&
        window.__capturedMessages!.serverFeatureFlags !== null,
      { timeout: 10000 },
    )

    await expect(async () => {
      const flags = await freshPageCapturingInitialConnection.evaluate(
        () => window.__capturedMessages?.clientFeatureFlags,
      )
      expect(flags).not.toBeNull()
      expect(flags?.type).toBe('feature_flags')
      expect(flags?.data).not.toBeNull()
      expect(flags?.data).toHaveProperty('supports_preview_metadata')
      expect(typeof flags?.data.supports_preview_metadata).toBe('boolean')
    }).toPass({ timeout: 5000 })

    await expect(async () => {
      const flags = await freshPageCapturingInitialConnection.evaluate(
        () => window.__capturedMessages?.serverFeatureFlags,
      )
      expect(flags).not.toBeNull()
      expect(flags).toHaveProperty('supports_preview_metadata')
      expect(typeof flags?.supports_preview_metadata).toBe('boolean')
      expect(flags).toHaveProperty('max_upload_size')
      expect(typeof flags?.max_upload_size).toBe('number')
      expect(Object.keys(flags ?? {}).length).toBeGreaterThan(0)
    }).toPass({ timeout: 5000 })

    await freshPageCapturingInitialConnection.close()
  })

  test('Server feature flags are received and accessible', async ({
    comfyPage,
  }) => {
    await expect(async () => {
      const flags = await comfyPage.page.evaluate(
        () => window.app!.api.serverFeatureFlags.value,
      )
      expect(flags).not.toBeNull()
      expect(Object.keys(flags).length).toBeGreaterThan(0)
      expect(flags).toHaveProperty('supports_preview_metadata')
      expect(typeof flags.supports_preview_metadata).toBe('boolean')
      expect(flags).toHaveProperty('max_upload_size')
      expect(typeof flags.max_upload_size).toBe('number')
    }).toPass({ timeout: 5000 })
  })

  test('serverSupportsFeature method works with real backend flags', async ({
    comfyPage,
  }) => {
    await expect
      .poll(() =>
        comfyPage.page.evaluate(
          () =>
            typeof window.app!.api.serverSupportsFeature(
              'supports_preview_metadata',
            ),
        ),
      )
      .toBe('boolean')

    await expect
      .poll(() =>
        comfyPage.page.evaluate(() =>
          window.app!.api.serverSupportsFeature('non_existent_feature_xyz'),
        ),
      )
      .toBe(false)

    const testResults = await comfyPage.page.evaluate(() => {
      const original = window.app!.api.serverFeatureFlags.value
      window.app!.api.serverFeatureFlags.value = {
        bool_true: true,
        bool_false: false,
        string_value: 'yes',
        number_value: 1,
        null_value: null,
      }

      const results = {
        bool_true: window.app!.api.serverSupportsFeature('bool_true'),
        bool_false: window.app!.api.serverSupportsFeature('bool_false'),
        string_value: window.app!.api.serverSupportsFeature('string_value'),
        number_value: window.app!.api.serverSupportsFeature('number_value'),
        null_value: window.app!.api.serverSupportsFeature('null_value'),
      }

      window.app!.api.serverFeatureFlags.value = original
      return results
    })

    expect(testResults.bool_true).toBe(true)
    expect(testResults.bool_false).toBe(false)
    expect(testResults.string_value).toBe(false)
    expect(testResults.number_value).toBe(false)
    expect(testResults.null_value).toBe(false)
  })

  test('getServerFeature method works with real backend data', async ({
    comfyPage,
  }) => {
    await expect
      .poll(() =>
        comfyPage.page.evaluate(
          () =>
            typeof window.app!.api.getServerFeature(
              'supports_preview_metadata',
            ),
        ),
      )
      .toBe('boolean')

    await expect(async () => {
      const maxUpload = await comfyPage.page.evaluate(() =>
        window.app!.api.getServerFeature('max_upload_size'),
      )
      expect(typeof maxUpload).toBe('number')
      expect(maxUpload as number).toBeGreaterThan(0)
    }).toPass({ timeout: 5000 })

    await expect
      .poll(() =>
        comfyPage.page.evaluate(() =>
          window.app!.api.getServerFeature(
            'non_existent_feature_xyz',
            'default',
          ),
        ),
      )
      .toBe('default')
  })

  test('getServerFeatures returns all backend feature flags', async ({
    comfyPage,
  }) => {
    await expect(async () => {
      const features = await comfyPage.page.evaluate(() =>
        window.app!.api.getServerFeatures(),
      )
      expect(features).not.toBeNull()
      expect(features).toHaveProperty('supports_preview_metadata')
      expect(typeof features.supports_preview_metadata).toBe('boolean')
      expect(features).toHaveProperty('max_upload_size')
      expect(Object.keys(features).length).toBeGreaterThan(0)
    }).toPass({ timeout: 5000 })
  })

  test('Client feature flags are immutable', async ({ comfyPage }) => {
    const immutabilityTest = await comfyPage.page.evaluate(() => {
      const flags1 = window.app!.api.getClientFeatureFlags()
      const flags2 = window.app!.api.getClientFeatureFlags()

      flags1.test_modification = true

      const flags3 = window.app!.api.getClientFeatureFlags()

      return {
        areEqual: flags1 === flags2,
        hasModification: flags3.test_modification !== undefined,
        hasSupportsPreview: flags1.supports_preview_metadata !== undefined,
        supportsPreviewValue: flags1.supports_preview_metadata,
      }
    })

    expect(immutabilityTest.areEqual).toBe(false)

    expect(immutabilityTest.hasModification).toBe(false)

    expect(
      immutabilityTest.hasSupportsPreview,
      'supports_preview_metadata comes from clientFeatureFlags.json',
    ).toBe(true)
    expect(typeof immutabilityTest.supportsPreviewValue).toBe('boolean')
  })

  test('Server features are immutable when accessed via getServerFeatures', async ({
    comfyPage,
  }) => {
    await expect
      .poll(() =>
        comfyPage.page.evaluate(
          () =>
            window.app!.api.getServerFeatures().supports_preview_metadata !==
            undefined,
        ),
      )
      .toBe(true)
    const immutabilityTest = await comfyPage.page.evaluate(() => {
      const features1 = window.app!.api.getServerFeatures()

      features1.supports_preview_metadata = false
      features1.new_feature = 'added'

      const features2 = window.app!.api.getServerFeatures()

      return {
        modifiedValue: features1.supports_preview_metadata,
        originalValue: features2.supports_preview_metadata,
        hasNewFeature: features2.new_feature !== undefined,
        hasSupportsPreview: features2.supports_preview_metadata !== undefined,
      }
    })

    expect(immutabilityTest.modifiedValue).toBe(false)
    expect(typeof immutabilityTest.originalValue).toBe('boolean')
    expect(immutabilityTest.hasNewFeature).toBe(false)
    expect(immutabilityTest.hasSupportsPreview).toBe(true)
  })

  test('Feature flags are negotiated early in connection lifecycle', async ({
    comfyPage,
  }) => {
    const freshPageCapturingInitialConnection = await comfyPage.page
      .context()
      .newPage()

    await freshPageCapturingInitialConnection.addInitScript(() => {
      window.__appReadiness = {
        featureFlagsReceived: false,
        apiInitialized: false,
        appInitialized: false,
      }

      const checkFeatureFlags = setInterval(() => {
        if (
          window.app?.api.serverFeatureFlags.value.supports_preview_metadata !==
          undefined
        ) {
          window.__appReadiness!.featureFlagsReceived = true
          clearInterval(checkFeatureFlags)
        }
      }, 10)

      const checkApi = setInterval(() => {
        if (window.app?.api) {
          window.__appReadiness!.apiInitialized = true
          clearInterval(checkApi)
        }
      }, 10)

      const checkApp = setInterval(() => {
        if (window.app?.graph) {
          window.__appReadiness!.appInitialized = true
          clearInterval(checkApp)
        }
      }, 10)

      setTimeout(() => {
        clearInterval(checkFeatureFlags)
        clearInterval(checkApi)
        clearInterval(checkApp)
      }, 10000)
    })

    await freshPageCapturingInitialConnection.goto(comfyPage.url)

    await freshPageCapturingInitialConnection.waitForFunction(
      () =>
        window.app?.api.serverFeatureFlags.value.supports_preview_metadata !==
        undefined,
      {
        timeout: 10000,
      },
    )

    await expect(async () => {
      const flags = await freshPageCapturingInitialConnection.evaluate(
        () => window.app!.api.serverFeatureFlags.value,
      )
      expect(flags).toHaveProperty('supports_preview_metadata')
      expect(typeof flags.supports_preview_metadata).toBe('boolean')
      expect(flags).toHaveProperty('max_upload_size')
    }).toPass({ timeout: 5000 })

    await expect(async () => {
      const readiness = await freshPageCapturingInitialConnection.evaluate(
        () => window.__appReadiness,
      )
      expect(readiness?.featureFlagsReceived).toBe(true)
      expect(readiness?.apiInitialized).toBe(true)
    }).toPass({ timeout: 5000 })

    await freshPageCapturingInitialConnection.close()
  })

  test('Backend /features endpoint returns feature flags', async ({
    comfyPage,
  }) => {
    const response = await comfyPage.page.request.get(
      `${comfyPage.url}/api/features`,
    )
    expect(response.ok()).toBe(true)

    const features = await response.json()
    expect(features).toBeTruthy()
    expect(features).toHaveProperty('supports_preview_metadata')
    expect(typeof features.supports_preview_metadata).toBe('boolean')
    expect(features).toHaveProperty('max_upload_size')
    expect(Object.keys(features).length).toBeGreaterThan(0)
  })
})
