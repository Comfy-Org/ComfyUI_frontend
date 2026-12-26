import { reportError } from '@comfyorg/telemetry/reportError'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import type { ManagerState } from '@/platform/customNodes/manager/types/comfyManagerTypes'
import {
  ManagerTab,
  SortableAlgoliaField,
} from '@/platform/customNodes/manager/types/comfyManagerTypes'

const STORAGE_KEY = 'Comfy.Manager.UI.State'

export const useManagerStatePersistence = () => {
  const loadStoredState = (): ManagerState => {
    try {
      const stored = safeLocalStorage.getItem(STORAGE_KEY)
      if (stored) {
        return JSON.parse(stored)
      }
    } catch (e) {
      console.error('Failed to load manager UI state:', e)
    }
    return {
      selectedTabId: ManagerTab.All,
      searchQuery: '',
      searchMode: 'packs',
      sortField: SortableAlgoliaField.Downloads,
    }
  }

  const persistState = (state: ManagerState) => {
    const outcome = safeLocalStorage.write(STORAGE_KEY, JSON.stringify(state))
    if (outcome.result !== 'failed') return
    if (
      outcome.error instanceof DOMException &&
      outcome.error.name === 'SecurityError'
    )
      return
    reportError(outcome.error, {
      surface: 'platform',
      errorType: 'error_persisting_manager_ui_state',
      oncePerPage: 'error_persisting_manager_ui_state',
      level: 'warning',
    })
  }

  const reset = () => {
    persistState({
      selectedTabId: ManagerTab.All,
      searchQuery: '',
      searchMode: 'packs',
      sortField: SortableAlgoliaField.Downloads,
    })
  }

  return {
    loadStoredState,
    persistState,
    reset,
  }
}
