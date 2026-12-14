import { describe, expect, it } from 'vitest'

import {
  initialMaintenanceState,
  isUnderMaintenance,
  maintenancePollDelayMs,
  reduceMaintenance,
} from './maintenanceState'
import type { MaintenanceEvent, MaintenanceState } from './maintenanceState'

function responseReceived(
  status: number,
  headers: Record<string, string> = {},
  url = 'https://cloud.example/api/queue',
): MaintenanceEvent {
  return {
    type: 'responseReceived',
    response: { status, headers: new Headers(headers), url },
  }
}

function after(...events: MaintenanceEvent[]): MaintenanceState {
  return events.reduce(reduceMaintenance, initialMaintenanceState)
}

const maintenanceRefusal = responseReceived(503, { 'X-Comfy-Maintenance': '1' })
const flagOn: MaintenanceEvent = { type: 'flagEvaluated', enabled: true }
const flagOff: MaintenanceEvent = { type: 'flagEvaluated', enabled: false }

describe('maintenance state', () => {
  it.for<[string, MaintenanceEvent[], boolean]>([
    ['nothing has happened', [], false],
    ['the flag is on', [flagOn], true],
    ['the flag turns off again', [flagOn, flagOff], false],
    [
      'the backend answers 503 with the maintenance header',
      [maintenanceRefusal],
      true,
    ],
    [
      'the backend answers 503 without the header',
      [responseReceived(503)],
      false,
    ],
    [
      'the backend answers 503 with the header set to another value',
      [responseReceived(503, { 'X-Comfy-Maintenance': '0' })],
      false,
    ],
    [
      'another status carries the header',
      [responseReceived(500, { 'X-Comfy-Maintenance': '1' })],
      false,
    ],
    [
      'a request succeeds after a refusal',
      [maintenanceRefusal, responseReceived(200)],
      false,
    ],
    [
      'a request is refused for missing credentials after a refusal',
      [maintenanceRefusal, responseReceived(401)],
      false,
    ],
    [
      'only the features endpoint, which answers during maintenance, succeeds after a refusal',
      [
        maintenanceRefusal,
        responseReceived(200, {}, 'https://cloud.example/api/features'),
      ],
      true,
    ],
    [
      'a request fails another way after a refusal',
      [maintenanceRefusal, responseReceived(502)],
      true,
    ],
    [
      'a request succeeds while the flag is still on',
      [flagOn, maintenanceRefusal, responseReceived(200)],
      true,
    ],
    [
      'the flag turns off while the backend still refuses',
      [flagOn, maintenanceRefusal, flagOff],
      true,
    ],
    [
      'the flag is off and a request has succeeded',
      [flagOn, maintenanceRefusal, flagOff, responseReceived(200)],
      false,
    ],
  ])('when %s, under maintenance is %o', ([, events, expected]) => {
    expect(isUnderMaintenance(after(...events))).toBe(expected)
  })

  it.for<[string, Record<string, string>, number]>([
    ['is absent', {}, 60_000],
    ['asks for 120 seconds', { 'Retry-After': '120' }, 120_000],
    ['asks for less than the minimum', { 'Retry-After': '1' }, 15_000],
    ['asks for more than the maximum', { 'Retry-After': '3600' }, 300_000],
    ['is unreadable', { 'Retry-After': 'soon' }, 60_000],
  ])(
    'polls at the pace Retry-After sets when it %s',
    ([, headers, expected]) => {
      const state = after(
        responseReceived(503, { 'X-Comfy-Maintenance': '1', ...headers }),
      )

      expect(maintenancePollDelayMs(state)).toBe(expected)
    },
  )
})
