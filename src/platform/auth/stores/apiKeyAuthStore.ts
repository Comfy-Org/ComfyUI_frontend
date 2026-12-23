import type { ApiKeyAuthHeader } from '@comfyorg/api-client/authTypes'
import { clearJobsAuthBackoff } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { reportError as reportTelemetryError } from '@comfyorg/telemetry/reportError'
import { useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { t } from '@/i18n'
import { useAuthStoreAccess } from '@/platform/auth/authStoreAccess'
import { setStorageApiKeySubject } from '@/platform/workflow/persistence/base/storageKeys'
import type { operations } from '@/types/comfyRegistryTypes'

type ComfyApiUser =
  operations['createCustomer']['responses']['201']['content']['application/json']

const STORAGE_KEY = 'comfy_api_key'

const SAVE_FAILURE_DETAIL = {
  gone: 'auth.apiKey.storedForSessionDetail',
  kept: 'auth.apiKey.storedForSessionPreviousKeptDetail',
  unreadable: 'auth.apiKey.storedForSessionBlockedDetail',
} as const

export const useApiKeyAuthStore = defineStore('apiKeyAuth', () => {
  const authStore = useAuthStoreAccess()
  let storageFailureReported = false
  const reportStorageFailure = (error: unknown) => {
    if (error instanceof DOMException && error.name === 'SecurityError') return
    if (storageFailureReported) return
    storageFailureReported = true
    reportTelemetryError(error, {
      surface: 'auth',
      errorType: 'api_key_storage_failed',
      level: 'warning',
    })
  }

  const apiKey = ref<string | null>(safeLocalStorage.getItem(STORAGE_KEY))
  watch(apiKey, () => clearJobsAuthBackoff())

  useEventListener(window, 'storage', (event: StorageEvent) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return
    if (!safeLocalStorage.isStorageArea(event.storageArea)) return
    apiKey.value = event.newValue
  })

  const persistKey = (key: string): boolean => {
    if (safeLocalStorage.backend !== 'localStorage') return false
    const outcome = safeLocalStorage.write(STORAGE_KEY, key)
    if (outcome.result === 'ok') return true
    reportStorageFailure(outcome.error)
    return false
  }

  const forgetPersistedKey = (): 'gone' | 'kept' | 'unreadable' => {
    if (safeLocalStorage.backend !== 'localStorage') return 'unreadable'
    const before = safeLocalStorage.read(STORAGE_KEY)
    if (!before.ok) {
      reportStorageFailure(before.error)
      return 'unreadable'
    }
    if (before.value === null) return 'gone'
    const removal = safeLocalStorage.remove(STORAGE_KEY)
    const after = safeLocalStorage.read(STORAGE_KEY)
    if (!after.ok) {
      reportStorageFailure(removal.ok ? after.error : removal.error)
      return 'unreadable'
    }
    if (after.value === null) return 'gone'
    reportStorageFailure(
      removal.ok ? new Error('API key storage removal failed') : removal.error,
    )
    return 'kept'
  }
  const toast = useToast()
  const { wrapWithErrorHandlingAsync, toastErrorHandler } = useErrorHandling()

  const currentUser = ref<ComfyApiUser | null>(null)
  const isAuthenticated = computed(() => !!currentUser.value)
  watch(
    () => currentUser.value?.id ?? null,
    (id) => setStorageApiKeySubject(id),
    { immediate: true, flush: 'sync' },
  )

  const initializeUserFromApiKey = async (watchedApiKey: string) => {
    const createCustomerResponse = await authStore
      .createCustomer()
      .catch((err) => {
        console.error(err)
        return
      })
    if (apiKey.value !== watchedApiKey) return
    if (!createCustomerResponse) {
      forgetPersistedKey()
      apiKey.value = null
      throw new Error(t('auth.login.noAssociatedUser'))
    }
    currentUser.value = createCustomerResponse
  }

  // Validation runs from the watcher below, so a caller asking whether a stored
  // key IS a credential would otherwise read the pre-validation state with no
  // way to wait for the answer. Keep the in-flight validation so it can be
  // awaited. Assignment is synchronous with the key change: a promise created
  // after an `await` would let a caller observe the PREVIOUS, already-settled
  // validation and conclude the new key had been checked. The rejection is
  // absorbed because a key that fails validation is cleared by
  // `initializeUserFromApiKey`, and callers ask `isAuthenticated` afterwards
  // rather than inspecting this promise.
  let validation: Promise<void> = Promise.resolve()
  // Releases waiters on a validation whose key has since been replaced or
  // cleared, so a hung request cannot hold them for a key that no longer exists.
  let supersedeValidation = () => {}

  /** Waits for the current key even if it changes during validation. */
  async function whenValidated(): Promise<void> {
    let pending: Promise<void>
    do {
      pending = validation
      await pending
    } while (pending !== validation)
  }

  // The stored key and its validated user form one session value: replacing
  // the key ends the previous user's session immediately instead of exposing
  // the old user while the new key validates.
  watch(
    apiKey,
    (watchedApiKey) => {
      currentUser.value = null
      supersedeValidation()
      if (!watchedApiKey) {
        validation = Promise.resolve()
        return
      }
      const superseded = new Promise<void>((resolve) => {
        supersedeValidation = resolve
      })
      const attempt = (async () => {
        await nextTick()
        if (apiKey.value !== watchedApiKey) return
        await initializeUserFromApiKey(watchedApiKey)
      })().catch(() => {})
      validation = Promise.race([attempt, superseded])
    },
    { immediate: true },
  )

  const reportError = (error: unknown) => {
    if (error instanceof Error && error.message === 'STORAGE_FAILED') {
      toast.error(t('auth.apiKey.storageFailed'), {
        description: t('auth.apiKey.storageFailedDetail'),
      })
    } else {
      toastErrorHandler(error)
    }
  }

  const storeApiKey = wrapWithErrorHandlingAsync(async (newApiKey: string) => {
    const persisted = persistKey(newApiKey)
    apiKey.value = newApiKey
    if (!persisted) {
      toast.warning(t('auth.apiKey.storedForSession'), {
        description: t(SAVE_FAILURE_DETAIL[forgetPersistedKey()]),
        duration: 8000,
      })
      return true
    }
    toast.success(t('auth.apiKey.stored'), {
      description: t('auth.apiKey.storedDetail'),
      duration: 5000,
    })
    return true
  }, reportError)

  const clearStoredApiKey = wrapWithErrorHandlingAsync(async () => {
    const removal = forgetPersistedKey()
    apiKey.value = null
    if (removal !== 'gone') {
      toast.warning(t('auth.apiKey.clearedForSession'), {
        description: t(
          removal === 'kept'
            ? 'auth.apiKey.clearedForSessionDetail'
            : 'auth.apiKey.clearedForSessionBlockedDetail',
        ),
        duration: 8000,
      })
      return true
    }
    toast.success(t('auth.apiKey.cleared'), {
      description: t('auth.apiKey.clearedDetail'),
      duration: 5000,
    })
    return true
  }, reportError)

  const getApiKey = () => apiKey.value

  /**
   * Retrieves the appropriate authentication header for API requests if an
   * API key is available, otherwise returns null.
   */
  const getAuthHeader = (): ApiKeyAuthHeader | null => {
    const comfyOrgApiKey = getApiKey()
    if (comfyOrgApiKey) {
      return {
        'X-API-KEY': comfyOrgApiKey,
      }
    }
    return null
  }

  return {
    // State
    currentUser,
    isAuthenticated,

    // Actions
    storeApiKey,
    clearStoredApiKey,
    getAuthHeader,
    getApiKey,
    whenValidated,
  }
})
