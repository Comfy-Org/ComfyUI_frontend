import { describe, expect, it } from 'vitest'

import {
  initialMaintenanceState,
  isRecoveryHinted,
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

function probeAnswered(
  status: number,
  headers: Record<string, string> = {},
): MaintenanceEvent {
  return {
    type: 'probeAnswered',
    response: {
      status,
      headers: new Headers(headers),
      url: 'https://cloud.example/api/system_stats',
    },
  }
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
      'another request succeeds after a refusal',
      [maintenanceRefusal, responseReceived(200)],
      true,
    ],
    [
      'the probe succeeds after a refusal',
      [maintenanceRefusal, probeAnswered(200)],
      false,
    ],
    [
      'the probe is refused for missing credentials after a refusal',
      [maintenanceRefusal, probeAnswered(401)],
      false,
    ],
    [
      'the probe fails another way after a refusal',
      [maintenanceRefusal, probeAnswered(502)],
      true,
    ],
    [
      'the probe is refused for maintenance',
      [probeAnswered(503, { 'X-Comfy-Maintenance': '1' })],
      true,
    ],
    [
      'a request is refused after the probe succeeded',
      [maintenanceRefusal, probeAnswered(200), maintenanceRefusal],
      true,
    ],
    [
      'the probe succeeds while the flag is still on',
      [flagOn, maintenanceRefusal, probeAnswered(200)],
      true,
    ],
    [
      'the flag turns off while the backend still refuses',
      [flagOn, maintenanceRefusal, flagOff],
      true,
    ],
    [
      'the flag is off and the probe has succeeded',
      [flagOn, maintenanceRefusal, flagOff, probeAnswered(200)],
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

  it.for<[string, MaintenanceEvent[], boolean]>([
    [
      'another request succeeds',
      [maintenanceRefusal, responseReceived(200)],
      true,
    ],
    [
      'another request is refused for missing credentials',
      [maintenanceRefusal, responseReceived(401)],
      true,
    ],
    [
      'another request fails another way',
      [maintenanceRefusal, responseReceived(502)],
      false,
    ],
    [
      'only the features endpoint, which answers during maintenance, succeeds',
      [
        maintenanceRefusal,
        responseReceived(200, {}, 'https://cloud.example/api/features'),
      ],
      false,
    ],
    [
      'a refusal follows the success',
      [maintenanceRefusal, responseReceived(200), maintenanceRefusal],
      false,
    ],
    [
      'a request succeeds with no refusal before it',
      [responseReceived(200)],
      false,
    ],
  ])(
    'during backend maintenance, when %s, recovery hinted is %o',
    ([, events, expected]) => {
      expect(isRecoveryHinted(after(...events))).toBe(expected)
    },
  )
})
