import {
  awaitWithAbort,
  createTimeoutSignal,
} from '@comfyorg/api-client/abortSignal'
import {
  zAuthTypeNotAllowedError,
  zErrorResponse,
} from '@comfyorg/ingest-types/zod'
import { reportError } from '@comfyorg/telemetry/reportError'
import { until } from '@vueuse/core'
import { effectScope } from 'vue'
import { z } from 'zod'

import { isDesktopHostSignedIn } from '@/platform/auth/desktopHost/desktopHostSession'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'
import type { InstanceTokenResult } from '@/types/extensionTypes'

const REQUEST_TIMEOUT_MS = 15_000

const zIssuedInstanceToken = z.object({ token: z.string().min(1) })

function unavailable(cause: unknown): InstanceTokenResult {
  reportError(cause, {
    surface: 'auth',
    errorType: 'failure_requesting_instance_token',
    level: 'warning',
  })
  return { status: 'unavailable' }
}

function refusalCode(body: unknown): string | undefined {
  return (
    zErrorResponse.pick({ code: true }).safeParse(body).data?.code ??
    zAuthTypeNotAllowedError.safeParse(body).data?.error.type
  )
}

async function signInLoaded(deadline: AbortSignal): Promise<void> {
  const authStore = useAuthStore()
  const wait = effectScope(true)
  try {
    await wait.run(() =>
      awaitWithAbort(
        until(() => isDesktopHostSignedIn() || authStore.isInitialized).toBe(
          true,
        ),
        deadline,
      ),
    )
  } finally {
    wait.stop()
  }
}

async function exchangeForInstanceToken(
  accountToken: string,
  nonce: string,
  deadline: AbortSignal,
): Promise<InstanceTokenResult> {
  const response = await fetch(ingestApiUrl('/auth/instance-token'), {
    method: 'POST',
    credentials: 'omit',
    headers: {
      Authorization: `Bearer ${accountToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ nonce }),
    signal: deadline,
  })
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined)
    return {
      status: 'refused',
      httpStatus: response.status,
      code: refusalCode(body),
    }
  }
  const { token } = zIssuedInstanceToken.parse(await response.json())
  return { status: 'ok', token }
}

export async function requestInstanceToken(
  nonce: string,
): Promise<InstanceTokenResult> {
  try {
    const deadline = createTimeoutSignal(REQUEST_TIMEOUT_MS)
    await signInLoaded(deadline)
    const authStore = useAuthStore()
    const accountToken = await awaitWithAbort(authStore.getIdToken(), deadline)
    if (accountToken)
      return await exchangeForInstanceToken(accountToken, nonce, deadline)
    if (!authStore.isAuthenticated) return { status: 'sign_in_required' }
    return unavailable(new Error('The signed-in account has no readable token'))
  } catch (cause) {
    return unavailable(cause)
  }
}
