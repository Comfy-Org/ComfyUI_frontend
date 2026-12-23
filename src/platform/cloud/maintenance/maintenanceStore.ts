import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import { isCloud } from '@/platform/distribution/types'

import {
  initialMaintenanceState,
  isRecoveryHinted,
  isUnderMaintenance,
  maintenancePollDelayMs,
  reduceMaintenance,
} from './maintenanceState'
import type { MaintenanceEvent } from './maintenanceState'

/** Whether Comfy Cloud is down for maintenance, from the feature flag and the backend's own answers. */
export const useMaintenanceStore = defineStore('maintenance', () => {
  const state = shallowRef(initialMaintenanceState)

  function dispatch(event: MaintenanceEvent): void {
    state.value = reduceMaintenance(state.value, event)
  }

  return {
    underMaintenance: computed(() => isUnderMaintenance(state.value)),
    backendUnderMaintenance: computed(
      () => state.value.backend.status === 'maintenance',
    ),
    recoveryHinted: computed(() => isRecoveryHinted(state.value)),
    flagEnabled: computed(() => state.value.flagEnabled),
    pollDelayMs: computed(() => maintenancePollDelayMs(state.value)),
    dispatch,
  }
})

/** Feeds a backend response to the maintenance state; does nothing off Cloud. */
export function reportBackendResponse(response: Response): void {
  if (!isCloud) return
  useMaintenanceStore().dispatch({ type: 'responseReceived', response })
}
