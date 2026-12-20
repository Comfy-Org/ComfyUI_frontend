import { watch } from 'vue'
import type { WatchStopHandle } from 'vue'

import { useAuthStore } from '@/platform/auth/stores/authStore'

function safelyReportFirebaseAuthState(report: () => void): void {
  try {
    report()
  } catch {}
}

export function syncHostUserIdWithFirebaseAuth(): WatchStopHandle | undefined {
  const telemetry = window.__comfyDesktop2?.Telemetry
  if (!telemetry) return

  safelyReportFirebaseAuthState(() =>
    telemetry.reportFirebaseAuthState?.({ status: 'pending' }),
  )

  const authStore = useAuthStore()

  return watch(
    () =>
      authStore.isInitialized
        ? (authStore.currentUser?.uid ?? null)
        : undefined,
    (userId) => {
      if (userId === undefined) return

      safelyReportFirebaseAuthState(() =>
        telemetry.reportFirebaseAuthState?.(
          userId === null
            ? { status: 'signed_out' }
            : { status: 'signed_in', userId },
        ),
      )
    },
    { immediate: true },
  )
}
