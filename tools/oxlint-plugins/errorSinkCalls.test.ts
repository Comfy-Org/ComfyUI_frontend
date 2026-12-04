import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import { noDirectErrorSinkCall } from './errorSinkCalls'

RuleTester.describe = describe
RuleTester.it = it

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } }
}).run('no-direct-error-sink-call', noDirectErrorSinkCall, {
  valid: [
    {
      name: 'asserting on the mocked sink and calling other RUM methods',
      code: `
import { datadogRum } from '@datadog/browser-rum'
import { captureException } from '@sentry/vue'
expect(datadogRum.addError).toHaveBeenCalled()
vi.mocked(datadogRum.addError).mockImplementation(() => {})
expect(captureException).not.toHaveBeenCalled()
datadogRum.addAction('checkout_opened')
`
    },
    {
      name: 'same names from other modules',
      code: `
import { captureException } from './fakeSentry'
const datadogRum = { addError: (e: Error) => e }
captureException(new Error('a'))
datadogRum.addError(new Error('b'))
`
    }
  ],
  invalid: [
    {
      name: 'named, aliased, namespace, and computed calls',
      code: `
import { datadogRum } from '@datadog/browser-rum'
import * as Sentry from '@sentry/browser'
import { captureException as capture } from '@sentry/vue'
datadogRum.addError(new Error('a'))
datadogRum['addError'](new Error('b'))
capture(new Error('c'))
Sentry.captureException(new Error('d'))
`,
      errors: [
        { messageId: 'call', data: { name: 'datadogRum.addError' } },
        { messageId: 'call', data: { name: 'datadogRum.addError' } },
        { messageId: 'call', data: { name: 'captureException' } },
        { messageId: 'call', data: { name: 'captureException' } }
      ]
    }
  ]
})
