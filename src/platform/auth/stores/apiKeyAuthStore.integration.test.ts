import { fetchHistory } from '@comfyorg/api-client/jobs/fetchJobs'
import { clearJobsAuthBackoff } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import { reportError } from '@comfyorg/telemetry/reportError'
import { respondToFetch } from '@comfyorg/test-utils/fetch'
import type { User } from 'firebase/auth'
import * as firebaseAuth from 'firebase/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'

const CUSTOMERS_URL = /\/customers$/

async function openJobsAuthBackoff() {
  clearJobsAuthBackoff()
  const jobsFetch = vi.fn(async () => new Response(null, { status: 401 }))
  await fetchHistory(jobsFetch)
  await fetchHistory(jobsFetch)
  expect(jobsFetch).toHaveBeenCalledOnce()
  return jobsFetch
}

vi.mock(import('firebase/auth'))

vi.mock(
  import('@/platform/distribution/types'),
  () =>
    ({
      DISTRIBUTION: 'cloud',
      isCloud: true,
      isDesktop: false,
    }) as const,
)

vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(import('@/services/dialogService'))

describe('API key authentication initialization', () => {
  beforeEach(() => {
    localStorage.clear()
    respondToFetch(CUSTOMERS_URL, () =>
      Response.json({ id: 'test-customer-id' }),
    )

    vi.mocked(firebaseAuth.onAuthStateChanged).mockImplementation(
      (_, callback) => {
        ;(callback as (user: User | null) => void)(null)
        return vi.fn()
      },
    )
    vi.mocked(firebaseAuth.onIdTokenChanged).mockReturnValue(vi.fn())
  })

  const customerResponse = (id: string) => Response.json({ id })

  const waitForCustomer = (
    apiKeyStore: ReturnType<typeof useApiKeyAuthStore>,
  ) =>
    vi.waitFor(() =>
      expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' }),
    )

  const settleQueuedTasks = () => new Promise((resolve) => setTimeout(resolve))

  const initializeStoreWithPendingLookup = async () => {
    let settleLookup!: {
      resolve: (response: Response) => void
      reject: (reason: Error) => void
    }
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve, reject) => {
          settleLookup = { resolve, reject }
        }),
    )
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    return { apiKeyStore, ...settleLookup }
  }

  it('retains and validates a persisted key while the API key store initializes', async () => {
    localStorage.setItem('comfy_api_key', 'persisted-api-key')
    useAuthStore()

    const apiKeyStore = useApiKeyAuthStore()

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())

    expect(apiKeyStore.getApiKey()).toBe('persisted-api-key')
    expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/customers'),
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-API-KEY': 'persisted-api-key',
        }),
      }),
    )
  })

  it('keeps a key in memory when localStorage is blocked', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    expect(apiKeyStore.getApiKey()).toBeNull()

    await apiKeyStore.storeApiKey('memory-key')

    expect(apiKeyStore.getApiKey()).toBe('memory-key')
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'warning',
        title: 'API Key saved for this session only',
      }),
    )
    await vi.waitFor(() =>
      expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' }),
    )
  })

  it('says the key is session-only when localStorage rejects the write', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    await apiKeyStore.storeApiKey('memory-key')

    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'warning',
        title: 'API Key saved for this session only',
      }),
    )
    await vi.waitFor(() =>
      expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' }),
    )
  })

  it('does not bring back a previously saved key when saving a new one fails', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    await apiKeyStore.storeApiKey('key-b')

    expect(apiKeyStore.getApiKey()).toBe('key-b')
    expect(localStorage.getItem('comfy_api_key')).toBeNull()
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'warning',
        description:
          'Your browser could not save it, so the key will be cleared when you reload.',
      }),
    )
    await waitForCustomer(apiKeyStore)
  })

  it('says the previous key returns after reload when it cannot be removed', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })

    await apiKeyStore.storeApiKey('key-b')

    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'warning',
        description:
          'Your browser could not save it. After you reload, your previously saved key will be used again.',
      }),
    )
    await waitForCustomer(apiKeyStore)
  })

  it('keeps warning when the same unsaved key is submitted again', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    await apiKeyStore.storeApiKey('key-b')
    await apiKeyStore.storeApiKey('key-b')

    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({ kind: 'warning' }),
    )
    expect(localStorage.getItem('comfy_api_key')).toBeNull()
    await waitForCustomer(apiKeyStore)
  })

  it('does not mention a previous key on a first save that cannot be stored', async () => {
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })

    await apiKeyStore.storeApiKey('key-b')

    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'warning',
        description:
          'Your browser could not save it, so the key will be cleared when you reload.',
      }),
    )
    await waitForCustomer(apiKeyStore)
  })

  it('does not persist the key after a one-time write failure', async () => {
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    await apiKeyStore.storeApiKey('key-b')
    await waitForCustomer(apiKeyStore)

    expect(localStorage.getItem('comfy_api_key')).toBeNull()
    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'warning',
        title: 'API Key saved for this session only',
      }),
    )
  })

  it('follows a key saved in another tab', async () => {
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'comfy_api_key',
        newValue: 'other-tab-key',
        storageArea: localStorage,
      }),
    )

    expect(apiKeyStore.getApiKey()).toBe('other-tab-key')
    await waitForCustomer(apiKeyStore)
  })

  it('lets the next /jobs poll reach the server after the key changes', async () => {
    useAuthStore()
    useApiKeyAuthStore()
    const jobsFetch = await openJobsAuthBackoff()

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'comfy_api_key',
        newValue: 'replacement-key',
        storageArea: localStorage,
      }),
    )
    await nextTick()
    await fetchHistory(jobsFetch)

    expect(jobsFetch).toHaveBeenCalledTimes(2)
  })

  it('follows a key removed in another tab and ignores sessionStorage', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    await waitForCustomer(apiKeyStore)

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'comfy_api_key',
        newValue: 'session-value',
        storageArea: sessionStorage,
      }),
    )
    expect(apiKeyStore.getApiKey()).toBe('key-a')

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'comfy_api_key',
        newValue: null,
        storageArea: localStorage,
      }),
    )
    expect(apiKeyStore.getApiKey()).toBeNull()
  })

  it('confirms a save normally once storage works again', async () => {
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    const setItem = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementationOnce(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      })
    await apiKeyStore.storeApiKey('key-a')
    setItem.mockRestore()

    await apiKeyStore.storeApiKey('key-b')

    expect(localStorage.getItem('comfy_api_key')).toBe('key-b')
    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({ kind: 'success' }),
    )
    await waitForCustomer(apiKeyStore)
  })

  it('removes the saved key when clearing it', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    await apiKeyStore.clearStoredApiKey()

    expect(localStorage.getItem('comfy_api_key')).toBeNull()
    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({ kind: 'success' }),
    )
  })

  it('warns that a saved key may return when it cannot be removed', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })

    await apiKeyStore.clearStoredApiKey()

    expect(apiKeyStore.getApiKey()).toBeNull()
    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'warning',
        title: 'API Key cleared for this session only',
      }),
    )
  })

  it('warns and keeps the saved key when the initial read fails', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    const getItem = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })

    await apiKeyStore.clearStoredApiKey()
    getItem.mockRestore()

    expect(apiKeyStore.getApiKey()).toBeNull()
    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'warning',
        title: 'API Key cleared for this session only',
        description:
          'Your browser is blocking site storage. A key saved earlier may be used again if you re-enable storage.',
      }),
    )
    expect(localStorage.getItem('comfy_api_key')).toBe('key-a')
  })

  it('warns when the read that verifies removal fails', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()
    const realGetItem = localStorage.getItem.bind(localStorage)
    let reads = 0
    const getItem = vi
      .spyOn(localStorage, 'getItem')
      .mockImplementation((key) => {
        if (reads++ > 0)
          throw new DOMException('Access is denied', 'SecurityError')
        return realGetItem(key)
      })

    await apiKeyStore.clearStoredApiKey()
    getItem.mockRestore()

    expect(apiKeyStore.getApiKey()).toBeNull()
    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'warning',
        title: 'API Key cleared for this session only',
        description:
          'Your browser is blocking site storage. A key saved earlier may be used again if you re-enable storage.',
      }),
    )
  })

  it('warns that an earlier key may return when saving with storage blocked', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    await apiKeyStore.storeApiKey('key-b')

    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'warning',
        description:
          "Your browser is blocking site storage, so this key won't be kept after you reload. A key saved earlier may be used again if you re-enable storage.",
      }),
    )
    await waitForCustomer(apiKeyStore)
  })

  it('warns on clear when localStorage is blocked', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    await apiKeyStore.clearStoredApiKey()

    expect(useToast().toasts.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'warning',
        description:
          'Your browser is blocking site storage. A key saved earlier may be used again if you re-enable storage.',
      }),
    )
  })

  it('does not report expected browser storage restrictions', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    await apiKeyStore.storeApiKey('key-b')
    await apiKeyStore.clearStoredApiKey()

    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports unexpected storage failures once', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    const driverFailure = () => {
      throw new Error('Storage driver failed')
    }
    vi.spyOn(localStorage, 'setItem').mockImplementation(driverFailure)
    vi.spyOn(localStorage, 'removeItem').mockImplementation(driverFailure)
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    await apiKeyStore.storeApiKey('key-b')
    await apiKeyStore.clearStoredApiKey()

    expect(reportError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Storage driver failed' }),
      expect.objectContaining({ errorType: 'api_key_storage_failed' }),
    )
  })

  it('sends one customer lookup for the replacement key when the key changes before initialization runs', async () => {
    localStorage.setItem('comfy_api_key', 'key-a')
    useAuthStore()
    const apiKeyStore = useApiKeyAuthStore()

    void apiKeyStore.storeApiKey('key-b')

    await vi.waitFor(() =>
      expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' }),
    )
    await settleQueuedTasks()

    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/customers'),
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-API-KEY': 'key-b' }),
      }),
    )
  })

  it('ignores a stale customer response after the key is replaced', async () => {
    const { apiKeyStore, resolve } = await initializeStoreWithPendingLookup()

    await apiKeyStore.storeApiKey('key-b')
    await vi.waitFor(() =>
      expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' }),
    )

    resolve(customerResponse('stale-customer-id'))
    await settleQueuedTasks()

    expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' })
    expect(apiKeyStore.getApiKey()).toBe('key-b')
  })

  it('retains the replacement key when the stale lookup fails', async () => {
    const { apiKeyStore, reject } = await initializeStoreWithPendingLookup()

    await apiKeyStore.storeApiKey('key-b')
    await vi.waitFor(() =>
      expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' }),
    )

    reject(new Error('stale lookup failed'))
    await settleQueuedTasks()

    expect(apiKeyStore.getApiKey()).toBe('key-b')
    expect(apiKeyStore.currentUser).toEqual({ id: 'test-customer-id' })
  })

  it('keeps the user signed out when a pending lookup resolves after the key is cleared', async () => {
    const { apiKeyStore, resolve } = await initializeStoreWithPendingLookup()

    await apiKeyStore.clearStoredApiKey()
    resolve(customerResponse('stale-customer-id'))
    await settleQueuedTasks()

    expect(apiKeyStore.currentUser).toBeNull()
    expect(apiKeyStore.getApiKey()).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
  })
})
