import { parseRetryAfterMs } from '@comfyorg/api-client/retryPolicy'
import { clamp } from 'es-toolkit'

import { parseUrl } from '@/utils/urlSafety'

const MAINTENANCE_HEADER = 'X-Comfy-Maintenance'
const ANSWERED_DURING_MAINTENANCE_PATH = '/api/features'
const DEFAULT_POLL_MS = 60_000
const MIN_POLL_MS = 15_000
const MAX_POLL_MS = 300_000

type BackendState =
  | { status: 'available' }
  | {
      status: 'maintenance'
      retryAfterMs: number | undefined
      /** A request other than the probe has answered since the last refusal. */
      recoveryHinted: boolean
    }

export interface MaintenanceState {
  flagEnabled: boolean
  backend: BackendState
}

type BackendResponse = Pick<Response, 'status' | 'headers' | 'url'>

export type MaintenanceEvent =
  | { type: 'flagEvaluated'; enabled: boolean }
  | { type: 'responseReceived'; response: BackendResponse }
  | { type: 'probeAnswered'; response: BackendResponse }

export const initialMaintenanceState: MaintenanceState = {
  flagEnabled: false,
  backend: { status: 'available' },
}

function isAnsweredDuringMaintenance(url: string): boolean {
  return (
    parseUrl(url)?.pathname.endsWith(ANSWERED_DURING_MAINTENANCE_PATH) ?? false
  )
}

function refusalOf({
  status,
  headers,
}: BackendResponse): BackendState | undefined {
  if (status !== 503 || headers.get(MAINTENANCE_HEADER) !== '1')
    return undefined
  return {
    status: 'maintenance',
    retryAfterMs: parseRetryAfterMs(headers.get('Retry-After')),
    recoveryHinted: false,
  }
}

/**
 * Any refusal starts backend maintenance and only the gate's own probe ends it:
 * another request can answer late, or from an instance that has not changed yet.
 */
export function reduceMaintenance(
  state: MaintenanceState,
  event: MaintenanceEvent,
): MaintenanceState {
  switch (event.type) {
    case 'flagEvaluated':
      return { ...state, flagEnabled: event.enabled }
    case 'responseReceived': {
      const refusal = refusalOf(event.response)
      if (refusal) return { ...state, backend: refusal }
      if (
        state.backend.status !== 'maintenance' ||
        state.backend.recoveryHinted ||
        event.response.status >= 500 ||
        isAnsweredDuringMaintenance(event.response.url)
      ) {
        return state
      }
      return { ...state, backend: { ...state.backend, recoveryHinted: true } }
    }
    case 'probeAnswered': {
      const refusal = refusalOf(event.response)
      if (refusal) return { ...state, backend: refusal }
      return state.backend.status === 'maintenance' &&
        event.response.status < 500
        ? { ...state, backend: { status: 'available' } }
        : state
    }
  }
}

export function isUnderMaintenance(state: MaintenanceState): boolean {
  return state.flagEnabled || state.backend.status === 'maintenance'
}

export function maintenancePollDelayMs(state: MaintenanceState): number {
  if (state.backend.status !== 'maintenance') return DEFAULT_POLL_MS
  return clamp(
    state.backend.retryAfterMs ?? DEFAULT_POLL_MS,
    MIN_POLL_MS,
    MAX_POLL_MS,
  )
}

export function isRecoveryHinted(state: MaintenanceState): boolean {
  return state.backend.status === 'maintenance' && state.backend.recoveryHinted
}
