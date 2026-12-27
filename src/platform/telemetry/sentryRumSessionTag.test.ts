import { installDatadogRum } from '@comfyorg/telemetry/rumContext'
import type { DatadogRum } from '@datadog/browser-rum'
import type { ErrorEvent } from '@sentry/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it } from 'vitest'

import { tagRumSession } from './sentryRumSessionTag'

function event(): ErrorEvent {
  return fromPartial<ErrorEvent>({ tags: { surface: 'graph' } })
}

function rum(partial: Partial<DatadogRum>): DatadogRum {
  return fromPartial<DatadogRum>(partial)
}

it('tags the live RUM session id and keeps existing tags', () => {
  installDatadogRum(
    rum({
      getInitConfiguration: () => fromPartial({}),
      getInternalContext: () => fromPartial({ session_id: 'abc-123' }),
    }),
  )
  expect(tagRumSession(event()).tags).toEqual({
    surface: 'graph',
    rum_session_id: 'abc-123',
  })
})

it('tags uninitialized when RUM never started', () => {
  installDatadogRum(rum({ getInitConfiguration: () => undefined }))
  expect(tagRumSession(event()).tags?.rum_session_id).toBe('uninitialized')
})

it('tags no_session when RUM started but has no tracked session', () => {
  installDatadogRum(
    rum({
      getInitConfiguration: () => fromPartial({}),
      getInternalContext: () => undefined,
    }),
  )
  expect(tagRumSession(event()).tags?.rum_session_id).toBe('no_session')
})

it('never throws when the RUM SDK does', () => {
  installDatadogRum(
    rum({
      getInitConfiguration: () => {
        throw new Error('sdk broke')
      },
    }),
  )
  expect(tagRumSession(event()).tags?.rum_session_id).toBe('uninitialized')
})
