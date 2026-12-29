import type { AuthHeader } from './authTypes'
import type { RetryPolicy } from './retryPolicy'

export interface RetrySignalLifecycle {
  clearInitialTimeout: () => void
  createSignal: () => AbortSignal | undefined
}

export interface AuthTokenRequest {
  /** Asks for a newly minted credential. `undefined` means none was minted; a provider that cannot enforce freshness may return its current one. */
  forceRefresh?: boolean
}

/**
 * Credentials and retry policy the API client applies to every request.
 * The client itself knows nothing about Firebase or workspace sessions;
 * the composition root installs a provider for the current distribution.
 */
export interface ApiAuthProvider {
  waitForInitialization(): Promise<void>
  getAuthHeader(): Promise<AuthHeader | null>
  getAuthToken(request?: AuthTokenRequest): Promise<string | undefined>
  shouldRetryOn401(): Promise<boolean>
  fetch(
    input: RequestInfo | URL,
    init: RequestInit,
    retryOn401: boolean,
    retrySignalLifecycle?: RetrySignalLifecycle,
    retryPolicy?: RetryPolicy,
  ): Promise<Response>
}

export const anonymousApiAuthProvider: ApiAuthProvider = {
  waitForInitialization: async () => {},
  getAuthHeader: async () => null,
  getAuthToken: async () => undefined,
  shouldRetryOn401: async () => false,
  fetch: (input, init) => fetch(input, init),
}
