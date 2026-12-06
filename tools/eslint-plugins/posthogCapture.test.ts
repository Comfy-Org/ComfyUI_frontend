import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, it } from 'vitest'

import posthogCapture from './posthogCapture'

RuleTester.describe = describe
RuleTester.it = it

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module' }
  }
})

const raw = [{ messageId: 'raw' }]

ruleTester.run('no-raw-capture', posthogCapture.rules['no-raw-capture'], {
  valid: [
    'useTelemetry()?.trackWorkflowSaved(metadata)',
    'const context = scopeTracker.capture()',
    'telemetry.capture(TelemetryEvents.WORKFLOW_SAVED)',
    'posthog.isFeatureEnabled("flag")',
    'const { onFeatureFlags } = posthog'
  ],
  invalid: [
    { code: 'posthog.capture("app:thing_done")', errors: raw },
    { code: 'this.posthog.capture(name, properties)', errors: raw },
    { code: 'window.posthog?.capture("x")', errors: raw },
    { code: 'posthog.client.capture(event.name)', errors: raw },
    { code: 'posthog["capture"]("x")', errors: raw },
    { code: 'const { capture } = posthog', errors: raw }
  ]
})
