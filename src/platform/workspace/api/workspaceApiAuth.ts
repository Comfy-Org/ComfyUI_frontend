import {
  attachUnifiedRemintInterceptor,
  cloudRetryPolicy,
} from '@/platform/auth/unified/remintRetry'
import { setIngestApiAuth } from '@/platform/remote/ingest/ingestApi'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { attachRetryableStatusRetry } from '@/utils/axiosRetryableStatus'

export function installWorkspaceApiAuth(): void {
  setIngestApiAuth({
    getWorkspaceAuthHeader: () =>
      useAuthStore().getWorkspaceAuthHeaderOrThrow(),
    getFirebaseAuthHeader: () => useAuthStore().getFirebaseAuthHeaderOrThrow(),
    attachRetryInterceptor: (client) => {
      attachRetryableStatusRetry(client, { policy: cloudRetryPolicy() })
      attachUnifiedRemintInterceptor(client)
    },
  })
}
