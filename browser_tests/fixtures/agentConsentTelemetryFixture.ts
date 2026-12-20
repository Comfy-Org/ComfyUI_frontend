import { mergeTests } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

import { agentConsentTest } from '@e2e/fixtures/agentConsentFixture'
import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import type { CapturedTelemetryEvent } from '@e2e/fixtures/hostTelemetryFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const test = mergeTests(agentConsentTest, hostTelemetryFixture)

export const agentConsentTelemetryTest = test.extend<{
  consentTelemetry: CapturedTelemetryEvent[]
}>({
  consentTelemetry: async ({ hostTelemetryWithoutBuildStamp }, use) =>
    use(hostTelemetryWithoutBuildStamp),
  page: async ({ page }, use) => {
    const features: RemoteConfig = {
      'agent-in-app-experience': true,
      enable_telemetry: true,
      posthog_project_token: 'phc_e2e_agent_consent_outcome',
      posthog_config: {
        advanced_disable_flags: true,
        bootstrap: {
          featureFlags: { 'agent-in-app-experience': true },
        },
      },
    }
    await page.route('**/api/features', (route) =>
      route.fulfill(jsonRoute(features)),
    )
    await page.route('**://t.comfy.org/**', (route) =>
      route.fulfill(jsonRoute({ status: 1 })),
    )
    await use(page)
  },
})
